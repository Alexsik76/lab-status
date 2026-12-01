"""The tile list in Google Drive, as `tiles.json` in a folder of its own.

Access is an OAuth client of the owner's Google Cloud project with the `drive.file` scope: the
service sees only the folder and file it created itself. A refresh token for that client is
made once with scripts/gdrive_token.py. The marker is the file's Drive `version`. Before an edit
of the list (`backup`) the file is copied into `backups/` of the same folder (the latest
`BACKUPS_KEPT`): Drive's own versions are shared with the click writes and expire.

The last text read or written that is a tile list is also kept in `cache_dir`: when Drive
cannot be reached, or the file there is not a tile list, the list is served from it, read-only.
An empty file counts as no list yet.
"""

import json
import logging
import secrets
import time
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx

from ..stream.polling import utc_now
from .models import parse_document
from .storage import (
    AUTH_FAILED,
    BACKUP_DIR,
    BACKUPS_KEPT,
    FILE_NAME,
    UNREACHABLE,
    UNREADABLE,
    WRITE_FAILED,
    Snapshot,
    StorageError,
    write_atomically,
)

log = logging.getLogger(__name__)

TOKEN_URL = "https://oauth2.googleapis.com/token"
FILES_URL = "https://www.googleapis.com/drive/v3/files"
UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files"
FOLDER_TYPE = "application/vnd.google-apps.folder"
TIMEOUT_S = 15.0
#: The served cache's marker: any Drive version differs from it, so the list is re-read.
CACHED = "cached"
#: Reasons of a 403 that are a rate limit or a used-up quota, not a refused token.
LIMIT_REASONS = frozenset(
    {
        "rateLimitExceeded",
        "userRateLimitExceeded",
        "dailyLimitExceeded",
        "quotaExceeded",
        "storageQuotaExceeded",
        "sharingRateLimitExceeded",
    }
)
ERRORS = (httpx.HTTPError, KeyError, ValueError, TypeError)


class DriveError(Exception):
    """`reason` None: a transient failure (unreachable on read, write_failed on write)."""

    def __init__(self, reason: str | None, detail: str) -> None:
        super().__init__(detail)
        self.reason = reason


def _limited(response: httpx.Response) -> bool:
    try:
        errors = response.json()["error"]["errors"]
        return any(isinstance(e, dict) and e.get("reason") in LIMIT_REASONS for e in errors)
    except (ValueError, KeyError, TypeError):
        return False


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
        clock: Callable[[], datetime] = utc_now,
    ) -> None:
        self._client = client
        self._clock = clock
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
        except (DriveError, *ERRORS) as exc:
            reason = (exc.reason if isinstance(exc, DriveError) else None) or UNREACHABLE
            log.warning("Tiles: Google Drive read failed (%s): %s", reason, exc)
            return self._fallback(known, reason, exc)
        if not response.content.strip():
            return Snapshot(None, meta["version"])
        try:
            text = response.content.decode("utf-8")
            parse_document(text)
        except ValueError as exc:
            log.warning("Tiles: %s in Google Drive is not a tile list: %s", FILE_NAME, exc)
            return self._fallback(known, UNREADABLE, exc)
        self._write_cache(text)
        return Snapshot(text, meta["version"])

    def _fallback(self, known: object, reason: str, exc: Exception) -> Snapshot:
        """The local copy on a first read; otherwise the store keeps the list it has."""
        cached = self._read_cache() if known is None else None
        if cached is not None:
            return Snapshot(cached, CACHED, reason)
        raise StorageError(reason) from exc

    async def write(self, text: str, backup: bool) -> object:
        try:
            if self._file_id is None and await self._find_file() is None:
                version = await self._create(text)
            else:
                if backup:
                    await self._backup()
                response = await self._request(
                    "PATCH",
                    f"{UPLOAD_URL}/{self._file_id}",
                    params={"uploadType": "media", "fields": "id,version"},
                    content=text.encode("utf-8"),
                    headers={"Content-Type": "application/json; charset=utf-8"},
                )
                version = response.json()["version"]
        except (DriveError, *ERRORS) as exc:
            reason = (exc.reason if isinstance(exc, DriveError) else None) or WRITE_FAILED
            log.error("Tiles: Google Drive write failed (%s): %s", reason, exc)
            raise StorageError(reason) from exc
        self._write_cache(text)
        return version

    async def _create(self, text: str) -> object:
        """The file with its content in one request (no empty file is left behind)."""
        boundary = f"lab-status-{secrets.token_hex(12)}"
        metadata = json.dumps({"name": FILE_NAME, "parents": [await self._folder()], "mimeType": "application/json"})
        part = "--{b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n"
        body = (
            (part.format(b=boundary) + metadata + "\r\n" + part.format(b=boundary)).encode("utf-8")
            + text.encode("utf-8")
            + f"\r\n--{boundary}--\r\n".encode()
        )
        response = await self._request(
            "POST",
            UPLOAD_URL,
            params={"uploadType": "multipart", "fields": "id,version"},
            content=body,
            headers={"Content-Type": f"multipart/related; boundary={boundary}"},
        )
        created = response.json()
        self._file_id = created["id"]
        return created["version"]

    async def _backup(self) -> None:
        """Copies the file into `backups/` and drops the oldest copies; a failure is logged
        and does not stop the save."""
        try:
            folder = await self._subfolder(BACKUP_DIR, await self._folder())
            stamp = self._clock().astimezone(UTC).strftime("%Y%m%dT%H%M%S%fZ")
            await self._request(
                "POST",
                f"{FILES_URL}/{self._file_id}/copy",
                params={"fields": "id"},
                json={"name": f"tiles-{stamp}.json", "parents": [folder]},
            )
            copies = await self._list(f"{_quoted(folder)} in parents and trashed = false", "files(id,name)")
            copies.sort(key=lambda f: f["name"])
            for stale in copies[:-BACKUPS_KEPT]:
                await self._request("DELETE", f"{FILES_URL}/{stale['id']}", missing_ok=True)
        except (DriveError, *ERRORS) as exc:
            log.warning("Tiles: Google Drive backup before the save failed: %s", exc)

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
        """The folder's id; looked up again when the remembered folder was trashed or deleted."""
        if self._folder_id is not None:
            response = await self._request(
                "GET", f"{FILES_URL}/{self._folder_id}", params={"fields": "id,trashed"}, missing_ok=True
            )
            if response.status_code != 404 and not response.json().get("trashed"):
                return self._folder_id
            log.info("Tiles: the Google Drive folder %r is gone; looking for it again", self.folder)
            self._folder_id = None
        self._folder_id = await self._subfolder(self.folder, "root")
        return self._folder_id

    async def _subfolder(self, name: str, parent: str) -> str:
        """The id of the folder `name` in `parent`, created when there is none."""
        query = f"name = {_quoted(name)} and mimeType = '{FOLDER_TYPE}' and {_quoted(parent)} in parents and trashed = false"
        folders = await self._list(query, "files(id)")
        if folders:
            return folders[0]["id"]
        body: dict[str, Any] = {"name": name, "mimeType": FOLDER_TYPE}
        if parent != "root":
            body["parents"] = [parent]
        created = await self._request("POST", FILES_URL, params={"fields": "id"}, json=body)
        log.info("Tiles: created the Google Drive folder %r", name)
        return created.json()["id"]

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
            if response.status_code == 403 and _limited(response):
                raise DriveError(None, "HTTP 403 from Drive: rate limit or quota")
            if response.status_code in (401, 403):
                raise DriveError(AUTH_FAILED, f"HTTP {response.status_code} from Drive")
            if response.is_error:
                raise DriveError(None, f"HTTP {response.status_code} from Drive")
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
            raise DriveError(None, f"token refresh failed (HTTP {response.status_code})")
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
