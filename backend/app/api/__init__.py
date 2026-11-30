"""The HTTP API, served behind the page's nginx under `/api/`."""

from fastapi import APIRouter

from . import public, status, stream, tiles

router = APIRouter(prefix="/api")
for module in (status, tiles, public, stream):
    router.include_router(module.router)
