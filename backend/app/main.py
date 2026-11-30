"""HTTP API of the backend. Served behind the page's nginx under `/api/`."""

import asyncio
import json
import logging
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, HTTPException, Response
from fastapi.responses import JSONResponse, StreamingResponse

from .arp import ArpSource
from .checks import ServiceChecker
from .config import Settings
from .containers import ContainersSource, containers_sources
from .hub import Message, StreamHub
from .inventory import InventorySource, InventoryUnavailable
from .netbox import NetBoxClient
from .panels import build_panels
from .polling import PollingSource, iso
from .power import PowerSource
from .proxmox import proxmox_sources
from .public import build_public
from .routeros import RouterOsConnection
from .services import ServicesSource
from .truenas import TrueNasSource
from .tiles import RevisionConflict, StoreUnavailable, TileList, TileStore, TilesSource, UnknownTile
from .relay import PublicRelay, websocket_connect
from .wan import WanSource
from .wifi import WifiSource
from .zigbee import ZigbeeSource

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
#: httpx logs every outgoing request at INFO (~10k lines a day of Proxmox polling); keep its warnings only.
logging.getLogger("httpx").setLevel(logging.WARNING)

#: The stream's heartbeat: a named event (an EventSource never sees SSE comments), so the page
#: notices a lost connection within two missed beats (~5 s) instead of waiting for TCP.
PING_S = 2.0
PING = "event: ping\ndata: {}\n\n"
#: One stream lives at most this long: then it asks the page to reconnect (`reconnect` event)
#: and ends. The page opens a new one at once, unnoticed; a connection nobody watches any more
#: (a forgotten tab, a half-open socket) cannot hold the sources running for longer.
STREAM_MAX_S = 120.0
RECONNECT = "event: reconnect\ndata: {}\n\n"


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = Settings.from_env()
    netbox_http = httpx.AsyncClient()
    checks_http = httpx.AsyncClient(verify=False)
    netbox = NetBoxClient(settings, netbox_http)
    proxmox_http = httpx.AsyncClient(verify=False)
    portainer_http = httpx.AsyncClient(verify=False)
    tiles_http = httpx.AsyncClient(verify=False)

    async def connect() -> RouterOsConnection:
        return await RouterOsConnection.open(
            settings.routeros_host,
            settings.routeros_port,
            settings.routeros_user,
            settings.routeros_password,
        )

    app.state.settings = settings
    arp = ArpSource(connect)
    inventory = InventorySource(netbox, settings.netbox_public_url, settings.inventory_period_s)
    inventory.on_macs_changed.append(arp.set_macs)
    wifi = WifiSource(connect, arp.hints)
    inventory.on_macs_changed.append(wifi.set_macs)
    inventory.on_cycle.append(lambda parts: wifi.set_device_ids(parts.device_ids))
    zigbee = ZigbeeSource(settings.ha_url, settings.ha_token)
    inventory.on_cycle.append(lambda parts: zigbee.set_services(parts.services))
    checker = ServiceChecker(inventory.load_targets, checks_http, settings.service_check_exclude)
    services = ServicesSource(inventory, checker, settings.services_period_s)
    inventory.on_cycle.append(services.on_inventory)
    arp.on_transition.append(services.on_arp)
    containers = containers_sources(settings, portainer_http)
    for source in containers:
        source.on_change.append(services.on_container)
    app.state.services = services
    app.state.inventory = inventory
    tile_store = TileStore(settings.tiles_dir or None, settings.tiles_require_network_fs)
    tile_store.load()
    app.state.tiles = tile_store
    tiles = TilesSource(tile_store, tiles_http, settings.tiles_period_s)
    app.state.tiles_source = tiles
    extra = []
    if settings.truenas_url and settings.truenas_token:
        extra.append(
            TrueNasSource(
                settings.truenas_url, settings.truenas_token, settings.truenas_user, period_s=settings.truenas_period_s
            )
        )
    if settings.ha_url and settings.ha_token and settings.power_entities.any:
        extra.append(PowerSource(settings.ha_url, settings.ha_token, settings.power_entities, period_s=settings.power_period_s))
    wan_task = None
    if settings.routeros_host:
        wan = WanSource(connect, settings.routeros_wan_interface, period_s=settings.wan_period_s)
        extra.append(wan)
        # Samples all the time (the hour's graph), not only while a page is open.
        wan_task = asyncio.create_task(wan.run_forever(), name="wan-sampler")
    app.state.hub = StreamHub(
        [arp, inventory, services, wifi, zigbee, tiles, *extra, *proxmox_sources(settings, proxmox_http), *containers],
        grace_s=settings.stream_grace_s,
    )
    app.state.relay = None
    relay_task = None
    if settings.relay_url and settings.relay_key:
        relay = PublicRelay(
            websocket_connect(settings.relay_url, settings.relay_key),
            app.state.hub,
            public_document,
            period_s=settings.relay_period_s,
        )
        app.state.relay = relay
        relay_task = asyncio.create_task(relay.run(), name="public-relay")
    try:
        yield
    finally:
        for task in (wan_task, relay_task):
            if task is not None:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
        await app.state.hub.aclose()
        await netbox_http.aclose()
        await checks_http.aclose()
        await proxmox_http.aclose()
        await portainer_http.aclose()
        await tiles_http.aclose()


app = FastAPI(title="lab-status-api", lifespan=lifespan, docs_url=None, redoc_url=None)


@app.get("/api/health")
async def health() -> dict[str, object]:
    hub: StreamHub = app.state.hub
    relay: PublicRelay | None = getattr(app.state, "relay", None)
    return {"ok": True, "stream": hub.health(), "relay": relay.health() if relay else None}


@app.get("/api/service-status")
async def service_status() -> list[dict[str, object]]:
    """The `services` source's latest list; a round runs first when it has none younger than
    its period (no page subscribed). The page itself reads the stream."""
    try:
        return await app.state.services.latest()
    except InventoryUnavailable as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


async def public_document() -> dict[str, object]:
    """The public view's data, built from an allow-list (see app/public.py): what the relay
    sends to the public page's service, and what GET /api/public answers on the internal
    port. Upstream reads happen at most once per source period (cached otherwise)."""
    inventory: InventorySource = app.state.inventory
    tiles_source: TilesSource = app.state.tiles_source
    _, (tiles, checks) = await asyncio.gather(inventory.ensure_fresh(), tiles_source.latest())
    document = build_public(inventory.parts.inventory, tiles, checks, iso(tiles_source.updated_at))
    document["panels"] = await _public_panels(app.state.hub)
    return document


@app.get("/api/public")
async def public() -> JSONResponse:
    return JSONResponse(await public_document(), headers={"Cache-Control": "no-cache"})


#: Sources of the information panels, by stream name.
PANEL_SOURCES = ("wan", "proxmox", "metrics", "truenas", "power")


async def _public_panels(hub: StreamHub) -> dict[str, object]:
    """The panels for the public view. Without a page open the sources do not run: each is
    polled here at most once per its period (the WAN sampler runs all the time anyway)."""
    by_name = {s.name: s for s in hub.sources if s.name in PANEL_SOURCES}
    if not hub.running:
        first = [by_name.get(name) for name in ("proxmox", "truenas", "power")]
        await asyncio.gather(*(s.ensure_fresh() for s in first if isinstance(s, PollingSource)))
        metrics = by_name.get("metrics")
        if isinstance(metrics, PollingSource):
            await metrics.ensure_fresh()

    def data(name: str) -> object:
        source = by_name.get(name)
        return source.data if isinstance(source, PollingSource) and source.has_data else None

    return build_panels(data("wan"), data("proxmox"), data("metrics"), data("truenas"), data("power"))


@app.post("/api/refresh", status_code=202)
async def refresh() -> dict[str, object]:
    """Starts a cycle of every polling source, a container reconcile and a full round of service
    checks at once (the sources currently running)."""
    hub: StreamHub = app.state.hub
    refreshable = [
        s for s in hub.sources if isinstance(s, PollingSource | ContainersSource | ServicesSource | TilesSource)
    ]
    for source in refreshable:
        source.refresh()
    names = [source.name for source in refreshable]
    return {"refreshing": names}


def _tiles_document(store: TileStore) -> dict[str, object]:
    return {**store.document, "storage": store.storage()}


@app.get("/api/tiles")
async def get_tiles() -> dict[str, object]:
    """The Home page's tiles (the page itself reads them from the stream)."""
    store: TileStore = app.state.tiles
    store.load()
    return _tiles_document(store)


@app.put("/api/tiles", response_model=None)
async def put_tiles(body: TileList) -> dict[str, object] | JSONResponse:
    """Replaces the whole list. 409 with the current list when `revision` is not the latest;
    503 when the storage cannot be written (`detail` names the reason)."""
    store: TileStore = app.state.tiles
    try:
        await store.replace(body)
    except RevisionConflict:
        return JSONResponse(status_code=409, content={"detail": "conflict", "current": _tiles_document(store)})
    except StoreUnavailable as exc:
        raise HTTPException(status_code=503, detail=exc.reason) from exc
    return _tiles_document(store)


@app.post("/api/tiles/{tile_id}/click", status_code=204)
async def click_tile(tile_id: str) -> Response:
    """Counts one opening of a tile (sent by the page with `navigator.sendBeacon`)."""
    store: TileStore = app.state.tiles
    try:
        await store.click(tile_id)
    except UnknownTile as exc:
        raise HTTPException(status_code=404, detail="unknown tile") from exc
    except StoreUnavailable as exc:
        raise HTTPException(status_code=503, detail=exc.reason) from exc
    return Response(status_code=204)


def format_sse(message: Message) -> str:
    name, event = message
    return f"event: {name}\ndata: {json.dumps(event, separators=(',', ':'))}\n\n"


async def _stream_events(hub: StreamHub) -> AsyncIterator[str]:
    queue = hub.subscribe()
    deadline = time.monotonic() + STREAM_MAX_S
    try:
        yield "retry: 5000\n\n"
        while True:
            left = deadline - time.monotonic()
            if left <= 0:
                yield RECONNECT
                return
            try:
                message = await asyncio.wait_for(queue.get(), min(PING_S, left))
            except TimeoutError:
                yield PING
                continue
            yield format_sse(message)
    finally:
        hub.unsubscribe(queue)


@app.get("/api/stream")
async def stream() -> StreamingResponse:
    """The page's single Server-Sent Events channel; the `event:` field names the source."""
    return StreamingResponse(
        _stream_events(app.state.hub),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
