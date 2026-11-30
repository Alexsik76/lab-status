"""The public port (nginx/public.conf.template) exposes the public page and GET /api/public only.

The structural tests always run. The live test runs the real nginx with that file (when an
`nginx` binary is installed), with a stub backend that records every request it receives, and
checks that only GET /api/public ever reaches the backend; everything else is 404.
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
CONF = REPO / "nginx" / "public.conf.template"
FULL_CONF = REPO / "nginx" / "default.conf.template"

#: Paths the full page's port serves that must not exist on the public port.
FORBIDDEN = [
    ("GET", "/api/stream"),
    ("POST", "/api/refresh"),
    ("GET", "/api/refresh"),
    ("GET", "/api/tiles"),
    ("PUT", "/api/tiles"),
    ("POST", "/api/tiles/abc/click"),
    ("GET", "/api/health"),
    ("GET", "/api/service-status"),
    ("GET", "/api/public/../stream"),
    ("GET", "/api/publicx"),
    ("GET", "/api/"),
    ("GET", "/topology"),
    ("GET", "/arp"),
    ("GET", "/home"),
    ("GET", "/assets/full-app.js"),
]


def locations(text: str) -> list[str]:
    return [m.group(1).strip() for m in re.finditer(r"^\s*location\s+([^{]+)\{", text, re.M)]


def test_public_conf_locations_are_the_allow_list() -> None:
    text = CONF.read_text()
    assert locations(text) == ["= /api/public", "= /site.json", "/api/", "/"]
    assert re.findall(r"proxy_pass\s+([^;]+);", text) == ["http://api:8000/api/public"]
    for name in ("stream", "refresh", "tiles", "health", "service-status"):
        assert f"/api/{name}" not in text
    assert "root /usr/share/nginx/public;" in text
    # No fallback that would serve a page for any path.
    assert re.findall(r"try_files\s+([^;]+);", text) == ["$uri $uri/ =404"]


def test_public_root_holds_only_the_public_build() -> None:
    dockerfile = (REPO / "Dockerfile").read_text()
    assert "COPY --from=build /app/dist-public /usr/share/nginx/public" in dockerfile
    assert "/usr/share/nginx/public" not in FULL_CONF.read_text()


#: The stack's view-switching settings as the live test sets them (invented addresses).
SITE_ENV = {
    "SITE_PUBLIC_URL": "https://public.example.org",
    "SITE_FULL_URL": "https://status.example.net",
    "SITE_PROBE_URL": "https://probe.example.net",
}


def render(text: str, env: dict[str, str]) -> str:
    """The nginx image's start-up substitution: `${NAME}` of a defined variable only."""
    return re.sub(r"\$\{([A-Z_][A-Z0-9_]*)\}", lambda m: env.get(m.group(1), m.group(0)), text)


def test_site_settings_are_the_only_substitutions() -> None:
    """Only the three view-switching settings are substituted; the compose file always defines them."""
    names = {"SITE_PUBLIC_URL", "SITE_FULL_URL", "SITE_PROBE_URL"}
    for conf in (CONF, FULL_CONF):
        assert set(re.findall(r"\$\{([A-Z_][A-Z0-9_]*)\}", conf.read_text())) == names, conf.name
    compose = (REPO / "docker-compose.yml").read_text()
    for name in names:
        assert f"- {name}=${{{name}:-}}" in compose


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class _Recorder(BaseHTTPRequestHandler):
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
def public_port(tmp_path: Path):
    nginx = shutil.which("nginx") or (shutil.which("nginx", path="/usr/sbin:/usr/local/sbin"))
    if not nginx:
        pytest.skip("nginx is not installed")
    backend = ThreadingHTTPServer(("127.0.0.1", 0), _Recorder)
    _Recorder.seen = []
    threading.Thread(target=backend.serve_forever, daemon=True).start()

    site = tmp_path / "public"
    (site / "assets").mkdir(parents=True)
    (site / "index.html").write_text("<!doctype html><title>public</title>")
    (site / "assets" / "public.js").write_text("console.log(1)")
    port = _free_port()
    server = (
        render(CONF.read_text(), SITE_ENV)
        .replace("listen 8082;", f"listen 127.0.0.1:{port};")
        .replace("http://api:8000", f"http://127.0.0.1:{backend.server_address[1]}")
        .replace("root /usr/share/nginx/public;", f"root {site};")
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


def test_live_public_port_serves_only_the_allow_list(public_port: int) -> None:
    status, body, headers = _request(public_port, "GET", "/")
    assert status == 200 and b"<title>public</title>" in body
    assert "default-src 'self'" in headers["content-security-policy"]
    assert headers["x-frame-options"] == "DENY"
    assert headers["cache-control"] == "no-cache"
    status, _, headers = _request(public_port, "GET", "/assets/public.js")
    assert status == 200 and "immutable" in headers["cache-control"]

    status, body, _ = _request(public_port, "GET", "/api/public")
    assert status == 200 and json.loads(body)["services"] == []

    status, body, headers = _request(public_port, "GET", "/site.json")
    assert status == 200 and headers["cache-control"] == "no-cache"
    assert json.loads(body) == {
        "publicUrl": "https://public.example.org",
        "fullUrl": "https://status.example.net",
        "probeUrl": "https://probe.example.net",
    }
    assert "connect-src 'self' https://probe.example.net;" in headers["content-security-policy"]

    for method, path in FORBIDDEN:
        assert _request(public_port, method, path)[0] == 404, (method, path)
    for method in ("POST", "PUT", "DELETE"):
        assert _request(public_port, method, "/api/public")[0] == 403, method

    # The backend saw the public endpoint and nothing else.
    assert set(_Recorder.seen) == {("GET", "/api/public")}


def test_live_rate_limit_is_per_visitor(public_port: int) -> None:
    """Behind Cloudflare each visitor (CF-Connecting-IP) has its own budget: one visitor
    flooding the endpoint gets 429 while another still gets answers."""
    flood = {"CF-Connecting-IP": "198.51.100.7"}
    codes = [_request(public_port, "GET", "/api/public", flood)[0] for _ in range(40)]
    assert codes.count(429) > 0 and codes[0] == 200
    assert set(codes) <= {200, 429}
    assert _request(public_port, "GET", "/api/public", {"CF-Connecting-IP": "203.0.113.9"})[0] == 200
