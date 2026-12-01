"""Makes the Google Drive refresh token for the tiles' storage (GDRIVE_REFRESH_TOKEN), once.

Run it on a computer with a browser, with the OAuth client in the environment:

    GDRIVE_CLIENT_ID=... GDRIVE_CLIENT_SECRET=... python3 scripts/gdrive_token.py <output file>

It opens Google's consent page for the `drive.file` scope (only files this client creates),
receives the answer on http://localhost:8765/ (add that address to the client's authorized
redirect URIs if the client is of the "Web application" type) and writes the refresh token
to the output file, readable only by its owner. The token is never printed.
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


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    output = Path(sys.argv[1]).expanduser()
    client_id = os.environ.get("GDRIVE_CLIENT_ID", "")
    client_secret = os.environ.get("GDRIVE_CLIENT_SECRET", "")
    if not client_id or not client_secret:
        print("GDRIVE_CLIENT_ID and GDRIVE_CLIENT_SECRET must be set.")
        return 2

    state = secrets.token_urlsafe(16)
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    url = AUTH_URL + "?" + urllib.parse.urlencode(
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
    print("Open this address if the browser does not open by itself:\n")
    print(url + "\n")
    webbrowser.open(url)
    while not answer:
        server.handle_request()
    server.server_close()

    if answer.get("state") != state:
        print("The answer does not match this request (state); nothing written.")
        return 1
    if "error" in answer:
        print(f"Google refused: {answer['error']}")
        return 1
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
    fd = os.open(output, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as handle:
        handle.write(refresh_token + "\n")
    print(f"The refresh token is in {output} (mode 600). Store it as GDRIVE_REFRESH_TOKEN, then delete the file.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
