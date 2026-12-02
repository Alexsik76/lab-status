import asyncio
import json
import time

import httpx

from app.tiles import source as tiles_source
from app.public.document import build_public
from app.tiles import Tile, TilesSource

INVENTORY = {
    "device_list": [
        {"id": "1", "name": "core-switch", "status": "active", "primary_ip4": {"address": "192.0.2.2/24"}},
        {"id": "2", "name": "hv-one", "status": "active"},
        {"id": "3", "name": "spare-box", "status": "inventory"},
    ],
    "virtual_machine_list": [
        {"id": "10", "name": "vm-docker", "status": "active", "virtual_machine_type": {"name": "KVM"}},
        {"id": "11", "name": "ct-dns", "status": "active", "virtual_machine_type": {"name": "LXC"}},
        {"id": "12", "name": "grafana", "status": "active", "virtual_machine_type": {"name": "Docker"}},
        {"id": "13", "name": "wiki", "status": "active", "virtual_machine_type": {"name": "Docker"}},
        {"id": "14", "name": "old", "status": "inventory", "virtual_machine_type": {"name": "Docker"}},
    ],
    "service_list": [],
}

TILES = [
    {"id": "a1", "name": "Grafana", "url": "https://grafana.example.org", "icon": None, "col": 0, "row": 0,
     "clicks": 41, "pinned": True, "check": True, "widget": "netbox"},
    {"id": "b2", "name": "Recipes", "url": "https://recipes.example.org", "icon": "data:image/png;base64,AAAA",
     "col": 1, "row": 0, "clicks": 3, "pinned": False, "check": True, "widget": None},
    {"id": "c3", "name": "Moved", "url": "https://new.example.org", "icon": "grafana", "col": 0, "row": 2,
     "clicks": 0, "pinned": False, "check": True, "widget": None},
    {"id": "d4", "name": "Docs", "url": "https://docs.example.org", "icon": None, "col": 3, "row": 2,
     "clicks": 0, "pinned": False, "check": False, "widget": None},
]

CHECKS = {
    "a1": {"url": "https://grafana.example.org", "up": True, "code": 200, "ms": 26, "error": "", "since": "2026-01-02T09:00:00Z"},
    "b2": {"url": "https://recipes.example.org", "up": False, "code": 0, "ms": None, "error": "connection failed", "since": "2026-01-02T09:58:00Z"},
    # A result for the tile's earlier address.
    "c3": {"url": "https://old.example.org", "up": True, "code": 200, "ms": 10, "error": "", "since": "2026-01-01T00:00:00Z"},
    "d4": {"url": "https://docs.example.org", "up": True, "code": 200, "ms": 10, "error": "", "since": "2026-01-01T00:00:00Z"},
}


def test_tiles_are_read_only_and_reduced() -> None:
    doc = build_public(INVENTORY, TILES, CHECKS, "2026-01-02T10:00:00Z")
    # Grafana has no icon of its own: its host names the bundled logo.
    assert doc["tiles"] == [
        {"id": "a1", "name": "Grafana", "icon": "grafana", "col": 0, "row": 0, "check": True,
         "publicUrl": None, "status": {"up": True, "ms": 26, "since": "2026-01-02T09:00:00Z"}},
        {"id": "b2", "name": "Recipes", "icon": "data:image/png;base64,AAAA", "col": 1, "row": 0, "check": True,
         "publicUrl": None, "status": {"up": False, "ms": None, "since": "2026-01-02T09:58:00Z"}},
        {"id": "c3", "name": "Moved", "icon": "grafana", "col": 0, "row": 2, "check": True, "publicUrl": None, "status": None},
        {"id": "d4", "name": "Docs", "icon": None, "col": 3, "row": 2, "check": False, "publicUrl": None, "status": None},
    ]
    assert doc["updatedAt"] == "2026-01-02T10:00:00Z"


def test_a_public_service_carries_its_internet_address_and_its_state() -> None:
    service = {**TILES[0], "publicUrl": "https://grafana.example.net"}
    checks = {"a1": {**CHECKS["a1"], "public": {"url": "https://grafana.example.net", "up": False, "code": 0,
                                                  "ms": None, "error": "timed out", "since": "2026-01-02T09:30:00Z"}}}
    entry = build_public(None, [service], checks, None)["tiles"][0]
    assert entry["publicUrl"] == "https://grafana.example.net"
    assert entry["status"] == {"up": False, "ms": None, "since": "2026-01-02T09:30:00Z"}
    text = json.dumps(entry)
    assert "grafana.example.org" not in text and "timed out" not in text
    # No result for the internet address yet (or for an earlier one): unknown, not the inner address's.
    assert build_public(None, [service], CHECKS, None)["tiles"][0]["status"] is None
    moved = {"a1": {**checks["a1"], "public": {**checks["a1"]["public"], "url": "https://old.example.net"}}}
    assert build_public(None, [service], moved, None)["tiles"][0]["status"] is None


def test_icon_urls_are_left_out() -> None:
    tile = {**TILES[0], "icon": "http://192.0.2.9/favicon.png"}
    assert build_public(None, [tile], {}, None)["tiles"][0]["icon"] is None


def test_icon_from_host_without_own_icon() -> None:
    cam = {**TILES[0], "name": "yard", "icon": None, "url": "https://dahua.example.org/"}
    plain = {**TILES[0], "name": "yard", "icon": None, "url": "https://yard.example.org/"}
    tiles = build_public(None, [cam, plain], {}, None)["tiles"]
    assert [t["icon"] for t in tiles] == ["dahua", None]
    assert "example" not in json.dumps(tiles)


def test_own_icon_wins_over_host() -> None:
    tile = {**TILES[0], "icon": "grafana", "url": "https://dahua.example.org/"}
    assert build_public(None, [tile], {}, None)["tiles"][0]["icon"] == "grafana"


def test_only_public_tiles() -> None:
    hidden = {**TILES[0], "id": "h9", "name": "Hidden", "url": "https://hidden.example.org", "col": 5, "public": False}
    shown = {**TILES[1], "public": True}
    doc = build_public(None, [hidden, shown, TILES[2]], CHECKS, None)
    assert [t["id"] for t in doc["tiles"]] == ["b2", "c3"]
    assert "hidden" not in json.dumps(doc).lower()


LAB = {
    "device_list": [
        {"id": "1", "name": "core-switch", "status": "active", "role": {"slug": "switch"}},
        {"id": "2", "name": "hv-one", "status": "active", "role": {"slug": "server"}},
        {"id": "3", "name": "hv-two", "status": "active", "role": {"slug": "server"}},
        {"id": "4", "name": "spare-box", "status": "inventory", "role": {"slug": "server"}},
        {"id": "5", "name": "camera", "status": "active", "role": {"slug": "camera"}},
    ],
    "virtual_machine_list": [
        {"id": "10", "name": "vm-docker", "status": "active", "virtual_machine_type": {"name": "KVM"}, "device": {"id": "2"}},
        {"id": "11", "name": "ct-dns", "status": "active", "virtual_machine_type": {"name": "LXC"}, "device": {"id": "2"}},
        {"id": "12", "name": "ct-off", "status": "offline", "virtual_machine_type": {"name": "LXC"}, "device": {"id": "2"}},
        {"id": "13", "name": "vm-two", "status": "active", "virtual_machine_type": {"name": "KVM"}, "device": {"id": "3"}},
        {"id": "14", "name": "vm-spare", "status": "active", "virtual_machine_type": {"name": "KVM"}, "device": {"id": "4"}},
        {"id": "15", "name": "vm-nowhere", "status": "active", "virtual_machine_type": {"name": "KVM"}},
        {"id": "20", "name": "grafana", "status": "active", "virtual_machine_type": {"name": "Docker"}, "custom_fields": {"host": 10}},
        {"id": "21", "name": "wiki", "status": "active", "virtual_machine_type": {"name": "Docker"}, "custom_fields": {"host": "10"}},
        {"id": "22", "name": "agent", "status": "active", "virtual_machine_type": {"name": "Docker"}, "device": {"id": "3"}},
        {"id": "23", "name": "stray", "status": "active", "virtual_machine_type": {"name": "Docker"}, "custom_fields": {"host": "99"}},
        {"id": "24", "name": "old", "status": "inventory", "virtual_machine_type": {"name": "Docker"}, "custom_fields": {"host": "10"}},
        {"id": "25", "name": "spare-app", "status": "active", "virtual_machine_type": {"name": "Docker"}, "custom_fields": {"host": "14"}},
    ],
    "service_list": [],
}


def test_counts_follow_the_lab_view() -> None:
    # Servers only; guests on a server; containers placed in such a guest or on a server; reserve left out.
    assert build_public(LAB, [], {}, None)["counts"] == {"machines": 2, "guests": 4, "stoppedGuests": 1, "containers": 3}
    assert build_public(None, [], {}, None)["counts"] == {"machines": None, "guests": None, "stoppedGuests": None, "containers": None}


def test_stopped_guests_come_from_proxmox_first() -> None:
    resources = [
        {"type": "node", "node": "hv-one", "status": "online"},
        {"type": "qemu", "name": "vm-docker", "status": "stopped"},
        {"type": "lxc", "name": "ct-off", "status": "running"},
    ]
    # vm-docker is stopped by Proxmox; ct-off runs although NetBox says offline.
    assert build_public(LAB, [], {}, None, resources)["counts"]["stoppedGuests"] == 1
    # The guests of an offline node are stopped (Proxmox lists them without names).
    resources.append({"type": "node", "node": "hv-two", "status": "offline"})
    assert build_public(LAB, [], {}, None, resources)["counts"]["stoppedGuests"] == 2


def test_only_allowed_keys() -> None:
    doc = build_public(INVENTORY, TILES, CHECKS, None)
    assert set(doc) == {"tiles", "counts", "updatedAt"}
    for tile in doc["tiles"]:
        assert set(tile) == {"id", "name", "icon", "col", "row", "check", "publicUrl", "status"}
        assert tile["status"] is None or set(tile["status"]) == {"up", "ms", "since"}


def test_no_private_data_leaks() -> None:
    text = json.dumps(build_public(INVENTORY, TILES, CHECKS, None))
    assert "example.org" not in text and "http" not in text
    for private in ("192.0.2.", "core-switch", "hv-one", "vm-docker", "clicks", "pinned", "widget",
                    "connection failed", "old.example.org", "storage", "revision"):
        assert private not in text


class _Store:
    def __init__(self) -> None:
        self.document = {"tiles": [TILES[0]]}
        self.on_change: list = []
        self.loads = 0
        self.writable = True

    async def load(self) -> bool:
        self.loads += 1
        return True

    def storage(self) -> dict:
        return {"writable": True, "reason": None}


async def test_latest_checks_once_per_period(monkeypatch) -> None:
    calls: list[str] = []

    async def fake_check(client: httpx.AsyncClient, url: str) -> dict:
        calls.append(url)
        await asyncio.sleep(0.01)
        return {"up": True, "code": 200, "ms": 5, "error": ""}

    monkeypatch.setattr(tiles_source, "check_url", fake_check)
    store = _Store()
    source = TilesSource(store, httpx.AsyncClient(), period_s=60)  # type: ignore[arg-type]
    results = await asyncio.gather(*(source.latest() for _ in range(5)))
    assert calls == ["https://grafana.example.org"]
    tiles, checks = results[-1]
    assert tiles == [TILES[0]] and checks["a1"]["up"] is True
    await source.latest()
    assert len(calls) == 1 and store.loads == 1
    source._round_at = time.monotonic() - 61
    await source.latest()
    assert len(calls) == 2


def test_tiles_saved_before_the_flag_are_public() -> None:
    old = {k: v for k, v in TILES[0].items() if k != "public"}
    assert Tile(**old).public is True
    assert Tile(**{**old, "public": False}).public is False


def test_panels_copy_only_allowed_fields() -> None:
    from app.public.panels import build_panels

    resources = [
        {"type": "node", "node": "hv-one", "status": "online", "cpu": 0.1, "maxcpu": 8, "mem": 4, "maxmem": 16},
        {"type": "node", "node": "hv-two", "status": "online", "cpu": 0.3, "maxcpu": 8, "mem": 4, "maxmem": 16},
        {"type": "qemu", "name": "secret-vm", "node": "hv-one", "status": "running"},
        {"type": "lxc", "name": "tmpl", "node": "hv-one", "status": "stopped", "template": 1},
        {"type": "storage", "storage": "nas-share", "node": "hv-one", "shared": 1, "status": "available", "disk": 5, "maxdisk": 10},
        {"type": "storage", "storage": "nas-share", "node": "hv-two", "shared": 1, "status": "available", "disk": 5, "maxdisk": 10},
        {"type": "storage", "storage": "local", "node": "hv-two", "shared": 0, "status": "available", "disk": 1, "maxdisk": 10},
    ]
    rrd = {
        "hv-one": [{"cpu": 0.1, "memused": 2, "memtotal": 4}, {"cpu": 0.2, "memused": 2, "memtotal": 4}],
        "hv-two": [{"cpu": 0.3, "memused": 1, "memtotal": 4}, {"cpu": 0.4, "memused": 3, "memtotal": 4}],
    }
    panels = build_panels(
        {"running": True, "rxBps": 10, "txBps": 2, "upSince": None, "history": [[60, 1, 2]], "iface": "ether-wan"},
        resources,
        rrd,
        {"pools": [{"name": "tank", "status": "ONLINE", "healthy": True, "size": 10, "allocated": 5, "disks": 2, "scrubAt": None, "path": "/mnt/x"}]},
        {"pv": 300, "grid": 0, "load": 500, "battery": 200, "soc": 60, "batteryTemp": 16.0, "gridUp": False,
         "gridChangedAt": "2026-01-10T10:00:00+00:00", "runtimeS": 3600, "entity": "sensor.x"},
    )
    assert panels["proxmox"] == {
        "nodes": 2, "nodesOnline": 2, "guests": 1, "guestsRunning": 1, "cpu": 0.2, "cores": 16,
        "mem": 8, "maxmem": 32, "disk": 6, "maxdisk": 20, "cpuHistory": [0.2, 0.3], "memHistory": [0.375, 0.625],
    }
    assert "iface" not in panels["wan"] and panels["wan"]["history"] == [[60, 1, 2]]
    assert "path" not in panels["truenas"]["pools"][0]
    assert "entity" not in panels["power"]
    text = json.dumps(panels)
    for secret in ("secret-vm", "hv-one", "nas-share", "ether-wan", "sensor.x", "/mnt/x"):
        assert secret not in text
    assert build_panels(None, None, None, None, None) == {"wan": None, "proxmox": None, "truenas": None, "power": None}


async def test_public_endpoint_answers_the_document() -> None:
    """The internal port's GET /api/public: the same document the relay sends, never cached."""
    from types import SimpleNamespace

    from app import main as main_module
    from app.stream.hub import StreamHub

    async def ensure_fresh() -> None:
        return None

    async def latest() -> tuple[list, dict]:
        return [], {}

    state = main_module.app.state
    state.inventory = SimpleNamespace(ensure_fresh=ensure_fresh, parts=SimpleNamespace(inventory=None))
    state.tiles_source = SimpleNamespace(latest=latest, updated_at=None)
    # One source, so the panel filter runs over a source (an empty hub never evaluated it).
    state.hub = StreamHub([SimpleNamespace(name="wan", attach=lambda *_: None)])
    transport = httpx.ASGITransport(app=main_module.app)
    async with httpx.AsyncClient(transport=transport, base_url="http://api") as api:
        response = await api.get("/api/public")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-cache"
    assert response.json()["tiles"] == []
    assert response.json()["panels"] == {"wan": None, "proxmox": None, "truenas": None, "power": None}
