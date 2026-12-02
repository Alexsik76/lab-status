"""The full page's nginx (nginx/default.conf.template) and the image: the public page is not
served from home any more (it is on Cloudflare, cloudflare/), so the image holds no public
build and no second entrance.

The structural tests always run. The live test runs the real nginx with that file (when an
`nginx` binary is installed) and a stub backend.
"""

import http.client
import json
import os
import re
import shutil
import socket
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
FULL_CONF = REPO / "nginx" / "default.conf.template"


def locations(text: str) -> list[str]:
    return [m.group(1).strip() for m in re.finditer(r"^\s*location\s+([^{]+)\{", text, re.M)]


def test_no_public_entrance_at_home() -> None:
    assert not (REPO / "nginx" / "public.conf.template").exists()
    dockerfile = (REPO / "Dockerfile").read_text()
    assert "dist-public" not in dockerfile and "public.conf" not in dockerfile
    assert "npm run build:full" in dockerfile
    compose = (REPO / "docker-compose.yml").read_text()
    assert "8082" not in compose
    assert "- 8081:80" in compose


#: The stack's view-switching settings as the live test sets them (invented addresses).
SITE_ENV = {
    "SITE_PUBLIC_URL": "https://public.example.org",
    "SITE_PROXMOX_URL": "https://pve.example.org:8006",
    "SITE_HOST_URLS": "nas-1=https://nas.example.org",
}


def render(text: str, env: dict[str, str]) -> str:
    """The nginx image's start-up substitution: `${NAME}` of a defined variable only."""
    return re.sub(r"\$\{([A-Z_][A-Z0-9_]*)\}", lambda m: env.get(m.group(1), m.group(0)), text)


def test_site_settings_are_the_only_substitutions() -> None:
    """Only the site settings (the public page's address, the server header links) are
    substituted; the compose file always defines them."""
    names = {"SITE_PUBLIC_URL", "SITE_PROXMOX_URL", "SITE_HOST_URLS"}
    assert set(re.findall(r"\$\{([A-Z_][A-Z0-9_]*)\}", FULL_CONF.read_text())) == names
    compose = (REPO / "docker-compose.yml").read_text()
    for name in names:
        assert f"- {name}=${{{name}:-}}" in compose


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class _Recorder(BaseHTTPRequestHandler):
    """The stub backend: answers everything with a small JSON document and records the request."""

    seen: list[tuple[str, str]] = []

    def _answer(self) -> None:
        self.seen.append((self.command, self.path))
        body = json.dumps({"services": [], "counts": {}, "updatedAt": None}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    do_GET = do_POST = do_PUT = do_DELETE = do_PATCH = _answer

    def log_message(self, *args: object) -> None:
        pass


@pytest.fixture
def full_port(tmp_path: Path):
    nginx = shutil.which("nginx") or (shutil.which("nginx", path="/usr/sbin:/usr/local/sbin"))
    if not nginx:
        pytest.skip("nginx is not installed")
    backend = ThreadingHTTPServer(("127.0.0.1", 0), _Recorder)
    _Recorder.seen = []
    threading.Thread(target=backend.serve_forever, daemon=True).start()

    site = tmp_path / "html"
    (site / "assets").mkdir(parents=True)
    (site / "index.html").write_text("<!doctype html><title>full</title>")
    (site / "assets" / "app.js").write_text("console.log(1)")
    port = _free_port()
    server = (
        render(FULL_CONF.read_text(), SITE_ENV)
        .replace("listen 80;", f"listen 127.0.0.1:{port};")
        .replace("http://api:8000", f"http://127.0.0.1:{backend.server_address[1]}")
        .replace("root /usr/share/nginx/html;", f"root {site};")
    )
    for d in ("logs", "tmp"):
        (tmp_path / d).mkdir()
    (tmp_path / "nginx.conf").write_text(
        # Workers of a root master run as `nobody`, who cannot read pytest's private tmp dirs.
        ("user root root;\n" if os.geteuid() == 0 else "")
        + f"""pid {tmp_path}/nginx.pid;
error_log {tmp_path}/logs/error.log;
events {{}}
http {{
    access_log off;
    client_body_temp_path {tmp_path}/tmp/body;
    proxy_temp_path {tmp_path}/tmp/proxy;
    fastcgi_temp_path {tmp_path}/tmp/fastcgi;
    uwsgi_temp_path {tmp_path}/tmp/uwsgi;
    scgi_temp_path {tmp_path}/tmp/scgi;
    types {{ text/html html; application/javascript js; }}
{server}
}}
"""
    )
    proc = subprocess.Popen(
        [nginx, "-p", str(tmp_path), "-c", str(tmp_path / "nginx.conf"), "-g", "daemon off;"],
        stderr=subprocess.PIPE,
    )
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        try:
            socket.create_connection(("127.0.0.1", port), timeout=0.2).close()
            break
        except OSError:
            if proc.poll() is not None:
                pytest.fail(f"nginx did not start: {proc.stderr.read().decode() if proc.stderr else ''}")
            time.sleep(0.05)
    try:
        yield port
    finally:
        proc.terminate()
        proc.wait(5)
        backend.shutdown()


def _request(port: int, method: str, path: str, headers: dict[str, str] | None = None) -> tuple[int, bytes, dict[str, str]]:
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    conn.request(method, path, body=b"{}" if method in ("POST", "PUT") else None, headers=headers or {})
    response = conn.getresponse()
    body = response.read()
    headers = {k.lower(): v for k, v in response.getheaders()}
    conn.close()
    return response.status, body, headers


def test_live_full_port_settings_and_caching(full_port: int) -> None:
    status, body, headers = _request(full_port, "GET", "/")
    assert status == 200 and b"<title>full</title>" in body
    assert headers["cache-control"] == "no-cache"
    status, _, headers = _request(full_port, "GET", "/assets/app.js")
    assert status == 200 and "immutable" in headers["cache-control"]

    status, body, headers = _request(full_port, "GET", "/site.json")
    assert status == 200 and headers["cache-control"] == "no-cache"
    assert json.loads(body) == {
        "publicUrl": "https://public.example.org",
        "proxmoxUrl": "https://pve.example.org:8006",
        "hostUrls": "nas-1=https://nas.example.org",
    }

    status, body, _ = _request(full_port, "GET", "/api/public")
    assert status == 200 and json.loads(body)["services"] == []
    assert _request(full_port, "POST", "/api/public")[0] == 403
    assert ("GET", "/api/public") in _Recorder.seen


PUBLIC = "https://public.example.org"


def test_live_lab_data_readable_by_the_public_page_only(full_port: int) -> None:
    """The lab view's reads carry CORS for the public page's origin only; nothing else does."""
    status, body, headers = _request(full_port, "GET", "/api/tiles", {"Origin": PUBLIC})
    assert status == 200 and headers["access-control-allow-origin"] == PUBLIC
    assert headers["cache-control"] == "no-store" and "origin" in headers["vary"].lower()
    for path in ("/api/tiles", "/api/stream", "/site.json"):
        status, _, headers = _request(full_port, "GET", path, {"Origin": PUBLIC})
        assert status == 200 and headers["access-control-allow-origin"] == PUBLIC, path
        assert "origin" in headers["vary"].lower(), path
        for other in ("https://elsewhere.example", "https://public.example.org.evil.example", "null"):
            status, _, headers = _request(full_port, "GET", path, {"Origin": other})
            assert status == 200 and "access-control-allow-origin" not in headers, (path, other)
        assert "access-control-allow-origin" not in _request(full_port, "GET", path)[2], path
    # The settings keep their caching rule next to the CORS header.
    assert _request(full_port, "GET", "/site.json", {"Origin": PUBLIC})[2]["cache-control"] == "no-cache"
    assert "access-control-allow-origin" not in _request(full_port, "GET", "/api/public", {"Origin": PUBLIC})[2]


def test_live_preflights_for_the_public_page(full_port: int) -> None:
    """Preflights (CORS and Chrome's private network one) are answered for the public page only."""
    for path, methods in (
        ("/api/tiles", "GET, PUT"),
        ("/api/tiles/a/click", "POST"),
        ("/api/refresh", "POST"),
        ("/api/stream", "GET"),
    ):
        status, _, headers = _request(
            full_port,
            "OPTIONS",
            path,
            {"Origin": PUBLIC, "Access-Control-Request-Method": "GET", "Access-Control-Request-Private-Network": "true"},
        )
        assert status == 204, path
        assert headers["access-control-allow-origin"] == PUBLIC, path
        assert headers["access-control-allow-methods"] == methods, path
        assert headers["access-control-allow-private-network"] == "true", path
        status, _, headers = _request(full_port, "OPTIONS", path, {"Origin": "https://elsewhere.example"})
        assert headers.get("access-control-allow-origin", "") == "", path
    headers = _request(full_port, "OPTIONS", "/api/tiles", {"Origin": PUBLIC})[2]
    assert headers["access-control-allow-headers"] == "Content-Type"
    assert not any(method == "OPTIONS" for method, _ in _Recorder.seen)


def test_live_writes_only_from_the_page_and_the_public_page(full_port: int) -> None:
    own = {"Origin": "http://127.0.0.1", "Host": "127.0.0.1", "Content-Type": "application/json"}
    for origin in ("https://elsewhere.example", "https://public.example.org.evil.example", "null"):
        foreign = {"Origin": origin, "Content-Type": "application/json"}
        assert _request(full_port, "PUT", "/api/tiles", foreign)[0] == 403, origin
        assert _request(full_port, "POST", "/api/tiles/a/click", foreign)[0] == 403, origin
        assert _request(full_port, "POST", "/api/refresh", foreign)[0] == 403, origin
    for headers in (own, {"Origin": PUBLIC, "Content-Type": "application/json"}):
        _Recorder.seen = []
        assert _request(full_port, "PUT", "/api/tiles", headers)[0] == 200
        assert _request(full_port, "POST", "/api/tiles/a/click", headers)[0] == 200
        assert _request(full_port, "POST", "/api/refresh", headers)[0] == 200
        assert {("PUT", "/api/tiles"), ("POST", "/api/tiles/a/click"), ("POST", "/api/refresh")} <= set(_Recorder.seen)
    status, _, headers = _request(full_port, "PUT", "/api/tiles", {"Origin": PUBLIC, "Content-Type": "application/json"})
    assert headers["access-control-allow-origin"] == PUBLIC
    # Without an Origin (curl, the backend's own checks) as before.
    assert _request(full_port, "PUT", "/api/tiles")[0] == 200
    assert _request(full_port, "DELETE", "/api/tiles")[0] == 403
    assert _request(full_port, "GET", "/api/tiles/a/click")[0] == 403


def test_live_public_url_with_trailing_slash(tmp_path: Path) -> None:
    """The setting may end with a slash; the origin still matches (structural: the maps)."""
    text = render(FULL_CONF.read_text(), {"SITE_PUBLIC_URL": PUBLIC + "/"})
    assert f'"{PUBLIC}/" $http_origin;' in text
    assert 'map "$http_origin/" $public_origin_b' in text
