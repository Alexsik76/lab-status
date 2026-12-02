import asyncio

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from ..public.document import build_public
from ..public.panels import build_panels
from ..sources.inventory import InventorySource
from ..stream.hub import StreamHub
from ..stream.polling import PollingSource, iso
from ..tiles import TilesSource

router = APIRouter()

#: Panel sources polled here when no page is open; `metrics` follows `proxmox`, and the WAN
#: sampler runs all the time.
POLLED_FIRST = ("proxmox", "truenas", "power")
PANEL_SOURCES = ("wan", "proxmox", "metrics", "truenas", "power")


async def public_document(inventory: InventorySource, tiles: TilesSource, hub: StreamHub) -> dict[str, object]:
    """The public view's data, built from an allow-list (see app/public/document.py): what the relay
    sends to the public page's service, and what GET /api/public answers on the internal
    port. Upstream reads happen at most once per source period (cached otherwise)."""
    _, (tile_list, checks) = await asyncio.gather(inventory.ensure_fresh(), tiles.latest())
    panels = await _panels(hub)
    document = build_public(inventory.parts.inventory, tile_list, checks, iso(tiles.updated_at), _resources(hub))
    document["panels"] = panels
    return document


def _resources(hub: StreamHub) -> list[dict[str, object]] | None:
    """The Proxmox cluster resources (guest and node states for the stopped-guest count)."""
    source = next((s for s in hub.sources if s.name == "proxmox" and isinstance(s, PollingSource)), None)
    data = source.data if source is not None and source.has_data else None
    return data if isinstance(data, list) else None


async def _panels(hub: StreamHub) -> dict[str, object]:
    polling = {s.name: s for s in hub.sources if s.name in PANEL_SOURCES and isinstance(s, PollingSource)}
    if not hub.running:
        await asyncio.gather(*(polling[name].ensure_fresh() for name in POLLED_FIRST if name in polling))
        if "metrics" in polling:
            await polling["metrics"].ensure_fresh()

    def data(name: str) -> object:
        source = polling.get(name)
        return source.data if source is not None and source.has_data else None

    return build_panels(*(data(name) for name in PANEL_SOURCES))


@router.get("/public")
async def public(request: Request) -> JSONResponse:
    state = request.app.state
    document = await public_document(state.inventory, state.tiles_source, state.hub)
    return JSONResponse(document, headers={"Cache-Control": "no-cache"})
