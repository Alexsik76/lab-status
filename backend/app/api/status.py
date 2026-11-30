from fastapi import APIRouter, HTTPException, Request

from ..public.relay import PublicRelay
from ..sources.containers import ContainersSource
from ..sources.inventory import InventoryUnavailable
from ..sources.services import ServicesSource
from ..stream.hub import StreamHub
from ..stream.polling import PollingSource
from ..tiles import TilesSource

router = APIRouter()

REFRESHABLE = PollingSource | ContainersSource | ServicesSource | TilesSource


@router.get("/health")
async def health(request: Request) -> dict[str, object]:
    hub: StreamHub = request.app.state.hub
    relay: PublicRelay | None = getattr(request.app.state, "relay", None)
    return {"ok": True, "stream": hub.health(), "relay": relay.health() if relay else None}


@router.get("/service-status")
async def service_status(request: Request) -> list[dict[str, object]]:
    """The `services` source's latest list; a round runs first when it has none younger than
    its period (no page subscribed). The page itself reads the stream."""
    try:
        return await request.app.state.services.latest()
    except InventoryUnavailable as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.post("/refresh", status_code=202)
async def refresh(request: Request) -> dict[str, object]:
    """Starts a cycle of every polling source, a container reconcile and a full round of service
    checks at once (the sources currently running)."""
    hub: StreamHub = request.app.state.hub
    sources = [source for source in hub.sources if isinstance(source, REFRESHABLE)]
    for source in sources:
        source.refresh()
    return {"refreshing": [source.name for source in sources]}
