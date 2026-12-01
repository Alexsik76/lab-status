import json
from pathlib import Path
from urllib.parse import parse_qs

import httpx
import pytest

from app.tiles import DriveStorage, StoreUnavailable, TileList, TileStore
from app.tiles.storage import AUTH_FAILED, UNREACHABLE


def tile(tile_id: str, col: int = 0, row: int = 0, **extra) -> dict:
    return {"id": tile_id, "name": tile_id.title(), "url": f"http://{tile_id}.example.test/", "col": col, "row": row, **extra}


class FakeDrive:
    """Just enough of the Drive v3 API and the OAuth token endpoint for DriveStorage."""

    def __init__(self) -> None:
        self.files: dict[str, dict] = {}
        self.uploads = 0
        self.token_requests = 0
        self.down = False
        self.refuse_token = False
        self.expire_next_token = False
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
        path = url.path
        if path == "/drive/v3/files" and request.method == "GET":
            return httpx.Response(200, json={"files": self._search(url.params["q"])})
        if path == "/drive/v3/files" and request.method == "POST":
            body = json.loads(request.content)
            file_id = self.add(body["name"], (body.get("parents") or ["root"])[0],
                               folder=body["mimeType"].endswith("folder"))
            return httpx.Response(200, json={"id": file_id})
        if path.startswith("/drive/v3/files/"):
            item = self.files.get(path.rsplit("/", 1)[1])
            if item is None:
                return httpx.Response(404)
            if url.params.get("alt") == "media":
                return httpx.Response(200, content=item["content"] or b"")
            return httpx.Response(200, json={"id": item["id"], "version": str(item["version"]), "trashed": item["trashed"]})
        if path.startswith("/upload/drive/v3/files/") and request.method == "PATCH":
            item = self.files[path.rsplit("/", 1)[1]]
            item["content"] = request.content
            item["version"] += 1
            self.uploads += 1
            return httpx.Response(200, json={"id": item["id"], "version": str(item["version"])})
        return httpx.Response(400)

    def _search(self, query: str) -> list[dict]:
        name = query.split("name = '", 1)[1].split("'", 1)[0]
        folder = "mimeType = 'application/vnd.google-apps.folder'" in query
        parent = "root" if "'root' in parents" in query else query.split("and '", 1)[1].split("'", 1)[0]
        return [
            {"id": f["id"], "version": str(f["version"])}
            for f in self.files.values()
            if f["name"] == name and f["folder"] == folder and f["parent"] == parent and not f["trashed"]
        ]

    def tiles_file(self) -> dict:
        (item,) = [f for f in self.files.values() if f["name"] == "tiles.json"]
        return item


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


async def test_copies_the_share_list_once_while_drive_has_none(drive: FakeDrive, tmp_path: Path) -> None:
    from app.tiles import FileStorage

    share = tmp_path / "share"
    share.mkdir()
    (share / "tiles.json").write_text(json.dumps({"revision": 4, "tiles": [tile("a", clicks=9)]}))
    async with httpx.AsyncClient(transport=httpx.MockTransport(drive.handler)) as client:
        store = TileStore(storage(drive, client))
        await store.load()
        assert await store.adopt(FileStorage(share, require_network_fs=False)) is True
        assert json.loads(drive.tiles_file()["content"])["tiles"][0]["clicks"] == 9
        assert store.document["revision"] == 4
        (share / "tiles.json").write_text(json.dumps({"revision": 5, "tiles": []}))
        assert await store.adopt(FileStorage(share, require_network_fs=False)) is False
        assert store.document["revision"] == 4
