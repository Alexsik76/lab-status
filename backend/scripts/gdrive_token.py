"""Makes the Google Drive refresh token for the tiles' storage (GDRIVE_REFRESH_TOKEN), once.

The OAuth client comes from the environment (GDRIVE_CLIENT_ID, GDRIVE_CLIENT_SECRET, or the
same names in lower case). Google
sends its answer to http://localhost:8765/ (add that address to the client's authorized
redirect URIs if the client is of the "Web application" type). The scope is `drive.file`:
only files this client creates. The refresh token is written to a file readable only by its
owner and never printed.

On a computer with a browser:

    python3 scripts/gdrive_token.py local <token file>

On a machine without one (the consent is given in a browser elsewhere):

    python3 scripts/gdrive_token.py start <state file>
        prints the consent address; open it in any browser and allow access. The browser then
        fails to open http://localhost:8765/?...; copy that whole address from its address bar.
    python3 scripts/gdrive_token.py finish <state file> '<copied address>' <token file>
"""

import base64
import hashlib
import http.server
import json
import os
import secrets
import sys
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from pathlib import Path

PORT = 8765
REDIRECT_URI = f"http://localhost:{PORT}/"
SCOPE = "https://www.googleapis.com/auth/drive.file"
AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"


def client() -> tuple[str, str]:
    client_id = os.environ.get("GDRIVE_CLIENT_ID") or os.environ.get("gdrive_client_id", "")
    client_secret = os.environ.get("GDRIVE_CLIENT_SECRET") or os.environ.get("gdrive_client_secret", "")
    if not client_id or not client_secret:
        raise SystemExit("GDRIVE_CLIENT_ID and GDRIVE_CLIENT_SECRET must be set.")
    return client_id, client_secret


def write_private(path: Path, text: str) -> None:
    fd = os.open(path.expanduser(), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    os.fchmod(fd, 0o600)
    with os.fdopen(fd, "w") as handle:
        handle.write(text)


def consent_url(client_id: str, state: str, verifier: str) -> str:
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return AUTH_URL + "?" + urllib.parse.urlencode(
        {
            "client_id": client_id,
            "redirect_uri": REDIRECT_URI,
            "response_type": "code",
            "scope": SCOPE,
            "access_type": "offline",
            "prompt": "consent",
            "state": state,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        }
    )


def exchange(answer: dict[str, str], state: str, verifier: str, output: Path) -> int:
    if answer.get("state") != state:
        print("The answer does not match this request (state); nothing written.")
        return 1
    if "error" in answer or "code" not in answer:
        print(f"Google refused: {answer.get('error', 'no code in the answer')}")
        return 1
    client_id, client_secret = client()
    body = urllib.parse.urlencode(
        {
            "client_id": client_id,
            "client_secret": client_secret,
            "code": answer["code"],
            "code_verifier": verifier,
            "grant_type": "authorization_code",
            "redirect_uri": REDIRECT_URI,
        }
    ).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request(TOKEN_URL, data=body)) as response:
            tokens = json.load(response)
    except urllib.error.HTTPError as exc:
        print(f"The token exchange failed: HTTP {exc.code}")
        return 1
    refresh_token = tokens.get("refresh_token")
    if not refresh_token:
        print("Google sent no refresh token; nothing written.")
        return 1
    write_private(output, refresh_token + "\n")
    print(f"The refresh token is in {output} (mode 600). Store it as GDRIVE_REFRESH_TOKEN, then delete the file.")
    return 0


def local(output: Path) -> int:
    client_id, _ = client()
    state, verifier = secrets.token_urlsafe(16), secrets.token_urlsafe(64)
    url = consent_url(client_id, state, verifier)
    answer: dict[str, str] = {}

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            query = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(self.path).query))
            if "code" not in query and "error" not in query:
                self.send_response(404)
                self.end_headers()
                return
            answer.update(query)
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.end_headers()
            self.wfile.write("Done, this tab can be closed.\n".encode())

        def log_message(self, *args: object) -> None:
            pass

    server = http.server.HTTPServer(("127.0.0.1", PORT), Handler)
    print("Open this address if the browser does not open by itself:\n\n" + url + "\n")
    webbrowser.open(url)
    while not answer:
        server.handle_request()
    server.server_close()
    return exchange(answer, state, verifier, output)


def start(state_file: Path) -> int:
    client_id, _ = client()
    state, verifier = secrets.token_urlsafe(16), secrets.token_urlsafe(64)
    write_private(state_file, json.dumps({"state": state, "verifier": verifier}))
    print(consent_url(client_id, state, verifier))
    return 0


def finish(state_file: Path, address: str, output: Path) -> int:
    saved = json.loads(state_file.expanduser().read_text())
    answer = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(address.strip()).query))
    result = exchange(answer, saved["state"], saved["verifier"], output)
    if result == 0:
        state_file.expanduser().unlink(missing_ok=True)
    return result


def main(args: list[str]) -> int:
    if len(args) == 2 and args[0] == "local":
        return local(Path(args[1]))
    if len(args) == 2 and args[0] == "start":
        return start(Path(args[1]))
    if len(args) == 4 and args[0] == "finish":
        return finish(Path(args[1]), args[2], Path(args[3]))
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
