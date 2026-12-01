"""The tile list in Google Drive, as `tiles.json` in a folder of its own.

Access is an OAuth client of the owner's Google Cloud project with the `drive.file` scope: the
service sees only the folder and file it created itself. A refresh token for that client is
made once with scripts/gdrive_token.py. Drive keeps the earlier versions of the file itself
(Manage versions), so no backups are written here. The marker is the file's Drive `version`.

The last text read or written is also kept in `cache_dir`: when Drive cannot be reached, the
list is served from it, read-only.
"""

import logging
import time
from pathlib import Path
from typing import Any

import httpx

from .storage import AUTH_FAILED, FILE_NAME, UNREACHABLE, WRITE_FAILED, Snapshot, StorageError, write_atomically

log = logging.getLogger(__name__)

TOKEN_URL = "https://oauth2.googleapis.com/token"
FILES_URL = "https://www.googleapis.com/drive/v3/files"
UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files"
FOLDER_TYPE = "application/vnd.google-apps.folder"
TIMEOUT_S = 15.0
#: The served cache's marker: any Drive version differs from it, so the list is re-read.
CACHED = "cached"


class DriveError(Exception):
    def __init__(self, reason: str, detail: str) -> None:
        super().__init__(detail)
        self.reason = reason


def _quoted(value: str) -> str:
    return "'" + value.replace("\\", "\\\\").replace("'", "\\'") + "'"


class DriveStorage:
    batch_clicks = True

    def __init__(
        self,
        client: httpx.AsyncClient,
        client_id: str,
        client_secret: str,
        refresh_token: str,
        folder: str = "lab-status",
        cache_dir: str | Path | None = None,
    ) -> None:
        self._client = client
        self._credentials = {"client_id": client_id, "client_secret": client_secret, "refresh_token": refresh_token}
        self.folder = folder
        self._cache = Path(cache_dir) / FILE_NAME if cache_dir else None
        self._token: str | None = None
        self._token_until = 0.0
        self._folder_id: str | None = None
        self._file_id: str | None = None

    async def read(self, known: object) -> Snapshot:
        try:
            meta = await self._find_file()
            if meta is None:
                return Snapshot(None, None)
            if meta["version"] == known:
                return Snapshot(None, known)
            response = await self._request("GET", f"{FILES_URL}/{meta['id']}", params={"alt": "media"})
            text = response.content.decode("utf-8")
        except (httpx.HTTPError, DriveError, KeyError, ValueError) as exc:
            reason = exc.reason if isinstance(exc, DriveError) else UNREACHABLE
            log.warning("Tiles: Google Drive read failed (%s): %s", reason, exc)
            cached = self._read_cache() if known is None else None
            if cached is not None:
                return Snapshot(cached, CACHED, reason)
            raise StorageError(reason) from exc
        self._write_cache(text)
        return Snapshot(text, meta["version"])

    async def write(self, text: str, backup: bool) -> object:
        try:
            if self._file_id is None and await self._find_file() is None:
                created = await self._request(
                    "POST",
                    FILES_URL,
                    params={"fields": "id"},
                    json={"name": FILE_NAME, "parents": [await self._folder()], "mimeType": "application/json"},
                )
                self._file_id = created.json()["id"]
            response = await self._request(
                "PATCH",
                f"{UPLOAD_URL}/{self._file_id}",
                params={"uploadType": "media", "fields": "id,version"},
                content=text.encode("utf-8"),
                headers={"Content-Type": "application/json; charset=utf-8"},
            )
            version = response.json()["version"]
        except (httpx.HTTPError, DriveError, KeyError, ValueError) as exc:
            reason = exc.reason if isinstance(exc, DriveError) else WRITE_FAILED
            log.error("Tiles: Google Drive write failed (%s): %s", reason, exc)
            raise StorageError(reason) from exc
        self._write_cache(text)
        return version

    async def _find_file(self) -> dict[str, Any] | None:
        """The file's id and version; None when there is none yet."""
        if self._file_id is not None:
            response = await self._request(
                "GET", f"{FILES_URL}/{self._file_id}", params={"fields": "id,version,trashed"}, missing_ok=True
            )
            meta = response.json() if response.status_code != 404 else None
            if meta is not None and not meta.get("trashed"):
                return meta
            self._file_id = None
        query = f"name = {_quoted(FILE_NAME)} and {_quoted(await self._folder())} in parents and trashed = false"
        files = await self._list(query, "files(id,version)")
        if not files:
            return None
        self._file_id = files[0]["id"]
        return files[0]

    async def _folder(self) -> str:
        if self._folder_id is None:
            query = f"name = {_quoted(self.folder)} and mimeType = '{FOLDER_TYPE}' and 'root' in parents and trashed = false"
            folders = await self._list(query, "files(id)")
            if folders:
                self._folder_id = folders[0]["id"]
            else:
                created = await self._request(
                    "POST", FILES_URL, params={"fields": "id"}, json={"name": self.folder, "mimeType": FOLDER_TYPE}
                )
                self._folder_id = created.json()["id"]
                log.info("Tiles: created the Google Drive folder %r", self.folder)
        return self._folder_id

    async def _list(self, query: str, fields: str) -> list[dict[str, Any]]:
        response = await self._request(
            "GET", FILES_URL, params={"q": query, "fields": fields, "spaces": "drive", "orderBy": "createdTime"}
        )
        return response.json().get("files", [])

    async def _request(
        self, method: str, url: str, missing_ok: bool = False, headers: dict[str, str] | None = None, **kwargs: Any
    ) -> httpx.Response:
        retried = False
        while True:
            auth = {"Authorization": f"Bearer {await self._access_token()}"}
            response = await self._client.request(
                method, url, headers={**(headers or {}), **auth}, timeout=TIMEOUT_S, **kwargs
            )
            if response.status_code == 401 and not retried:
                self._token, retried = None, True
                continue
            if response.status_code == 404 and missing_ok:
                return response
            if response.status_code in (401, 403):
                raise DriveError(AUTH_FAILED, f"HTTP {response.status_code} from Drive")
            if response.is_error:
                raise DriveError(UNREACHABLE, f"HTTP {response.status_code} from Drive")
            return response

    async def _access_token(self) -> str:
        if self._token is not None and time.monotonic() < self._token_until:
            return self._token
        response = await self._client.post(
            TOKEN_URL, data={**self._credentials, "grant_type": "refresh_token"}, timeout=TIMEOUT_S
        )
        if response.status_code in (400, 401):
            raise DriveError(AUTH_FAILED, f"token refresh refused (HTTP {response.status_code})")
        if response.is_error:
            raise DriveError(UNREACHABLE, f"token refresh failed (HTTP {response.status_code})")
        body = response.json()
        self._token = body["access_token"]
        self._token_until = time.monotonic() + float(body.get("expires_in", 3600)) - 60
        return self._token

    def _read_cache(self) -> str | None:
        if self._cache is None:
            return None
        try:
            return self._cache.read_text(encoding="utf-8")
        except OSError:
            return None

    def _write_cache(self, text: str) -> None:
        if self._cache is None:
            return
        try:
            self._cache.parent.mkdir(parents=True, exist_ok=True)
            write_atomically(self._cache, text)
        except OSError as exc:
            log.warning("Tiles: cannot write the local copy %s: %s", self._cache, exc)
