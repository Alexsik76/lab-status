import asyncio
import json
from pathlib import Path

import httpx

from app.config import Proxmox
from app.stream.hub import StreamHub
from app.sources.proxmox import (
    ProxmoxClient,
    ProxmoxMetricsSource,
    ProxmoxPoolsSource,
    ProxmoxResourcesSource,
    leaf_disks,
    proxmox_sources,
    scrub_finished_at,
    storage_pools,
)

FIXTURES = Path(__file__).resolve().parents[2] / "src" / "__fixtures__"
RESOURCES = json.loads((FIXTURES / "proxmoxResources.json").read_text())["data"]
RRD = json.loads((FIXTURES / "proxmoxRrd.json").read_text())["data"]
NODES = [r["node"] for r in RESOURCES if r["type"] == "node"]
SETTINGS = Proxmox(url="https://pve.example:8006", token="claude@pve!dash=secret")


class Upstream:
    def __init__(self) -> None:
        self.requests: list[httpx.Request] = []
        self.failing_nodes: set[str] = set()
        self.resources_status = 200

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = request.url.path
        if path == "/api2/json/cluster/resources":
            if self.resources_status != 200:
                return httpx.Response(self.resources_status)
            return httpx.Response(200, json={"data": RESOURCES})
        node = path.split("/")[4]
        if node in self.failing_nodes:
            return httpx.Response(595)
        return httpx.Response(200, json={"data": RRD})

    def client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=httpx.MockTransport(self.handler))


def test_sources_are_absent_when_proxmox_is_not_configured() -> None:
    assert proxmox_sources(Proxmox(), httpx.AsyncClient()) == []
    assert proxmox_sources(Proxmox(url="https://pve.example:8006"), httpx.AsyncClient()) == []
    assert [s.name for s in proxmox_sources(SETTINGS, httpx.AsyncClient())] == ["proxmox", "metrics"]
    with_pools = Proxmox(url="https://pve.example:8006", token="claude@pve!dash=secret", pools=("tank",))
    assert [s.name for s in proxmox_sources(with_pools, httpx.AsyncClient())] == ["proxmox", "metrics", "truenas"]
    # A configured TrueNAS keeps the pools' event.
    assert [s.name for s in proxmox_sources(with_pools, httpx.AsyncClient(), pools=False)] == ["proxmox", "metrics"]


def test_storage_pools_from_the_cluster_resources() -> None:
    resources = [
        {"type": "node", "node": "node-alpha"},
        {"type": "storage", "storage": "tank", "node": "node-alpha", "status": "available", "disk": 40, "maxdisk": 100},
        {"type": "storage", "storage": "shared", "node": "node-alpha", "status": "available", "disk": 1, "maxdisk": 10, "shared": 1},
        {"type": "storage", "storage": "shared", "node": "node-beta", "status": "available", "disk": 2, "maxdisk": 20, "shared": 1},
        {"type": "storage", "storage": "cold", "node": "node-beta", "status": "unknown", "disk": 0, "maxdisk": 0},
        {"type": "qemu", "storage": "tank", "maxdisk": 999},
    ]
    pools = storage_pools(resources, ("shared", "tank", "cold", "gone"))
    assert pools == [
        {"name": "shared", "status": "available", "healthy": True, "size": 20, "allocated": 2, "disks": None, "scrubAt": None},
        {"name": "tank", "status": "available", "healthy": True, "size": 100, "allocated": 40, "disks": None, "scrubAt": None},
        {"name": "cold", "status": "unknown", "healthy": False, "size": 0, "allocated": 0, "disks": None, "scrubAt": None},
        {"name": "gone", "status": None, "healthy": False, "size": None, "allocated": None, "disks": None, "scrubAt": None},
    ]


async def test_pools_source_falls_back_to_the_storage_and_reports_the_resources_failure() -> None:
    upstream = Upstream()
    api = ProxmoxClient(SETTINGS, upstream.client())
    resources = ProxmoxResourcesSource(api)
    pools = ProxmoxPoolsSource(api, resources, ("local-lvm",))
    events: list[dict] = []
    pools.attach(events.append)
    # Nobody listens: the pools source brings the resources up to date itself, once per period.
    await pools.cycle()
    await pools.cycle()
    assert sum(r.url.path == "/api2/json/cluster/resources" for r in upstream.requests) == 1
    data = next(e for e in events if e["type"] == "data")["data"]
    # No node has a ZFS pool of that name (the fixture's nodes answer an empty list): the storage.
    assert [(p["name"], p["healthy"], p["size"] > 0, p["disks"]) for p in data["pools"]] == [("local-lvm", True, True, None)]

    upstream.resources_status = 502
    failing = ProxmoxResourcesSource(api)
    broken = ProxmoxPoolsSource(api, failing, ("local-lvm",))
    await broken.cycle()
    assert broken.state == "error" and broken.error == "Proxmox responded with HTTP 502 Bad Gateway."


ZFS_DETAIL = {
    "name": "tank",
    "state": "ONLINE",
    "scan": "scrub repaired 0B in 01:02:03 with 0 errors on Sun Nov  9 01:47:46 2025",
    "children": [
        {
            "name": "tank",
            "state": "ONLINE",
            "children": [
                {"name": "mirror-0", "state": "ONLINE", "children": [
                    {"name": "disk-a", "state": "ONLINE", "leaf": 1},
                    {"name": "disk-b", "state": "ONLINE", "leaf": 1},
                ]},
                {"name": "disk-c", "state": "ONLINE", "leaf": 1},
            ],
        }
    ],
}


async def test_pools_source_reads_the_whole_zfs_pool_of_an_online_node() -> None:
    resources_data = [
        {"type": "node", "node": "node-alpha", "status": "online"},
        {"type": "node", "node": "node-beta", "status": "online"},
        {"type": "node", "node": "node-off", "status": "offline"},
        # The directory storage on a dataset: its own use plus the pool's free space (not the pool).
        {"type": "storage", "storage": "tank", "node": "node-beta", "status": "available", "disk": 30, "maxdisk": 440},
    ]
    requested: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        requested.append(path)
        if path == "/api2/json/cluster/resources":
            return httpx.Response(200, json={"data": resources_data})
        if path == "/api2/json/nodes/node-alpha/disks/zfs":
            return httpx.Response(403)
        if path == "/api2/json/nodes/node-beta/disks/zfs":
            return httpx.Response(200, json={"data": [
                {"name": "rpool", "size": 100, "alloc": 10, "free": 90, "health": "ONLINE"},
                {"name": "tank", "size": 2000, "alloc": 1528, "free": 472, "health": "ONLINE"},
            ]})
        if path == "/api2/json/nodes/node-beta/disks/zfs/tank":
            return httpx.Response(200, json={"data": ZFS_DETAIL})
        return httpx.Response(404)

    api = ProxmoxClient(SETTINGS, httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    pools = ProxmoxPoolsSource(api, ProxmoxResourcesSource(api), ("tank",))
    events: list[dict] = []
    pools.attach(events.append)
    await pools.cycle()
    data = next(e for e in events if e["type"] == "data")["data"]
    assert data == {"pools": [{
        "name": "tank", "status": "ONLINE", "healthy": True, "size": 2000, "allocated": 1528,
        "disks": 3, "scrubAt": "2025-11-09T01:47:46Z",
    }]}
    # The offline node is not asked; a node that refuses (no Sys.Audit) does not fail the cycle.
    assert "/api2/json/nodes/node-off/disks/zfs" not in requested
    assert pools.state == "live"


def test_scrub_date_and_leaf_disks() -> None:
    assert scrub_finished_at("scrub repaired 0B in 00:10:00 with 0 errors on Mon Dec  1 03:04:05 2025") == "2025-12-01T03:04:05Z"
    assert scrub_finished_at("scrub in progress since Mon Dec  1 03:04:05 2025") is None
    assert scrub_finished_at(None) is None
    assert sum(leaf_disks(c) for c in ZFS_DETAIL["children"]) == 3
    # Without `leaf` marks: a device without children is a leaf.
    assert leaf_disks({"name": "p", "children": [{"name": "d1"}, {"name": "d2", "children": []}]}) == 2


async def test_resources_are_the_data_array_unchanged_with_the_token_header() -> None:
    upstream = Upstream()
    source = ProxmoxResourcesSource(ProxmoxClient(SETTINGS, upstream.client()))
    events: list[dict] = []
    source.attach(events.append)
    await source.cycle()
    assert events[0] == {"type": "data", "data": RESOURCES}
    request = upstream.requests[0]
    assert str(request.url) == "https://pve.example:8006/api2/json/cluster/resources"
    assert request.headers["Authorization"] == "PVEAPIToken=claude@pve!dash=secret"
    assert source.nodes == NODES


async def test_resources_failure_reports_a_readable_error() -> None:
    upstream = Upstream()
    upstream.resources_status = 502
    source = ProxmoxResourcesSource(ProxmoxClient(SETTINGS, upstream.client()))
    await source.cycle()
    assert source.state == "error" and source.error == "Proxmox responded with HTTP 502 Bad Gateway."


async def test_metrics_per_node_and_one_failing_node_yields_an_empty_list() -> None:
    upstream = Upstream()
    upstream.failing_nodes = {NODES[0]}
    api = ProxmoxClient(SETTINGS, upstream.client())
    resources = ProxmoxResourcesSource(api)
    metrics = ProxmoxMetricsSource(api, resources)
    events: list[dict] = []
    metrics.attach(events.append)

    await metrics.cycle()
    assert events == [] and metrics.cycles == 0  # no nodes known yet: skipped

    await resources.cycle()
    await metrics.cycle()
    assert events[0] == {"type": "data", "data": {NODES[0]: [], **{n: RRD for n in NODES[1:]}}}
    assert metrics.state == "live"
    rrd_requests = [r for r in upstream.requests if r.url.path.endswith("/rrddata")]
    assert {r.url.params["timeframe"] for r in rrd_requests} == {"hour"}
    assert {r.url.params["cf"] for r in rrd_requests} == {"AVERAGE"}


async def test_new_node_set_refreshes_the_metrics_at_once() -> None:
    upstream = Upstream()
    hub = StreamHub(proxmox_sources(SETTINGS, upstream.client()), grace_s=0.05)
    hub.subscribe()
    await asyncio.sleep(0.1)
    rrd = [r for r in upstream.requests if r.url.path.endswith("/rrddata")]
    assert len(rrd) == len(NODES)  # not waiting 60 s for the first graphs
    assert len([r for r in upstream.requests if r.url.path.endswith("/cluster/resources")]) == 1
    health = hub.health()["sources"]
    assert health["proxmox"]["state"] == "live" and health["proxmox"]["periodS"] == 15.0
    assert health["metrics"]["state"] == "live" and health["metrics"]["updatedAt"] is not None
    await hub.aclose()


async def test_only_a_new_node_set_refreshes_the_metrics_not_a_new_order() -> None:
    api = ProxmoxClient(SETTINGS, Upstream().client())
    source = ProxmoxResourcesSource(api)
    calls: list[int] = []
    source.on_nodes_changed.append(lambda: calls.append(1))
    answers = [RESOURCES, list(reversed(RESOURCES)), [r for r in RESOURCES if r.get("node") != NODES[0] or r["type"] != "node"]]

    async def cluster_resources():
        return answers.pop(0)

    api.cluster_resources = cluster_resources  # type: ignore[method-assign]
    await source.cycle()
    await source.cycle()  # same nodes, other order
    assert len(calls) == 1
    await source.cycle()  # a node disappeared
    assert len(calls) == 2 and NODES[0] not in source.nodes
