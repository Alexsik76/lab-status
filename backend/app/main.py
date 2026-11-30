"""The backend's FastAPI application."""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from . import api
from .assembly import build
from .config import Settings

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
#: httpx logs every outgoing request at INFO (~10k lines a day of Proxmox polling); keep its warnings only.
logging.getLogger("httpx").setLevel(logging.WARNING)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = Settings()
    backend = await build(settings)
    state = app.state
    state.settings = settings
    state.hub = backend.hub
    state.inventory = backend.inventory
    state.services = backend.services
    state.tiles = backend.tile_store
    state.tiles_source = backend.tiles
    state.relay = backend.relay
    try:
        yield
    finally:
        await backend.close()


app = FastAPI(title="lab-status-api", lifespan=lifespan, docs_url=None, redoc_url=None)
app.include_router(api.router)
