"""Proxmox VE reads for the page: cluster resources and per-node load graphs.

Two polling sources share one API client: `proxmox` (`cluster/resources`, the `data` array
unchanged) and `metrics` (`nodes/<node>/rrddata?timeframe=hour&cf=AVERAGE` for every node of
the latest cluster resources, as `{node: points}`).

A third, optional one feeds the storage panel where the pools live on a Proxmox node instead
of a TrueNAS: `truenas` (the storage pools' event, named after its first source, and in the
same shape, see sources/truenas.py) lists the pools named in `PROXMOX_POOLS`. A name is first
looked up as a ZFS pool of an online node (`nodes/<node>/disks/zfs`: size, allocation and
health of the whole pool; `nodes/<node>/disks/zfs/<pool>`: its leaf disks and the end of its
last scrub). A name no node has as a ZFS pool falls back to the Proxmox storage of that name
from the cluster resources (`maxdisk` / `disk`; a directory storage on a dataset counts only
that dataset's use plus the pool's free space, hence the ZFS lookup first); `healthy` is then
whether it is `available`, and the disk count and the scrub date are unknown (null).
"""

import asyncio
import logging
import re
from datetime import UTC, datetime
from typing import Any
from urllib.parse import quote

import httpx

from ..config import Proxmox
from ..stream.polling import NotReady, PollingSource

log = logging.getLogger(__name__)

TIMEOUT_S = 10.0
Json = Any


class ProxmoxError(Exception):
    pass


class ProxmoxClient:
    def __init__(self, settings: Proxmox, client: httpx.AsyncClient) -> None:
        self._base = settings.url
        self._headers = {"Authorization": f"PVEAPIToken={settings.token}", "Accept": "application/json"}
        self._client = client

    async def get_data(self, path: str, params: dict[str, str] | None = None) -> list[Json]:
        """GET `/api2/json/<path>` and return its `data` array; every failure is a ProxmoxError."""
        try:
            response = await self._client.get(
                f"{self._base}/api2/json/{path}", params=params, headers=self._headers, timeout=TIMEOUT_S
            )
        except httpx.TimeoutException as exc:
            raise ProxmoxError(f"Proxmox did not respond within {TIMEOUT_S:.0f} s.") from exc
        except httpx.HTTPError as exc:
            raise ProxmoxError("Proxmox is unreachable.") from exc
        if response.is_error:
            raise ProxmoxError(f"Proxmox responded with HTTP {response.status_code} {response.reason_phrase}.".replace(" .", "."))
        try:
            body = response.json()
        except ValueError as exc:
            raise ProxmoxError("Proxmox returned a response that is not valid JSON.") from exc
        if not isinstance(body, dict) or not isinstance(body.get("data"), list):
            raise ProxmoxError(f"Proxmox returned an unexpected {path} response.")
        return body["data"]

    async def cluster_resources(self) -> list[Json]:
        return await self.get_data("cluster/resources")

    async def node_zfs(self, node: str) -> list[Json]:
        return await self.get_data(f"nodes/{quote(node, safe='')}/disks/zfs")

    async def node_zfs_detail(self, node: str, pool: str) -> Json:
        """`nodes/<node>/disks/zfs/<pool>`: its `data` is one object, not an array."""
        try:
            response = await self._client.get(
                f"{self._base}/api2/json/nodes/{quote(node, safe='')}/disks/zfs/{quote(pool, safe='')}",
                headers=self._headers,
                timeout=TIMEOUT_S,
            )
            response.raise_for_status()
            body = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise ProxmoxError(f"Proxmox ZFS pool details failed ({type(exc).__name__}).") from exc
        data = body.get("data") if isinstance(body, dict) else None
        if not isinstance(data, dict):
            raise ProxmoxError("Proxmox returned an unexpected ZFS pool details response.")
        return data

    async def node_rrddata(self, node: str) -> list[Json]:
        return await self.get_data(
            f"nodes/{quote(node, safe='')}/rrddata", {"timeframe": "hour", "cf": "AVERAGE"}
        )


def node_names(resources: list[Json]) -> list[str]:
    return [
        item["node"]
        for item in resources
        if isinstance(item, dict) and item.get("type") == "node" and isinstance(item.get("node"), str)
    ]


class ProxmoxResourcesSource(PollingSource):
    def __init__(self, client: ProxmoxClient, period_s: float = 15.0) -> None:
        super().__init__("proxmox", period_s)
        self._client = client
        #: Called when the set of nodes changes (the metrics source refreshes then).
        self.on_nodes_changed: list[Any] = []
        self.nodes: list[str] | None = None

    async def fetch(self) -> list[Json]:
        resources = await self._client.cluster_resources()
        nodes = node_names(resources)
        changed = self.nodes is None or set(nodes) != set(self.nodes)
        self.nodes = nodes
        if changed:  # Proxmox lists nodes in no stable order; only the set matters
            for callback in self.on_nodes_changed:
                callback()
        return resources


class ProxmoxMetricsSource(PollingSource):
    def __init__(self, client: ProxmoxClient, resources: ProxmoxResourcesSource, period_s: float = 60.0) -> None:
        super().__init__("metrics", period_s)
        self._client = client
        self._resources = resources
        resources.on_nodes_changed.append(self.refresh)

    async def fetch(self) -> dict[str, list[Json]]:
        nodes = self._resources.nodes
        if nodes is None:
            raise NotReady  # the first cluster resources will trigger a cycle
        points = await asyncio.gather(*(self._node(node) for node in nodes))
        return dict(zip(nodes, points, strict=True))

    async def _node(self, node: str) -> list[Json]:
        try:
            return await self._client.node_rrddata(node)
        except ProxmoxError as exc:
            # One node down (e.g. switched off) must not drop the others' graphs.
            log.info("Proxmox rrddata of node %s failed: %s", node, exc)
            return []


MONTHS = {m: i for i, m in enumerate(("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"), 1)}
SCRUB_DATE = re.compile(r"^scrub repaired .* on \w{3} (\w{3}) +(\d{1,2}) (\d{2}):(\d{2}):(\d{2}) (\d{4})\s*$")


def scrub_finished_at(scan: Any) -> str | None:
    """The end of the last finished scrub from `zpool status`'s scan line ("scrub repaired 0B in
    01:02:03 with 0 errors on Sun Nov  9 01:47:46 2025"), as ISO 8601. The line carries the
    node's local time without a zone: it is taken as UTC (the page shows whole days)."""
    if not isinstance(scan, str):
        return None
    match = SCRUB_DATE.match(scan.strip())
    if not match or match.group(1) not in MONTHS:
        return None
    month, day, hh, mm, ss, year = MONTHS[match.group(1)], *map(int, match.groups()[1:])
    try:
        moment = datetime(year, month, day, hh, mm, ss, tzinfo=UTC)
    except ValueError:
        return None
    return moment.isoformat(timespec="seconds").replace("+00:00", "Z")


def leaf_disks(node: Any) -> int:
    """Leaf devices of a `disks/zfs/<pool>` tree (`children`, nested by vdev; a leaf has none,
    or `leaf: 1`). The top node is the pool itself."""
    if not isinstance(node, dict):
        return 0
    children = node.get("children")
    if isinstance(children, list) and children:
        return sum(leaf_disks(child) for child in children)
    return 1 if node.get("leaf") or "children" not in node or children == [] else 0


def zfs_pool(summary: Json, detail: Json | None) -> dict[str, Any]:
    health = summary.get("health") if isinstance(summary.get("health"), str) else None
    disks = None
    if isinstance(detail, dict) and isinstance(detail.get("children"), list):
        disks = sum(leaf_disks(child) for child in detail["children"]) or None
    return {
        "name": summary.get("name"),
        "status": health,
        "healthy": health == "ONLINE" if health else None,
        "size": _size(summary.get("size")),
        "allocated": _size(summary.get("alloc")),
        "disks": disks,
        "scrubAt": scrub_finished_at(detail.get("scan")) if isinstance(detail, dict) else None,
    }


def storage_pools(resources: list[Json], names: tuple[str, ...]) -> list[dict[str, Any]]:
    """The named storages as pools, in the given order. A shared storage is listed once per
    node: the largest entry is kept. A storage Proxmox does not list is an unhealthy pool
    without sizes."""
    pools = []
    for name in names:
        best: Json = None
        for item in resources:
            if not isinstance(item, dict) or item.get("type") != "storage" or item.get("storage") != name:
                continue
            if best is None or (_size(item.get("maxdisk")) or 0) > (_size(best.get("maxdisk")) or 0):
                best = item
        status = best.get("status") if best is not None and isinstance(best.get("status"), str) else None
        pools.append(
            {
                "name": name,
                "status": status,
                "healthy": status == "available",
                "size": _size(best.get("maxdisk")) if best is not None else None,
                "allocated": _size(best.get("disk")) if best is not None else None,
                "disks": None,
                "scrubAt": None,
            }
        )
    return pools


def _size(value: Any) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    return int(value)


class ProxmoxPoolsSource(PollingSource):
    """The storage panel's pools: the ZFS pools of the online nodes, else the storages of the
    same names from the cluster resources (see the module's docstring)."""

    def __init__(
        self,
        client: ProxmoxClient,
        resources: ProxmoxResourcesSource,
        names: tuple[str, ...],
        period_s: float = 60.0,
    ) -> None:
        super().__init__("truenas", period_s)
        self._client = client
        self._resources = resources
        self._names = names

    async def fetch(self) -> dict[str, Any]:
        await self._resources.ensure_fresh()
        if not self._resources.has_data:
            raise ProxmoxError(self._resources.error or "Proxmox has no data yet.")
        resources = self._resources.data
        online = [
            r["node"]
            for r in resources
            if isinstance(r, dict) and r.get("type") == "node" and r.get("status") == "online" and isinstance(r.get("node"), str)
        ]
        found: dict[str, tuple[str, Json]] = {}
        for node, listing in zip(online, await asyncio.gather(*(self._zfs(n) for n in online)), strict=True):
            for item in listing:
                name = item.get("name") if isinstance(item, dict) else None
                if name in self._names and name not in found:
                    found[name] = (node, item)
        details = await asyncio.gather(*(self._detail(node, name) for name, (node, _) in found.items()))
        detail_of = dict(zip(found, details, strict=True))
        fallback = {p["name"]: p for p in storage_pools(resources, self._names)}
        return {
            "pools": [
                zfs_pool(found[name][1], detail_of[name]) if name in found else fallback[name] for name in self._names
            ]
        }

    async def _zfs(self, node: str) -> list[Json]:
        try:
            return await self._client.node_zfs(node)
        except ProxmoxError as exc:
            # A node without ZFS, or a token without Sys.Audit there: the storage fallback.
            log.info("Proxmox ZFS pools of node %s not read: %s", node, exc)
            return []

    async def _detail(self, node: str, pool: str) -> Json | None:
        try:
            return await self._client.node_zfs_detail(node, pool)
        except ProxmoxError as exc:
            log.info("Proxmox ZFS pool %s details not read: %s", pool, exc)
            return None


def proxmox_sources(settings: Proxmox, client: httpx.AsyncClient, pools: bool = True) -> list[PollingSource]:
    """The resources and metrics sources, plus the pools source when `PROXMOX_POOLS` names
    storages (and `pools` allows it: a configured TrueNAS keeps the event); none when Proxmox
    is not configured."""
    if not settings.enabled:
        return []
    api = ProxmoxClient(settings, client)
    resources = ProxmoxResourcesSource(api, settings.period_s)
    metrics = ProxmoxMetricsSource(api, resources, settings.metrics_period_s)
    sources: list[PollingSource] = [resources, metrics]
    if pools and settings.pools:
        sources.append(ProxmoxPoolsSource(api, resources, settings.pools, settings.pools_period_s))
    return sources
