"""python3 test/server_test.py: what the server writes, keeps and hands out, on a home folder of its own."""
import base64, http.client, json, os, subprocess, sys, tempfile, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path

SERVER = Path(__file__).resolve().parent.parent / "server" / "urdf_editor_server.py"
PORT = 18099
with tempfile.TemporaryDirectory() as tmp:
    home = Path(tmp, "home"); home.mkdir()
    proc = subprocess.Popen([sys.executable, str(SERVER), "--host", "127.0.0.1", "--port", str(PORT), "--quiet"],
                            env={**os.environ, "HOME": str(home)}, stderr=subprocess.DEVNULL, stdout=subprocess.DEVNULL)
    def ask(method, url, body=None, connection=None, **headers):
        c = connection or http.client.HTTPConnection("127.0.0.1", PORT, timeout=10)
        c.request(method, url, body, headers)
        r = c.getresponse()
        data = r.read()
        return r.status, json.loads(data) if "json" in r.headers.get("Content-Type", "") else data
    def config(changed=(), removed=()):
        return ask("PUT", "/api/config", json.dumps({"changed": list(changed), "removed": list(removed)}))[1]
    def urdf(path): return f"/api/urdf?path={urllib.parse.quote(str(path))}"
    def create(path, body=b"<robot name='a'/>"):
        url = f"http://127.0.0.1:{PORT}/api/urdf?new=1&path={urllib.parse.quote(str(path))}"
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data=body, method="PUT")) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as e:
            return e.code, json.load(e)
    try:
        for _ in range(50):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{PORT}/api/info"); break
            except OSError:
                time.sleep(0.1)
        # What's switched off: someone's own file, not the one that comes with every update
        features = home / ".config" / "dot_urdf_editor" / "features.yaml"
        if (SERVER.parent.parent / "dist" / "features.yaml").is_file():
            assert b"pages:" in features.read_bytes()
        features.parent.mkdir(parents=True, exist_ok=True)
        features.write_text("tabs: {check: off}")
        assert ask("GET", "/features.yaml")[1] == b"tabs: {check: off}"
        new = home / "urdf" / "b.urdf"
        assert create(new)[0] == 200 and new.read_bytes() == b"<robot name='a'/>"
        assert create(new, b"<robot name='other'/>")[0] == 409 and b"other" not in new.read_bytes()
        assert create(Path(tmp, "outside.urdf"))[0] == 403
        assert create(home / ".." / "outside.urdf")[0] == 403 and not Path(tmp, "outside.urdf").exists()
        assert create(home / ".bashrc")[0] == 400
        assert create("b.urdf")[0] == 400
        assert create(home / "c.urdf", b"hello")[0] == 400 and not (home / "c.urdf").exists()

        # Robots: two pages, and what one changed isn't lost when the other saves
        a = {"id": "a", "text": "1", "by": "page1"}
        assert config([a]) == {"rev": 1, "conflicts": []}
        assert config([{"id": "b", "text": "1", "by": "page2"}])["conflicts"] == []
        config([{**a, "text": "2", "rev": 1}])
        assert config([{**a, "text": "old page", "rev": 1, "by": "page2"}])["conflicts"] == ["a"]
        assert config([{**a, "text": "3", "rev": 1}])["conflicts"] == []  # a page can't be in conflict with itself
        now = ask("GET", "/api/config")[1]
        assert [(r["id"], r["text"]) for r in now["robots"]] == [("a", "3"), ("b", "1")] and now["initialized"]
        assert ask("GET", f"/api/config?rev={now['rev']}")[1] == {"rev": now["rev"]}
        assert ask("PUT", "/api/config", json.dumps({"robots": []}))[0] == 409  # a page from before the update
        config(removed=["a", "b"])
        assert ask("GET", "/api/config")[1]["robots"] == []

        # Saving over a file: only an open one, and with the line ends it had
        crlf = home / "urdf" / "crlf.urdf"
        crlf.write_bytes(b"<robot name='c'>\r\n</robot>\r\n")
        c = http.client.HTTPConnection("127.0.0.1", PORT, timeout=10)
        assert ask("PUT", urdf(crlf), b"<robot name='x'/>", c)[0] == 403 and b"x" not in crlf.read_bytes()
        assert ask("GET", "/api/info", connection=c)[0] == 200  # what was refused isn't taken for the next request
        config([{"id": "c", "path": str(crlf)}])
        assert ask("PUT", urdf(crlf), b"<robot name='d'>\n</robot>\n")[0] == 200 and crlf.read_bytes() == b"<robot name='d'>\r\n</robot>\r\n"
        assert ask("PUT", urdf(crlf), b"nothing")[0] == 400
        assert ask("POST", urdf(crlf), b"<robot name='evil'/>")[0] == 501  # other websites can send these
        latin = home / "urdf" / "latin.urdf"
        latin.write_bytes("<robot name='Größe'/>".encode("latin-1"))
        assert ask("GET", urdf(latin))[0] == 422

        # Meshes: from the robot's packages, not from the rest of the home folder
        ws = home / "ws"
        (ws / "arm").mkdir(parents=True); (ws / "arm" / "package.xml").write_text("<package/>")
        arm = ws / "arm" / "arm.urdf"; arm.write_text("<robot name='arm'/>")
        (home / "private.png").write_bytes(b"private")
        def asset(rest): return ask("GET", f"/api/asset/{base64.urlsafe_b64encode(str(arm).encode()).decode().rstrip('=')}/{rest}")[0]
        assert asset("pkg/home/private.png") in (403, 404) and asset(f"abs{home}/private.png") == 403
        assert asset("pkg/gripper/m.stl") == 404
        (ws / "gripper").mkdir(); (ws / "gripper" / "package.xml").write_text("<package/>"); (ws / "gripper" / "m.stl").write_bytes(b"solid")
        assert asset("pkg/gripper/m.stl") == 200  # found once it's there
        def files(): return ask("GET", f"/api/files?path={urllib.parse.quote(str(arm))}")[1]
        (ws / "arm" / "a.dae").write_bytes(b"x"); (ws / "arm" / "notes.txt").write_bytes(b"x")
        assert files() == {"urdf": str(arm), "packages": [["arm", str(ws / "arm")]], "files": [str(ws / "arm" / "a.dae")]}
        arm.write_text("<robot name='arm'><mesh filename='package://gripper/m.stl'/></robot>")
        assert str(ws / "gripper" / "m.stl") in files()["files"]
        assert ask("GET", f"/api/files?path={urllib.parse.quote(str(home / 'private.png'))}")[0] == 400

        # After a restart the robots are there, and a damaged list is kept
        kept = home / ".config" / "dot_urdf_editor" / "config.json"
        sys.path.insert(0, str(SERVER.parent))
        from urdf_editor_server import ConfigStore
        assert [r["id"] for r in ConfigStore(kept).get()["robots"]] == ["c"]
        kept.write_text("{broken")
        assert ConfigStore(kept).get()["robots"] == [] and next(kept.parent.glob("*.damaged-*")).read_text() == "{broken"
        print("ok")
    finally:
        proc.terminate(); proc.wait()
