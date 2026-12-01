import asyncio
import importlib.util
import json
import re
import stat
import time
from pathlib import Path
from urllib.parse import parse_qs

import httpx
import pytest

from app.tiles import DriveStorage, StoreUnavailable, TileList, TilesSource, TileStore
from app.tiles.storage import (
    AUTH_FAILED,
    BACKUPS_KEPT,
    UNREACHABLE,
    UNREADABLE,
    WRITE_FAILED,
    Snapshot,
    StorageError,
)


def tile(tile_id: str, col: int = 0, row: int = 0, **extra) -> dict:
    return {"id": tile_id, "name": tile_id.title(), "url": f"http://{tile_id}.example.test/", "col": col, "row": row, **extra}


class FakeDrive:
    """Just enough of the Drive v3 API and the OAuth token endpoint for DriveStorage."""

    def __init__(self) -> None:
        self.files: dict[str, dict] = {}
        self.uploads = 0
        self.token_requests = 0
        self.requests: list[tuple[str, str]] = []
        self.down = False
        self.refuse_token = False
        self.expire_next_token = False
        #: Answer every API request with 403 and this error reason ("" for none).
        self.forbid: str | None = None
        #: Apply the next upload, then lose its answer (a timeout).
        self.lose_upload_answer = False
        #: Answer copies with HTTP 500.
        self.break_copies = False
        self._ids = 0

    def _new_id(self) -> str:
        self._ids += 1
        return f"id{self._ids}"

    def add(self, name: str, parent: str | None, content: bytes | None = None, folder: bool = False) -> str:
        file_id = self._new_id()
        self.files[file_id] = {
            "id": file_id, "name": name, "parent": parent or "root", "folder": folder,
            "content": content, "version": 1, "trashed": False,
        }
        return file_id

    def _children(self, file_id: str) -> list[str]:
        found = [f["id"] for f in self.files.values() if f["parent"] == file_id]
        return found + [c for child in found for c in self._children(child)]

    def trash(self, file_id: str) -> None:
        for item in [file_id, *self._children(file_id)]:
            self.files[item]["trashed"] = True

    def delete(self, file_id: str) -> None:
        for item in [file_id, *self._children(file_id)]:
            del self.files[item]

    def _parent_missing(self, parent: str) -> bool:
        return parent != "root" and parent not in self.files

    def handler(self, request: httpx.Request) -> httpx.Response:
        if self.down:
            raise httpx.ConnectError("no route")
        url = request.url
        if url.host == "oauth2.googleapis.com":
            self.token_requests += 1
            form = parse_qs(request.content.decode())
            if self.refuse_token or form["refresh_token"] != ["refresh-1"]:
                return httpx.Response(400, json={"error": "invalid_grant"})
            return httpx.Response(200, json={"access_token": f"access-{self.token_requests}", "expires_in": 3600})
        if request.headers["Authorization"] != f"Bearer access-{self.token_requests}" or self.expire_next_token:
            self.expire_next_token = False
            return httpx.Response(401)
        if self.forbid is not None:
            errors = [{"reason": self.forbid, "domain": "usageLimits"}] if self.forbid else []
            return httpx.Response(403, json={"error": {"code": 403, "errors": errors}})
        path = url.path
        self.requests.append((request.method, path))
        if path == "/drive/v3/files" and request.method == "GET":
            return httpx.Response(200, json={"files": self._search(url.params["q"])})
        if path == "/drive/v3/files" and request.method == "POST":
            body = json.loads(request.content)
            parent = (body.get("parents") or ["root"])[0]
            if self._parent_missing(parent):
                return httpx.Response(404)
            file_id = self.add(body["name"], parent, folder=body["mimeType"].endswith("folder"))
            return httpx.Response(200, json={"id": file_id})
        if path == "/upload/drive/v3/files" and request.method == "POST":
            assert url.params["uploadType"] == "multipart"
            boundary = request.headers["Content-Type"].split("boundary=", 1)[1]
            parts = request.content.split(f"--{boundary}".encode())
            meta, content = (part.split(b"\r\n\r\n", 1)[1][: -len(b"\r\n")] for part in parts[1:3])
            body = json.loads(meta)
            if self._parent_missing(body["parents"][0]):
                return httpx.Response(404)
            file_id = self.add(body["name"], body["parents"][0], content)
            self.uploads += 1
            return httpx.Response(200, json={"id": file_id, "version": "1"})
        if path.startswith("/drive/v3/files/") and path.endswith("/copy"):
            source = self.files.get(path.split("/")[-2])
            body = json.loads(request.content)
            if self.break_copies:
                return httpx.Response(500)
            if source is None or self._parent_missing(body["parents"][0]):
                return httpx.Response(404)
            file_id = self.add(body["name"], body["parents"][0], source["content"])
            return httpx.Response(200, json={"id": file_id})
        if path.startswith("/drive/v3/files/"):
            item = self.files.get(path.rsplit("/", 1)[1])
            if item is None:
                return httpx.Response(404)
            if request.method == "DELETE":
                self.delete(item["id"])
                return httpx.Response(204)
            if url.params.get("alt") == "media":
                return httpx.Response(200, content=item["content"] or b"")
            return httpx.Response(200, json={"id": item["id"], "version": str(item["version"]), "trashed": item["trashed"]})
        if path.startswith("/upload/drive/v3/files/") and request.method == "PATCH":
            item = self.files.get(path.rsplit("/", 1)[1])
            if item is None:
                return httpx.Response(404)
            item["content"] = request.content
            item["version"] += 1
            self.uploads += 1
            if self.lose_upload_answer:
                self.lose_upload_answer = False
                raise httpx.ReadTimeout("answer lost")
            return httpx.Response(200, json={"id": item["id"], "version": str(item["version"])})
        return httpx.Response(400)

    def _search(self, query: str) -> list[dict]:
        name = re.search(r"name = '([^']*)'", query)
        folder = "mimeType = 'application/vnd.google-apps.folder'" in query
        parent = re.search(r"'([^']*)' in parents", query).group(1)
        return [
            {"id": f["id"], "name": f["name"], "version": str(f["version"])}
            for f in sorted(self.files.values(), key=lambda f: int(f["id"][2:]))
            if (name is None or (f["name"] == name.group(1) and f["folder"] == folder))
            and f["parent"] == parent and not f["trashed"]
        ]

    def tiles_file(self) -> dict:
        (item,) = [f for f in self.files.values() if f["name"] == "tiles.json" and f["parent"] in self.files
                   and self.files[f["parent"]]["name"] == "lab-status" and not f["trashed"]]
        return item

    def backups(self) -> list[dict]:
        folders = [f["id"] for f in self.files.values() if f["name"] == "backups" and f["folder"]]
        return sorted((f for f in self.files.values() if f["parent"] in folders), key=lambda f: f["name"])


@pytest.fixture
def drive() -> FakeDrive:
    return FakeDrive()


def storage(drive: FakeDrive, client: httpx.AsyncClient, cache: Path | None = None) -> DriveStorage:
    return DriveStorage(client, "client-1", "secret-1", "refresh-1", "lab-status", cache)


async def test_creates_folder_and_file_and_reads_back(drive: FakeDrive, tmp_path: Path) -> None:
    async with httpx.AsyncClient(transport=httpx.MockTransport(drive.handler)) as client:
        store = TileStore(storage(drive, client, tmp_path))
        await store.load()
        assert store.writable and store.document["tiles"] == []
        assert [f["folder"] for f in drive.files.values()] == [True]
        await store.replace(TileList(revision=0, tiles=[tile("a")]))
        folder = next(f for f in drive.files.values() if f["folder"])
        saved = drive.tiles_file()
        assert folder["name"] == "lab-status" and folder["parent"] == "root" and saved["parent"] == folder["id"]
        assert json.loads(saved["content"])["revision"] == 1
        assert json.loads((tmp_path / "tiles.json").read_text())["revision"] == 1

        # A second process finds the same folder and file.
        other = TileStore(storage(drive, client))
        await other.load()
        assert other.document["revision"] == 1 and len(drive.files) == 2


async def test_reloads_a_file_changed_in_drive_and_skips_unchanged(drive: FakeDrive) -> None:
    async with httpx.AsyncClient(transport=httpx.MockTransport(drive.handler)) as client:
        store = TileStore(storage(drive, client))
        await store.replace(TileList(revision=0, tiles=[tile("a")]))
        assert await store.load() is False
        saved = drive.tiles_file()
        saved["content"] = json.dumps({"revision": 7, "tiles": [tile("z", 2, 2)]}).encode()
        saved["version"] += 1
        assert await store.load() is True
        assert store.document["revision"] == 7 and store.document["tiles"][0]["id"] == "z"


async def test_clicks_are_written_with_the_next_read(drive: FakeDrive) -> None:
    async with httpx.AsyncClient(transport=httpx.MockTransport(drive.handler)) as client:
        store = TileStore(storage(drive, client))
        await store.replace(TileList(revision=0, tiles=[tile("a"), tile("b", 1)]))
        uploads = drive.uploads
        assert [await store.click("a") for _ in range(3)] == [1, 2, 3]
        assert drive.uploads == uploads
        # Changed in Drive meanwhile: the pending clicks go on top of the new list.
        saved = drive.tiles_file()
        document = json.loads(saved["content"])
        document["tiles"][0]["clicks"] = 10
        saved["content"] = json.dumps(document).encode()
        saved["version"] += 1
        await store.load()
        assert drive.uploads == uploads + 1
        assert json.loads(drive.tiles_file()["content"])["tiles"][0]["clicks"] == 13
        await store.flush()
        assert drive.uploads == uploads + 1


async def test_serves_the_local_copy_read_only_while_drive_is_down(drive: FakeDrive, tmp_path: Path) -> None:
    async with httpx.AsyncClient(transport=httpx.MockTransport(drive.handler)) as client:
        first = TileStore(storage(drive, client, tmp_path))
        await first.replace(TileList(revision=0, tiles=[tile("a")]))
        drive.down = True
        restarted = TileStore(storage(drive, client, tmp_path))
        await restarted.load()
        assert restarted.reason == UNREACHABLE and restarted.document["tiles"][0]["id"] == "a"
        with pytest.raises(StoreUnavailable):
            await restarted.replace(TileList(revision=1, tiles=[]))
        drive.down = False
        await restarted.load()
        assert restarted.writable and restarted.document["revision"] == 1
        # Down after a good read: the list in memory stays, writes are refused.
        drive.down = True
        await restarted.load()
        assert restarted.reason == UNREACHABLE and restarted.document["revision"] == 1


async def test_refreshes_an_expired_access_token_and_reports_a_refused_grant(drive: FakeDrive) -> None:
    async with httpx.AsyncClient(transport=httpx.MockTransport(drive.handler)) as client:
        store = TileStore(storage(drive, client))
        await store.replace(TileList(revision=0, tiles=[tile("a")]))
        tokens = drive.token_requests
        drive.expire_next_token = True
        await store.replace(TileList(revision=1, tiles=[tile("a", 1)]))
        assert drive.token_requests == tokens + 1 and store.writable
        drive.refuse_token = True
        drive.expire_next_token = True
        await store.load()
        assert store.reason == AUTH_FAILED


async def test_a_trashed_file_is_created_again(drive: FakeDrive) -> None:
    async with httpx.AsyncClient(transport=httpx.MockTransport(drive.handler)) as client:
        store = TileStore(storage(drive, client))
        await store.replace(TileList(revision=0, tiles=[tile("a")]))
        drive.tiles_file()["trashed"] = True
        await store.load()
        assert store.writable and store.document["revision"] == 1
        await store.replace(TileList(revision=1, tiles=[tile("b")]))
        live = [f for f in drive.files.values() if f["name"] == "tiles.json" and not f["trashed"]]
        assert len(live) == 1 and json.loads(live[0]["content"])["revision"] == 2


def test_drive_is_used_when_its_settings_are_set(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.config import Settings

    for name, value in {"GDRIVE_CLIENT_ID": "c", "GDRIVE_CLIENT_SECRET": "s", "GDRIVE_REFRESH_TOKEN": "r"}.items():
        monkeypatch.setenv(name, value)
    assert Settings().gdrive.enabled and Settings().gdrive.folder == "lab-status"
    monkeypatch.delenv("GDRIVE_REFRESH_TOKEN")
    assert not Settings().gdrive.enabled



# ---- review fixes ----


def document(revision: int, *tiles: dict) -> bytes:
    return json.dumps({"version": 1, "revision": revision, "updatedAt": None, "tiles": list(tiles)}).encode()


async def test_a_file_that_is_not_a_tile_list_keeps_the_local_copy(drive: FakeDrive, tmp_path: Path) -> None:
    async with httpx.AsyncClient(transport=httpx.MockTransport(drive.handler)) as client:
        store = TileStore(storage(drive, client, tmp_path))
        await store.replace(TileList(revision=0, tiles=[tile("a")]))
        cache = (tmp_path / "tiles.json").read_text()
        saved = drive.tiles_file()
        saved["content"], saved["version"] = b"{not json", saved["version"] + 1
        await store.load()
        assert store.reason == UNREADABLE and store.document["tiles"][0]["id"] == "a"
        assert (tmp_path / "tiles.json").read_text() == cache
        with pytest.raises(StoreUnavailable):
            await store.replace(TileList(revision=1, tiles=[]))

        # Restarted without the list in memory: served from the unchanged local copy.
        saved["content"], saved["version"] = json.dumps({"tiles": "x"}).encode(), saved["version"] + 1
        restarted = TileStore(storage(drive, client, tmp_path))
        await restarted.load()
        assert restarted.reason == UNREADABLE and restarted.document["tiles"][0]["id"] == "a"
        assert (tmp_path / "tiles.json").read_text() == cache


async def test_an_empty_file_counts_as_no_list_and_is_overwritten(drive: FakeDrive, tmp_path: Path) -> None:
    folder = drive.add("lab-status", None, folder=True)
    empty = drive.add("tiles.json", folder, b"")
    async with httpx.AsyncClient(transport=httpx.MockTransport(drive.handler)) as client:
        store = TileStore(storage(drive, client, tmp_path))
        await store.load()
        assert store.writable and store.document["tiles"] == []
        assert not (tmp_path / "tiles.json").exists()
        await store.replace(TileList(revision=0, tiles=[tile("a")]))
        assert drive.tiles_file()["id"] == empty
        assert json.loads(drive.files[empty]["content"])["tiles"][0]["id"] == "a"


async def test_a_new_file_is_created_with_its_content_in_one_request(drive: FakeDrive) -> None:
    async with httpx.AsyncClient(transport=httpx.MockTransport(drive.handler)) as client:
        store = TileStore(storage(drive, client))
        await store.load()
        drive.requests.clear()
        await store.replace(TileList(revision=0, tiles=[tile("a")]))
        uploads = [r for r in drive.requests if r[1].startswith("/upload/")]
        assert uploads == [("POST", "/upload/drive/v3/files")]
        assert json.loads(drive.tiles_file()["content"])["revision"] == 1


async def test_each_edit_leaves_a_backup_that_clicks_do_not_push_out(drive: FakeDrive) -> None:
    async with httpx.AsyncClient(transport=httpx.MockTransport(drive.handler)) as client:
        store = TileStore(storage(drive, client))
        await store.replace(TileList(revision=0, tiles=[tile("a")]))
        assert drive.backups() == []  # nothing to keep before the first save
        await store.replace(TileList(revision=1, tiles=[tile("a"), tile("b", 1)]))
        (first,) = drive.backups()
        assert json.loads(first["content"])["revision"] == 1
        for _ in range(5):
            await store.click("a")
            await store.load()
        assert len(drive.backups()) == 1
        for revision in range(2, 30):
            await store.replace(TileList(revision=revision, tiles=[tile("a", revision % 5)]))
        copies = drive.backups()
        assert len(copies) == BACKUPS_KEPT
        assert [json.loads(c["content"])["revision"] for c in copies] == list(range(10, 30))


async def test_a_failed_backup_does_not_stop_the_save(drive: FakeDrive) -> None:
    async with httpx.AsyncClient(transport=httpx.MockTransport(drive.handler)) as client:
        store = TileStore(storage(drive, client))
        await store.replace(TileList(revision=0, tiles=[tile("a")]))
        drive.break_copies = True
        await store.replace(TileList(revision=1, tiles=[tile("b")]))
        assert store.writable and json.loads(drive.tiles_file()["content"])["revision"] == 2
        assert drive.backups() == []


@pytest.mark.parametrize("reason", ["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded", "storageQuotaExceeded"])
async def test_a_rate_limit_or_quota_is_not_a_refused_token(drive: FakeDrive, reason: str) -> None:
    async with httpx.AsyncClient(transport=httpx.MockTransport(drive.handler)) as client:
        store = TileStore(storage(drive, client))
        await store.replace(TileList(revision=0, tiles=[tile("a")]))
        drive.forbid = reason
        await store.load()
        assert store.reason == UNREACHABLE
        with pytest.raises(StorageError) as failed:
            await storage(drive, client).write("{}", backup=False)
        assert failed.value.reason == WRITE_FAILED


async def test_any_other_403_is_a_refused_token(drive: FakeDrive) -> None:
    async with httpx.AsyncClient(transport=httpx.MockTransport(drive.handler)) as client:
        store = TileStore(storage(drive, client))
        await store.replace(TileList(revision=0, tiles=[tile("a")]))
        drive.forbid = ""
        await store.load()
        assert store.reason == AUTH_FAILED
        with pytest.raises(StorageError) as refused:
            await storage(drive, client).write("{}", backup=False)
        assert refused.value.reason == AUTH_FAILED


async def test_clicks_of_a_write_whose_answer_was_lost_count_once(drive: FakeDrive) -> None:
    async with httpx.AsyncClient(transport=httpx.MockTransport(drive.handler)) as client:
        store = TileStore(storage(drive, client))
        await store.replace(TileList(revision=0, tiles=[tile("a")]))
        await store.click("a")
        await store.click("a")
        drive.lose_upload_answer = True
        await store.load()
        assert store.reason == WRITE_FAILED
        assert json.loads(drive.tiles_file()["content"])["tiles"][0]["clicks"] == 2
        await store.load()
        await store.flush()
        assert store.writable and store.document["tiles"][0]["clicks"] == 2
        assert json.loads(drive.tiles_file()["content"])["tiles"][0]["clicks"] == 2

        # A write that did not reach Drive: the clicks stay pending and are written later.
        await store.click("a")
        drive.down = True
        await store.flush()
        drive.down = False
        await store.load()
        assert json.loads(drive.tiles_file()["content"])["tiles"][0]["clicks"] == 3


@pytest.mark.parametrize("gone", ["trashed", "deleted"])
async def test_a_removed_folder_is_found_or_created_again(drive: FakeDrive, gone: str) -> None:
    async with httpx.AsyncClient(transport=httpx.MockTransport(drive.handler)) as client:
        store = TileStore(storage(drive, client))
        await store.replace(TileList(revision=0, tiles=[tile("a")]))
        folder = drive.tiles_file()["parent"]
        drive.trash(folder) if gone == "trashed" else drive.delete(folder)
        await store.replace(TileList(revision=1, tiles=[tile("b")]))
        saved = drive.tiles_file()
        assert saved["parent"] != folder and json.loads(saved["content"])["revision"] == 2


async def test_pending_clicks_are_written_when_the_source_stops(drive: FakeDrive) -> None:
    async with httpx.AsyncClient(transport=httpx.MockTransport(drive.handler)) as client:
        store = TileStore(storage(drive, client))
        await store.replace(TileList(revision=0, tiles=[tile("a")]))
        source = TilesSource(store, client)
        await store.click("a")
        uploads = drive.uploads
        source.stopped()
        await store.close(5)
        assert drive.uploads == uploads + 1
        assert json.loads(drive.tiles_file()["content"])["tiles"][0]["clicks"] == 1


class HangingStorage:
    batch_clicks = True

    def __init__(self) -> None:
        self.text = document(0, tile("a")).decode()

    async def read(self, known: object) -> Snapshot:
        return Snapshot(self.text if known is None else None, 1)

    async def write(self, text: str, backup: bool) -> object:
        await asyncio.sleep(60)
        return 2


async def test_the_shutdown_write_is_bounded_in_time() -> None:
    store = TileStore(HangingStorage())
    await store.load()
    await store.click("a")
    started = time.monotonic()
    await store.close(0.2)
    assert time.monotonic() - started < 1
    store.flush_soon()
    assert store._flushing is None


def test_the_token_script_makes_an_existing_file_private(tmp_path: Path) -> None:
    spec = importlib.util.spec_from_file_location("gdrive_token", Path(__file__).parents[1] / "scripts" / "gdrive_token.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    path = tmp_path / "token"
    path.write_text("old")
    path.chmod(0o644)
    module.write_private(path, "new")
    assert path.read_text() == "new" and stat.S_IMODE(path.stat().st_mode) == 0o600
