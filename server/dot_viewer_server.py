#!/usr/bin/env python3
"""
Dot Robots viewer server.

Runs on the robot computer (e.g. a Raspberry Pi) and:

  * serves the built viewer (``dist/``),
  * keeps the shared scene config (robot list, displays, MQTT settings) in a JSON
    file, so every browser that opens the viewer sees the same robots,
  * reads URDF files by path (expanding .xacro if ``xacro`` is installed) and
    serves the meshes/textures they reference (package://, file://, relative),
  * can save edited URDFs back to disk (only files already in the robot list),
  * bridges MQTT-over-WebSocket at ``/mqtt`` to a normal TCP MQTT broker, so a
    stock mosquitto works without enabling its websockets listener (``--broker none``
    turns it off: on a Spotter, whose gate asks the teacher about each new device, the
    bridge would make every browser look like the Pi itself).

Standard library only: ``python3 dot_viewer_server.py`` is all it takes.

There is no authentication. It is meant for a robot's local network; use
``--host 127.0.0.1`` to keep it on this machine or ``--read-only`` to disable
writes. File access is limited to URDF files (they must contain a <robot>
element) and mesh/texture files inside the packages those URDFs use.
"""

import argparse
import base64
import email.utils
import hashlib
import json
import mimetypes
import os
import re
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

VERSION = 1
URDF_SUFFIXES = (".urdf", ".xacro", ".urdf.xml", ".xml")
ASSET_SUFFIXES = {
    ".stl", ".dae", ".obj", ".mtl", ".glb", ".gltf", ".bin",
    ".png", ".jpg", ".jpeg", ".tga", ".bmp", ".gif", ".webp",
}
MAX_URDF_BYTES = 20 * 1024 * 1024
MAX_BODY_BYTES = 25 * 1024 * 1024
MAX_WS_FRAME = 64 * 1024 * 1024
SKIP_DIRS = {".git", "node_modules", "build", "install", "log", "devel", "__pycache__", ".cache", "venv", ".venv"}
WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"  # RFC 6455 magic string
ROBOT_RE = re.compile(rb"<robot[\s>/]")

DEFAULT_CONFIG = {
    "version": VERSION,
    "robots": [],
    "displays": [],
    "mqtt": {"url": "", "autoConnect": True},
    "packagePaths": [],
}

mimetypes.add_type("model/stl", ".stl")
mimetypes.add_type("model/vnd.collada+xml", ".dae")
mimetypes.add_type("model/obj", ".obj")
mimetypes.add_type("model/gltf-binary", ".glb")
mimetypes.add_type("model/gltf+json", ".gltf")
mimetypes.add_type("application/javascript", ".js")


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


# --------------------------------------------------------------------------------------
# Config
# --------------------------------------------------------------------------------------

class ConfigStore:
    def __init__(self, path: Path):
        self.path = path
        self.lock = threading.Lock()
        self.data = json.loads(json.dumps(DEFAULT_CONFIG))
        if path.is_file():
            try:
                loaded = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    self.data.update(loaded)
            except (OSError, json.JSONDecodeError) as exc:
                print(f"! could not read config {path}: {exc}; starting empty", file=sys.stderr)

    def get(self):
        with self.lock:
            return json.loads(json.dumps(self.data))

    def put(self, data):
        if not isinstance(data, dict) or not isinstance(data.get("robots", []), list):
            raise ApiError(400, "config must be an object with a robots list")
        with self.lock:
            merged = json.loads(json.dumps(DEFAULT_CONFIG))
            merged.update(data)
            merged["version"] = VERSION
            self.data = merged
            atomic_write(self.path, json.dumps(merged, indent=2).encode("utf-8"))

    def robot_paths(self):
        with self.lock:
            return {
                str(Path(r["path"]).expanduser().resolve())
                for r in self.data.get("robots", [])
                if isinstance(r, dict) and r.get("path")
            }

    def package_paths(self):
        with self.lock:
            return [Path(p).expanduser() for p in self.data.get("packagePaths", []) if isinstance(p, str) and p.strip()]


def atomic_write(path: Path, data: bytes):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", dir=str(path.parent))
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        if path.exists():
            shutil.copymode(path, tmp)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


# --------------------------------------------------------------------------------------
# URDF + asset resolution
# --------------------------------------------------------------------------------------

def urdf_path(raw: str) -> Path:
    if not raw:
        raise ApiError(400, "missing path")
    p = Path(raw).expanduser()
    if not p.is_absolute():
        raise ApiError(400, f"use an absolute path (got {raw!r})")
    p = p.resolve()
    if not p.name.lower().endswith(URDF_SUFFIXES):
        raise ApiError(400, "not a URDF file: expected .urdf, .urdf.xacro or .xml")
    if not p.is_file():
        raise ApiError(404, f"file not found: {p}")
    return p


def looks_like_urdf(p: Path) -> bool:
    try:
        with p.open("rb") as f:
            return bool(ROBOT_RE.search(f.read(MAX_URDF_BYTES)))
    except OSError:
        return False


def read_urdf(p: Path):
    """Returns (text, mtime, read_only)."""
    mtime = p.stat().st_mtime
    if p.name.lower().endswith(".xacro"):
        exe = shutil.which("xacro")
        if not exe:
            raise ApiError(422, "this is a .xacro file but the 'xacro' command isn't installed here. "
                                "Run 'xacro robot.urdf.xacro > robot.urdf' on a ROS machine and add the .urdf instead.")
        try:
            r = subprocess.run([exe, str(p)], capture_output=True, text=True, timeout=60)
        except subprocess.TimeoutExpired:
            raise ApiError(422, "xacro timed out")
        if r.returncode != 0:
            raise ApiError(422, "xacro failed:\n" + r.stderr[-3000:])
        text = r.stdout
        if not ROBOT_RE.search(text.encode("utf-8", "replace")):
            raise ApiError(422, "xacro output does not contain a <robot> element")
        return text, mtime, True
    if p.stat().st_size > MAX_URDF_BYTES:
        raise ApiError(413, "URDF file is too large")
    raw = p.read_bytes()
    if not ROBOT_RE.search(raw):
        raise ApiError(422, "this file doesn't contain a <robot> element, so it isn't a URDF")
    return raw.decode("utf-8", "replace"), mtime, False


def package_root(start: Path):
    for d in (start, *start.parents):
        if (d / "package.xml").is_file():
            return d
    return None


def search_roots(urdf: Path, extra):
    roots = []
    own = package_root(urdf.parent)
    if own is not None:
        roots.append(own.parent)  # e.g. <workspace>/src
    roots.extend(extra)
    for p in os.environ.get("ROS_PACKAGE_PATH", "").split(os.pathsep):
        if p:
            roots.append(Path(p))
    for p in os.environ.get("AMENT_PREFIX_PATH", "").split(os.pathsep):
        if p:
            roots.append(Path(p) / "share")
    out = []
    for r in roots:
        try:
            r = r.expanduser().resolve()
        except OSError:
            continue
        if r.is_dir() and r not in out:
            out.append(r)
    return out


_pkg_cache = {}
_pkg_lock = threading.Lock()


def find_package(name: str, urdf: Path, extra):
    """Locate a ROS package directory by name, the way package:// URIs expect."""
    if not name or "/" in name or name in (".", ".."):
        return None
    # The URDF usually lives inside the package it refers to.
    for d in (urdf.parent, *urdf.parent.parents):
        if d.name == name:
            return d
    roots = search_roots(urdf, extra)
    key = (name, tuple(roots))
    with _pkg_lock:
        if key in _pkg_cache and (_pkg_cache[key] is None or _pkg_cache[key].is_dir()):
            return _pkg_cache[key]
    found = None
    for root in roots:
        if (root / name).is_dir():
            found = root / name
            break
        for dirpath, dirnames, _ in walk_limited(root, 4):
            if os.path.basename(dirpath) == name and os.path.isfile(os.path.join(dirpath, "package.xml")):
                found = Path(dirpath)
                break
        if found:
            break
    with _pkg_lock:
        _pkg_cache[key] = found
    return found


def walk_limited(root: Path, max_depth: int):
    root_depth = len(root.parts)
    for dirpath, dirnames, filenames in os.walk(root):
        depth = len(Path(dirpath).parts) - root_depth
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".")]
        if depth >= max_depth:
            dirnames[:] = []
        yield dirpath, dirnames, filenames


def case_insensitive(p: Path):
    if p.is_file():
        return p
    parent = p.parent
    if parent.is_dir():
        lower = p.name.lower()
        for child in parent.iterdir():
            if child.name.lower() == lower and child.is_file():
                return child
    return p


def resolve_asset(urdf: Path, kind: str, rest: str, extra):
    """kind is 'pkg' (rest = <package>/<path>) or 'abs' (rest = absolute path)."""
    allowed = []
    own = package_root(urdf.parent)
    if own is None:
        # No package.xml: allow the URDF's folder and its parent (urdf/ + meshes/ side by
        # side), but never widen that to the whole home directory or filesystem.
        up = urdf.parent.parent
        own = urdf.parent if up in (Path("/"), Path.home(), Path.home().parent) else up
    allowed.append(own)
    allowed.extend(p.resolve() for p in extra if p.exists())

    if kind == "pkg":
        pkg, _, sub = rest.partition("/")
        base = find_package(pkg, urdf, extra)
        if base is None:
            raise ApiError(404, f"package '{pkg}' not found. Add the folder that contains it to "
                                "'Mesh search folders' in the viewer's server settings.")
        allowed.append(base.resolve())
        target = base / sub
    elif kind == "abs":
        target = Path("/" + rest)
    else:
        raise ApiError(400, "bad asset kind")

    target = case_insensitive(target.resolve())
    if target.suffix.lower() not in ASSET_SUFFIXES:
        raise ApiError(403, f"only mesh and texture files can be served ({target.suffix or 'no extension'})")
    if not any(target.is_relative_to(a) for a in allowed):
        raise ApiError(403, f"{target} is outside the robot's packages. Add its folder to 'Mesh search folders'.")
    if not target.is_file():
        raise ApiError(404, f"mesh file not found: {target}")
    return target


def find_urdfs(roots, limit=300, budget_s=4.0):
    """Look for robot descriptions so the user can pick instead of typing a path."""
    t0 = time.monotonic()
    found = []
    seen = set()
    for root in roots:
        if not root.is_dir():
            continue
        for dirpath, _, filenames in walk_limited(root, 7):
            if time.monotonic() - t0 > budget_s or len(found) >= limit:
                return found
            for f in filenames:
                lf = f.lower()
                if lf.endswith((".urdf", ".urdf.xacro")):
                    p = os.path.join(dirpath, f)
                    if p not in seen:
                        seen.add(p)
                        found.append(p)
    return found


# --------------------------------------------------------------------------------------
# HTTP handler
# --------------------------------------------------------------------------------------

class Handler(SimpleHTTPRequestHandler):
    server_version = "DotViewer/1"
    protocol_version = "HTTP/1.1"

    # set by main()
    config: ConfigStore = None
    web_root: Path = None
    broker = ("localhost", 1883)
    read_only = False
    quiet = False

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(self.web_root), **kwargs)

    def log_message(self, fmt, *args):
        if not self.quiet:
            sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def log_request(self, code="-", size="-"):
        # Only log API calls and errors; static files and meshes are noise.
        code_i = int(code) if str(code).isdigit() else 0
        if code_i >= 400 or (self.path.startswith("/api/") and not self.path.startswith("/api/asset/")):
            super().log_request(code, size)

    # ---- helpers -------------------------------------------------------------------

    def send_json(self, obj, status=200):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_error_json(self, status, message):
        self.send_json({"error": message}, status)

    def read_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY_BYTES:
            raise ApiError(413, "request body too large")
        return self.rfile.read(length) if length else b""

    def query(self):
        return {k: v[-1] for k, v in parse_qs(urlparse(self.path).query).items()}

    # ---- routing ---------------------------------------------------------------------

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/mqtt" and self.headers.get("Upgrade", "").lower() == "websocket":
            if self.broker is None:
                return self.send_error_json(404, "no MQTT bridge here (--broker none): connect to the broker's own WebSocket port")
            return self.handle_websocket()
        if path.startswith("/api/"):
            return self.api("GET", path)
        if not (self.web_root / "index.html").is_file():
            return self.send_error_json(503, f"viewer not built: run 'npm run build' (looked in {self.web_root})")
        return super().do_GET()

    def do_HEAD(self):
        if urlparse(self.path).path.startswith("/api/"):
            return self.send_error_json(405, "use GET")
        return super().do_HEAD()

    def do_PUT(self):
        path = urlparse(self.path).path
        if path.startswith("/api/"):
            return self.api("PUT", path)
        self.send_error_json(405, "method not allowed")

    def do_POST(self):
        self.do_PUT()

    def api(self, method, path):
        try:
            if method == "GET" and path == "/api/info":
                return self.send_json({
                    "server": "dot-viewer",
                    "version": VERSION,
                    "bridge": self.broker is not None,
                    "broker": f"{self.broker[0]}:{self.broker[1]}" if self.broker else None,
                    "readOnly": self.read_only,
                    "configPath": str(self.config.path),
                    "xacro": bool(shutil.which("xacro")),
                    "home": str(Path.home()),
                    "hostname": socket.gethostname(),
                })
            if path == "/api/config":
                if method == "GET":
                    return self.send_json(self.config.get())
                self.require_writable()
                try:
                    data = json.loads(self.read_body() or b"{}")
                except json.JSONDecodeError as exc:
                    raise ApiError(400, f"invalid JSON: {exc}")
                self.config.put(data)
                return self.send_json({"ok": True})
            if path == "/api/urdf":
                q = self.query()
                p = urdf_path(q.get("path", ""))
                if method == "GET":
                    if q.get("stat"):
                        return self.send_json({"path": str(p), "mtime": p.stat().st_mtime})
                    text, mtime, ro = read_urdf(p)
                    return self.send_json({"path": str(p), "text": text, "mtime": mtime,
                                           "readOnly": ro or self.read_only})
                return self.save_urdf(p)
            if method == "GET" and path == "/api/find-urdfs":
                roots = [Path.home(), *self.config.package_paths()]
                roots += [Path(p) for p in os.environ.get("ROS_PACKAGE_PATH", "").split(os.pathsep) if p]
                return self.send_json({"paths": find_urdfs(roots)})
            if method == "GET" and path.startswith("/api/asset/"):
                return self.serve_asset(path)
            raise ApiError(404, f"unknown endpoint {method} {path}")
        except ApiError as exc:
            self.send_error_json(exc.status, exc.message)
        except (OSError, ValueError) as exc:
            self.send_error_json(500, str(exc))

    def require_writable(self):
        if self.read_only:
            raise ApiError(403, "the server was started with --read-only")

    def save_urdf(self, p: Path):
        self.require_writable()
        if str(p) not in self.config.robot_paths():
            raise ApiError(403, "only URDF files in the viewer's robot list can be saved")
        if p.name.lower().endswith(".xacro"):
            raise ApiError(400, "xacro files can't be saved from the viewer (it shows the expanded URDF)")
        if not looks_like_urdf(p):
            raise ApiError(403, "the file on disk doesn't look like a URDF; refusing to overwrite it")
        body = self.read_body()
        if not ROBOT_RE.search(body):
            raise ApiError(400, "the new text has no <robot> element")
        atomic_write(p, body)
        self.send_json({"ok": True, "mtime": p.stat().st_mtime})

    def serve_asset(self, path):
        # /api/asset/<base64url(urdf path)>/<pkg|abs>/<rest...>
        parts = path.split("/")[3:]
        if len(parts) < 3:
            raise ApiError(400, "bad asset URL")
        try:
            raw = base64.urlsafe_b64decode(parts[0] + "=" * (-len(parts[0]) % 4)).decode("utf-8")
        except (ValueError, UnicodeDecodeError):
            raise ApiError(400, "bad asset URL")
        urdf = urdf_path(raw)
        if not looks_like_urdf(urdf):
            raise ApiError(403, "not a URDF")
        rest = "/".join(unquote(s) for s in parts[2:])
        target = resolve_asset(urdf, parts[1], rest, self.config.package_paths())

        st = target.stat()
        last_mod = email.utils.formatdate(st.st_mtime, usegmt=True)
        ims = self.headers.get("If-Modified-Since")
        if ims:
            try:
                if email.utils.parsedate_to_datetime(ims).timestamp() >= int(st.st_mtime):
                    self.send_response(304)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
            except (TypeError, ValueError):
                pass
        ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(st.st_size))
        self.send_header("Last-Modified", last_mod)
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        with target.open("rb") as f:
            shutil.copyfileobj(f, self.wfile, 256 * 1024)

    # ---- MQTT over WebSocket bridge ----------------------------------------------------

    def handle_websocket(self):
        key = self.headers.get("Sec-WebSocket-Key")
        if not key:
            return self.send_error_json(400, "missing Sec-WebSocket-Key")
        try:
            broker = socket.create_connection(self.broker, timeout=5)
            broker.settimeout(None)
            broker.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        except OSError as exc:
            return self.send_error_json(502, f"can't reach MQTT broker at {self.broker[0]}:{self.broker[1]}: {exc}")

        accept = base64.b64encode(hashlib.sha1((key + WS_GUID).encode()).digest()).decode()
        protocols = [p.strip() for p in (self.headers.get("Sec-WebSocket-Protocol") or "").split(",") if p.strip()]
        self.send_response(101, "Switching Protocols")
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", accept)
        if protocols:
            self.send_header("Sec-WebSocket-Protocol", "mqtt" if "mqtt" in protocols else protocols[0])
        self.end_headers()
        self.wfile.flush()
        self.close_connection = True
        if not self.quiet:
            print(f"{self.address_string()} - MQTT bridge open -> {self.broker[0]}:{self.broker[1]}", file=sys.stderr)

        sock = self.connection
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        send_lock = threading.Lock()
        closed = threading.Event()

        def ws_send(opcode, payload=b""):
            n = len(payload)
            if n < 126:
                header = struct.pack("!BB", 0x80 | opcode, n)
            elif n < 65536:
                header = struct.pack("!BBH", 0x80 | opcode, 126, n)
            else:
                header = struct.pack("!BBQ", 0x80 | opcode, 127, n)
            with send_lock:
                sock.sendall(header + payload)

        def broker_to_ws():
            try:
                while not closed.is_set():
                    data = broker.recv(65536)
                    if not data:
                        break
                    ws_send(0x2, data)
            except OSError:
                pass
            finally:
                closed.set()
                try:
                    ws_send(0x8, struct.pack("!H", 1001))
                except OSError:
                    pass
                try:
                    sock.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass

        threading.Thread(target=broker_to_ws, daemon=True).start()
        rfile = self.rfile
        try:
            while not closed.is_set():
                head = rfile.read(2)
                if len(head) < 2:
                    break
                b1, b2 = head
                opcode = b1 & 0x0F
                length = b2 & 0x7F
                if length == 126:
                    length = struct.unpack("!H", rfile.read(2))[0]
                elif length == 127:
                    length = struct.unpack("!Q", rfile.read(8))[0]
                if length > MAX_WS_FRAME:
                    break
                mask = rfile.read(4) if b2 & 0x80 else None
                data = rfile.read(length)
                if mask and length:
                    m = int.from_bytes((mask * (length // 4 + 1))[:length], "big")
                    data = (int.from_bytes(data, "big") ^ m).to_bytes(length, "big")
                if opcode in (0x0, 0x1, 0x2):
                    broker.sendall(data)
                elif opcode == 0x8:
                    try:
                        ws_send(0x8, data[:2])
                    except OSError:
                        pass
                    break
                elif opcode == 0x9:
                    ws_send(0xA, data)
        except OSError:
            pass
        finally:
            closed.set()
            for s in (broker,):
                try:
                    s.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
                s.close()
            if not self.quiet:
                print(f"{self.address_string()} - MQTT bridge closed", file=sys.stderr)


def parse_host_port(text, default_port):
    host, _, port = text.rpartition(":")
    if not host:
        return text, default_port
    return host, int(port)


def main():
    here = Path(__file__).resolve().parent
    ap = argparse.ArgumentParser(description="Dot Robots URDF viewer server")
    ap.add_argument("--host", default="0.0.0.0", help="address to listen on (default: all interfaces)")
    ap.add_argument("--port", type=int, default=8080, help="HTTP port (default: 8080)")
    ap.add_argument("--web-root", default=str(here.parent / "dist"), help="built viewer folder (default: ../dist)")
    ap.add_argument("--config", default=str(Path.home() / ".config" / "dot_viewer" / "config.json"),
                    help="scene config file (default: ~/.config/dot_viewer/config.json)")
    ap.add_argument("--broker", default="localhost:1883",
                    help="MQTT broker for the /mqtt bridge, or none for no bridge: browsers then use the broker's "
                         "WebSocket port, <this host>:9001 (default: localhost:1883)")
    ap.add_argument("--read-only", action="store_true", help="don't allow saving config or URDF files")
    ap.add_argument("--quiet", action="store_true", help="only log errors")
    args = ap.parse_args()

    Handler.config = ConfigStore(Path(args.config).expanduser())
    Handler.web_root = Path(args.web_root).expanduser().resolve()
    Handler.broker = None if args.broker.lower() in ("", "none") else parse_host_port(args.broker, 1883)
    Handler.read_only = args.read_only
    Handler.quiet = args.quiet

    httpd = ThreadingHTTPServer((args.host, args.port), Handler)
    httpd.daemon_threads = True
    shown = "localhost" if args.host in ("0.0.0.0", "::") else args.host
    print(f"Dot Robots viewer on http://{shown}:{args.port}")
    print(f"  web root : {Handler.web_root}{'' if (Handler.web_root / 'index.html').is_file() else '  (missing: run npm run build)'}")
    print(f"  config   : {Handler.config.path}")
    if Handler.broker:
        print(f"  MQTT     : ws://<this host>:{args.port}/mqtt  ->  {Handler.broker[0]}:{Handler.broker[1]}")
    else:
        print("  MQTT     : no bridge: browsers connect to ws://<this host>:9001")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
