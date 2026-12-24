"""python3 test/save_as_test.py: "Save as" makes new files only, and only in allowed folders."""
import json, os, subprocess, sys, tempfile, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path

SERVER = Path(__file__).resolve().parent.parent / "server" / "urdf_editor_server.py"
PORT = 18099
with tempfile.TemporaryDirectory() as tmp:
    home = Path(tmp, "home"); home.mkdir()
    proc = subprocess.Popen([sys.executable, str(SERVER), "--host", "127.0.0.1", "--port", str(PORT), "--quiet"],
                            env={**os.environ, "HOME": str(home)}, stderr=subprocess.DEVNULL, stdout=subprocess.DEVNULL)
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
        new = home / "urdf" / "b.urdf"
        assert create(new)[0] == 200 and new.read_bytes() == b"<robot name='a'/>"
        assert create(new, b"<robot name='other'/>")[0] == 409 and b"other" not in new.read_bytes()
        assert create(Path(tmp, "outside.urdf"))[0] == 403
        assert create(home / ".." / "outside.urdf")[0] == 403 and not Path(tmp, "outside.urdf").exists()
        assert create(home / ".bashrc")[0] == 400
        assert create("b.urdf")[0] == 400
        assert create(home / "c.urdf", b"hello")[0] == 400 and not (home / "c.urdf").exists()
        print("ok")
    finally:
        proc.terminate(); proc.wait()
