"""Builds the backend's parts from the settings and wires them to each other."""

import asyncio
import logging
from collections.abc import Awaitable, Callable
from contextlib import AsyncExitStack
from dataclasses import dataclass, field

import httpx

from .api.public import public_document
from .clients.netbox import NetBoxClient
from .clients.routeros import RouterOsConnection
from .config import Settings
from .public.relay import PublicRelay, websocket_connect
from .sources.arp import ArpSource
from .sources.checks import ServiceChecker
from .sources.containers import containers_sources
from .sources.inventory import InventorySource
from .sources.power import PowerSource
from .sources.proxmox import proxmox_sources
from .sources.services import ServicesSource
from .sources.truenas import TrueNasSource
from .sources.wan import WanSource
from .sources.wifi import WifiSource
from .sources.zigbee import ZigbeeSource
from .stream.hub import Source, StreamHub
from .tiles import DriveStorage, FileStorage, TilesSource, TileStore
from .tiles.storage import Storage

log = logging.getLogger(__name__)


@dataclass
class Backend:
    hub: StreamHub
    inventory: InventorySource
    services: ServicesSource
    tile_store: TileStore
    tiles: TilesSource
    relay: PublicRelay | None
    _resources: AsyncExitStack
    _tasks: list[asyncio.Task[None]] = field(default_factory=list)

    async def close(self) -> None:
        await self.tile_store.flush()
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        await self.hub.aclose()
        await self._resources.aclose()


async def tile_storage(settings: Settings, http: Callable[..., Awaitable[httpx.AsyncClient]]) -> Storage | None:
    drive = settings.gdrive
    if drive.enabled:
        return DriveStorage(
            await http(verify=True),
            drive.client_id,
            drive.client_secret,
            drive.refresh_token,
            drive.folder,
            settings.tiles.cache_dir or None,
        )
    if settings.tiles.dir:
        return FileStorage(settings.tiles.dir, settings.tiles.require_network_fs)
    return None


async def build(settings: Settings) -> Backend:
    resources = AsyncExitStack()
    tasks: list[asyncio.Task[None]] = []

    async def http(*, verify: bool = False) -> httpx.AsyncClient:
        return await resources.enter_async_context(httpx.AsyncClient(verify=verify))

    router = settings.routeros

    async def connect() -> RouterOsConnection:
        return await RouterOsConnection.open(router.host, router.port, router.user, router.password)

    arp = ArpSource(connect)
    wifi = WifiSource(connect, arp.hints)
    zigbee = ZigbeeSource(settings.ha.url, settings.ha.token)
    inventory = InventorySource(
        NetBoxClient(settings.netbox, await http(verify=True)), settings.netbox.public_url, settings.netbox.period_s
    )
    checker = ServiceChecker(inventory.load_targets, await http(), settings.services.exclude)
    services = ServicesSource(inventory, checker, settings.services.period_s)
    containers = containers_sources(settings.portainer, await http())

    inventory.on_macs_changed += [arp.set_macs, wifi.set_macs]
    inventory.on_cycle += [
        lambda parts: wifi.set_device_ids(parts.device_ids),
        lambda parts: zigbee.set_services(parts.services),
        services.on_inventory,
    ]
    arp.on_transition.append(services.on_arp)
    for source in containers:
        source.on_change.append(services.on_container)

    tile_store = TileStore(await tile_storage(settings, http))
    await tile_store.load()
    if settings.gdrive.enabled and settings.tiles.dir:
        # Moving from the network share to Drive: the share's list is copied once.
        if await tile_store.adopt(FileStorage(settings.tiles.dir, require_network_fs=False)):
            log.info("Tiles: copied the list from %s to Google Drive", settings.tiles.dir)
    tiles = TilesSource(tile_store, await http(), settings.tiles.period_s)

    panels: list[Source] = []
    if settings.truenas.enabled:
        nas = settings.truenas
        panels.append(TrueNasSource(nas.url, nas.token, nas.user, period_s=nas.period_s))
    power = settings.power.entities
    if settings.ha.enabled and power.any:
        panels.append(PowerSource(settings.ha.url, settings.ha.token, power, period_s=settings.power.period_s))
    if router.enabled:
        wan = WanSource(connect, router.wan_interface, period_s=router.wan_period_s)
        panels.append(wan)
        # Samples all the time (the hour's graph), not only while a page is open.
        tasks.append(asyncio.create_task(wan.run_forever(), name="wan-sampler"))

    hub = StreamHub(
        [
            arp,
            inventory,
            services,
            wifi,
            zigbee,
            tiles,
            *panels,
            *proxmox_sources(settings.proxmox, await http()),
            *containers,
        ],
        grace_s=settings.stream.grace_s,
    )

    relay = None
    if settings.relay.enabled:
        relay = PublicRelay(
            websocket_connect(settings.relay.url, settings.relay.key),
            hub,
            lambda: public_document(inventory, tiles, hub),
            period_s=settings.relay.period_s,
        )
        tasks.append(asyncio.create_task(relay.run(), name="public-relay"))

    return Backend(hub, inventory, services, tile_store, tiles, relay, resources, tasks)
