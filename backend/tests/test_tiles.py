import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.tiles import models as tiles_models
from app.tiles import source as tiles_source
from app.tiles import storage as tiles_storage
from app.tiles import FileStorage, RevisionConflict, StoreUnavailable, Tile, TileList, TilesSource, TileStore, UnknownTile
from app.tiles.storage import NOT_CONFIGURED, NOT_NETWORK, filesystem_type, is_network_fs


class Clock:
    def __init__(self) -> None:
        self.now = datetime(2026, 11, 29, 12, 0, 0, tzinfo=UTC)

    def __call__(self) -> datetime:
        self.now += timedelta(seconds=1)
        return self.now


def tile(tile_id: str, col: int = 0, row: int = 0, **extra) -> dict:
    return {"id": tile_id, "name": tile_id.title(), "url": f"http://{tile_id}.example.test/", "col": col, "row": row, **extra}


async def store_in(directory: Path, fs: str = "nfs4", require: bool = True) -> TileStore:
    clock = Clock()
    store = TileStore(FileStorage(directory, require, clock, fs_type=lambda _p: fs), clock=clock)
    await store.load()
    return store


@pytest.fixture(autouse=True)
def fast(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(tiles_source, "RETRY_DELAY_S", 0)


# ---- validation ----


def test_rejects_two_tiles_in_one_cell_and_duplicate_ids() -> None:
    with pytest.raises(ValidationError, match="cell 1,0"):
        TileList(revision=0, tiles=[tile("a", 1), tile("b", 1)])
    with pytest.raises(ValidationError, match="duplicate tile id"):
        TileList(revision=0, tiles=[tile("a", 0), tile("a", 1)])


@pytest.mark.parametrize(
    "field, value",
    [
        ("url", "ftp://files.example.test"),
        ("url", "javascript:alert(1)"),
        ("icon", "data:text/html;base64,PGI+"),
        ("icon", "Not A Slug"),
        ("col", -1),
        ("widget", "weather"),
        ("name", "  "),
    ],
)
def test_rejects_invalid_fields(field: str, value: object) -> None:
    with pytest.raises(ValidationError):
        TileList(revision=0, tiles=[tile("a", **{field: value})])


def test_accepts_icon_slug_url_and_small_data_url() -> None:
    body = TileList(
        revision=0,
        tiles=[
            tile("a", 0, icon="home-assistant"),
            tile("b", 1, icon="https://img.example.test/logo.png"),
            tile("c", 2, icon="data:image/png;base64,iVBORw0KGgo="),
            tile("d", 3, icon=""),
        ],
    )
    assert [t.icon for t in body.tiles] == [
        "home-assistant", "https://img.example.test/logo.png", "data:image/png;base64,iVBORw0KGgo=", None,
    ]


def test_rejects_an_oversized_uploaded_icon() -> None:
    big = "data:image/png;base64," + "A" * tiles_models.MAX_ICON_DATA_BYTES
    with pytest.raises(ValidationError, match="too large"):
        TileList(revision=0, tiles=[tile("a", icon=big)])


# ---- storage ----


async def test_saves_atomically_bumps_revision_and_keeps_backups(tmp_path: Path) -> None:
    store = await store_in(tmp_path)
    assert store.writable and store.document["tiles"] == []
    first = await store.replace(TileList(revision=0, tiles=[tile("a")]))
    assert first["revision"] == 1
    second = await store.replace(TileList(revision=1, tiles=[tile("a", 2, 1), tile("b", 0, 0)]))
    assert second["revision"] == 2
    saved = json.loads((tmp_path / "tiles.json").read_text())
    assert saved["revision"] == 2 and [t["id"] for t in saved["tiles"]] == ["a", "b"]
    backups = sorted((tmp_path / "backups").glob("tiles-*.json"))
    assert len(backups) == 1 and json.loads(backups[0].read_text())["revision"] == 1
    assert not list(tmp_path.glob(".tiles-*.tmp"))


async def test_keeps_only_the_latest_backups(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(tiles_storage, "BACKUPS_KEPT", 3)
    store = await store_in(tmp_path)
    for revision in range(6):
        await store.replace(TileList(revision=revision, tiles=[tile("a", revision)]))
    backups = sorted((tmp_path / "backups").glob("tiles-*.json"))
    assert [json.loads(b.read_text())["revision"] for b in backups] == [3, 4, 5]


async def test_stale_revision_is_a_conflict(tmp_path: Path) -> None:
    store = await store_in(tmp_path)
    await store.replace(TileList(revision=0, tiles=[tile("a")]))
    with pytest.raises(RevisionConflict):
        await store.replace(TileList(revision=0, tiles=[]))


async def test_clicks_are_counted_without_a_new_revision_and_survive_edits(tmp_path: Path) -> None:
    store = await store_in(tmp_path)
    changes: list[int] = []
    store.on_change.append(lambda doc: changes.append(doc["revision"]))
    await store.replace(TileList(revision=0, tiles=[tile("a")]))
    assert await store.click("a") == 1
    assert await store.click("a") == 2
    assert store.document["revision"] == 1 and changes == [1]
    # An edit carries the page's stale counter: the store's wins; a new tile keeps its own.
    await store.replace(TileList(revision=1, tiles=[tile("a", clicks=0), tile("b", 1, clicks=7)]))
    assert {t["id"]: t["clicks"] for t in store.document["tiles"]} == {"a": 2, "b": 7}
    with pytest.raises(UnknownTile):
        await store.click("zzz")


async def test_refuses_writes_off_a_network_share(tmp_path: Path) -> None:
    store = await store_in(tmp_path, fs="ext4")
    assert store.reason == NOT_NETWORK
    with pytest.raises(StoreUnavailable) as caught:
        await store.replace(TileList(revision=0, tiles=[tile("a")]))
    assert caught.value.reason == NOT_NETWORK
    assert not (tmp_path / "tiles.json").exists()
    # Development: the check can be turned off.
    assert (await store_in(tmp_path, fs="ext4", require=False)).writable


async def test_not_configured_without_a_directory(tmp_path: Path) -> None:
    assert TileStore(None).reason == NOT_CONFIGURED
    assert (await store_in(tmp_path / "missing")).reason == NOT_CONFIGURED


async def test_reloads_a_file_replaced_from_outside(tmp_path: Path) -> None:
    store = await store_in(tmp_path)
    await store.replace(TileList(revision=0, tiles=[tile("a")]))
    seen: list[list[str]] = []
    store.on_change.append(lambda doc: seen.append([t["id"] for t in doc["tiles"]]))
    path = tmp_path / "tiles.json"
    document = json.loads(path.read_text())
    document.update(revision=5, tiles=[tile("z", 3, 3)])
    path.write_text(json.dumps(document))
    import os

    os.utime(path, (1, 1))
    assert await store.load() is True
    assert seen == [["z"]] and store.document["revision"] == 5


def test_filesystem_type_of_the_longest_mount_prefix() -> None:
    mountinfo = "\n".join(
        [
            "22 1 0:21 / / rw - overlay overlay rw",
            "30 22 0:40 / /data rw - ext4 /dev/sda1 rw",
            "31 30 0:41 / /data/tiles rw - nfs4 nas.example.test:/share rw",
            "32 22 0:42 / /data/tiles-old rw - cifs //nas/old rw",
        ]
    )
    assert filesystem_type(Path("/data/tiles"), mountinfo) == "nfs4"
    assert filesystem_type(Path("/data/tiles/sub"), mountinfo) == "nfs4"
    assert filesystem_type(Path("/data/other"), mountinfo) == "ext4"
    assert filesystem_type(Path("/srv"), mountinfo) == "overlay"
    assert is_network_fs("nfs4") and is_network_fs("fuse.sshfs") and not is_network_fs("ext4")


# ---- live checks ----


def transport(answers: dict[str, object]) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        answer = answers[str(request.url)]
        if isinstance(answer, Exception):
            raise answer
        return httpx.Response(answer)

    return httpx.MockTransport(handler)


async def test_checks_tiles_and_tracks_since_when_the_state_holds(tmp_path: Path) -> None:
    store = await store_in(tmp_path)
    await store.replace(
        TileList(revision=0, tiles=[tile("a", 0), tile("b", 1), tile("c", 2, check=False)])
    )
    answers: dict[str, object] = {"http://a.example.test/": 200, "http://b.example.test/": 502}
    async with httpx.AsyncClient(transport=transport(answers)) as client:
        source = TilesSource(store, client, clock=Clock())
        events: list[dict] = []
        source.attach(events.append)
        await source.check_round()
        checks = source.checks
        assert set(checks) == {"a", "b"}
        assert checks["a"]["up"] is True and checks["a"]["code"] == 200 and checks["a"]["ms"] >= 0
        assert checks["b"]["up"] is False and checks["b"]["code"] == 502
        first_since = checks["a"]["since"]
        answers["http://b.example.test/"] = httpx.ConnectError("refused")
        await source.check_round()
        assert source.checks["a"]["since"] == first_since
        assert source.checks["b"]["error"] == "connection failed" and source.checks["b"]["ms"] is None
        answers["http://b.example.test/"] = 204
        await source.check_round()
        assert source.checks["b"]["up"] is True and source.checks["b"]["since"] != first_since
    assert [e["type"] for e in events if e["type"] == "checks"] == ["checks", "checks", "checks"]


async def test_a_list_change_publishes_it_and_checks_only_new_addresses(tmp_path: Path) -> None:
    store = await store_in(tmp_path)
    await store.replace(TileList(revision=0, tiles=[tile("a", 0)]))
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(str(request.url))
        return httpx.Response(200)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        source = TilesSource(store, client, clock=Clock())
        events: list[dict] = []
        source.attach(events.append)
        await source.check_round()
        await store.replace(TileList(revision=1, tiles=[tile("a", 0), tile("b", 1)]))
        data = [e for e in events if e["type"] == "data"]
        assert data[-1]["data"]["revision"] == 2 and data[-1]["data"]["storage"]["writable"] is True
        await source.check_round(full=False)
    assert calls == ["http://a.example.test/", "http://b.example.test/"]


async def test_an_internet_address_is_checked_too_and_kept_under_public(tmp_path: Path) -> None:
    store = await store_in(tmp_path)
    await store.replace(
        TileList(revision=0, tiles=[
            tile("a", 0, publicUrl="https://a.example.org/"),
            tile("b", 1),
            tile("c", 2, check=False, publicUrl="https://c.example.org/"),
        ])
    )
    answers: dict[str, object] = {
        "http://a.example.test/": 200, "https://a.example.org/": 502, "http://b.example.test/": 200,
    }
    async with httpx.AsyncClient(transport=transport(answers)) as client:
        source = TilesSource(store, client, clock=Clock())
        await source.check_round()
        checks = source.checks
        assert set(checks) == {"a", "b"}
        assert checks["a"]["url"] == "http://a.example.test/" and checks["a"]["up"] is True
        assert checks["a"]["public"]["url"] == "https://a.example.org/" and checks["a"]["public"]["up"] is False
        assert "public" not in checks["b"]
        since = checks["a"]["public"]["since"]
        await source.check_round()
        assert source.checks["a"]["public"]["since"] == since
        answers["https://a.example.org/"] = 200
        await source.check_round(full=False)  # same address: not checked again
        assert source.checks["a"]["public"]["up"] is False
        await source.check_round()
        assert source.checks["a"]["public"]["up"] is True and source.checks["a"]["public"]["since"] != since
        await store.replace(TileList(revision=1, tiles=[tile("a", 0), tile("b", 1)]))
        await source.check_round(full=False)
        assert "public" not in source.checks["a"]


@pytest.mark.parametrize(
    "value",
    ["http://app.example.org", "https://nas", "https://localhost/", "https://nas.lan/", "https://box.home.arpa",
     "https://192.168.1.10/", "https://10.0.0.1", "https://[fd00::1]/", "https://127.0.0.1", "https://user:pw@app.example.org",
     "ftp://app.example.org"],
)
def test_internet_address_refuses_local_ones(value: str) -> None:
    with pytest.raises(ValueError):
        Tile(**tile("a"), publicUrl=value)


def test_internet_address_is_optional_and_kept() -> None:
    assert Tile(**tile("a")).publicUrl is None
    assert Tile(**tile("a"), publicUrl="  ").publicUrl is None
    assert Tile(**tile("a"), publicUrl=" https://app.example.org/x ").publicUrl == "https://app.example.org/x"
    assert Tile(**tile("a"), publicUrl="https://8.8.8.8/").publicUrl == "https://8.8.8.8/"


async def test_initial_events_bring_a_subscriber_up_to_date(tmp_path: Path) -> None:
    store = await store_in(tmp_path)
    async with httpx.AsyncClient(transport=transport({})) as client:
        source = TilesSource(store, client)
        kinds = [e["type"] for e in source.initial_events()]
    assert kinds == ["status", "data", "checks"]


# ---- HTTP API ----


def test_http_api_round_trip(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TILES_DIR", str(tmp_path))
    monkeypatch.setenv("TILES_REQUIRE_NETWORK_FS", "0")
    from app.main import app

    with TestClient(app) as client:
        assert client.get("/api/tiles").json()["revision"] == 0
        saved = client.put("/api/tiles", json={"revision": 0, "tiles": [tile("a")]})
        assert saved.status_code == 200 and saved.json()["revision"] == 1
        conflict = client.put("/api/tiles", json={"revision": 0, "tiles": []})
        assert conflict.status_code == 409 and conflict.json()["current"]["revision"] == 1
        assert client.put("/api/tiles", json={"revision": 1, "tiles": [tile("a", url="ftp://x")]}).status_code == 422
        assert client.post("/api/tiles/a/click").status_code == 204
        assert client.post("/api/tiles/nope/click").status_code == 404
        assert client.get("/api/tiles").json()["tiles"][0]["clicks"] == 1
        assert isinstance(client.get("/api/tiles").json()["checks"], dict)


def test_http_api_refuses_writes_without_storage(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("TILES_DIR", raising=False)
    from app.main import app

    with TestClient(app) as client:
        body = client.get("/api/tiles").json()
        assert body["storage"] == {"writable": False, "reason": NOT_CONFIGURED}
        refused = client.put("/api/tiles", json={"revision": 0, "tiles": []})
        assert refused.status_code == 503 and refused.json()["detail"] == NOT_CONFIGURED
