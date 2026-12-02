from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import JSONResponse

from ..tiles import (
    RevisionConflict,
    StoreUnavailable,
    TileList,
    TileStore,
    UnknownTile,
)

router = APIRouter(prefix="/tiles")


def _document(store: TileStore) -> dict[str, object]:
    return {**store.document, "storage": store.storage()}


@router.get("")
async def get_tiles(request: Request) -> dict[str, object]:
    """The Home page's tiles with the latest check results (`checks`, as in the stream), for
    the public page's lab view; the full page itself reads both from the stream."""
    store: TileStore = request.app.state.tiles
    await store.load()
    source = getattr(request.app.state, "tiles_source", None)
    return {**_document(store), "checks": source.checks if source is not None else {}}


@router.put("", response_model=None)
async def put_tiles(body: TileList, request: Request) -> dict[str, object] | JSONResponse:
    """Replaces the whole list. 409 with the current list when `revision` is not the latest;
    503 when the storage cannot be written (`detail` names the reason)."""
    store: TileStore = request.app.state.tiles
    try:
        await store.replace(body)
    except RevisionConflict:
        return JSONResponse(status_code=409, content={"detail": "conflict", "current": _document(store)})
    except StoreUnavailable as exc:
        raise HTTPException(status_code=503, detail=exc.reason) from exc
    return _document(store)


@router.post("/{tile_id}/click", status_code=204)
async def click_tile(tile_id: str, request: Request) -> Response:
    """Counts one opening of a tile (sent by the page with `navigator.sendBeacon`)."""
    store: TileStore = request.app.state.tiles
    try:
        await store.click(tile_id)
    except UnknownTile as exc:
        raise HTTPException(status_code=404, detail="unknown tile") from exc
    except StoreUnavailable as exc:
        raise HTTPException(status_code=503, detail=exc.reason) from exc
    return Response(status_code=204)
