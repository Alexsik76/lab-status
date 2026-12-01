"""The tile list in memory, kept in step with its storage (storage.py, drive.py).

Clicks are counted in the same document but change neither the revision nor the stream: they
are kept for a later ordering by use. Where every write is a request (Google Drive), clicks are
written with the next read, when the tiles source stops, and on shutdown, instead of one by one.
"""

import asyncio
import json
import logging
from collections.abc import Callable
from datetime import datetime
from typing import Any

from ..stream.polling import iso, utc_now
from .models import SCHEMA_VERSION, TileList, parse_document
from .storage import NOT_CONFIGURED, UNREADABLE, Storage, StorageError

log = logging.getLogger(__name__)


class StoreUnavailable(Exception):
    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


class RevisionConflict(Exception):
    """The list changed since the revision the client edited."""


class UnknownTile(Exception):
    pass


def empty_document() -> dict[str, Any]:
    return {"version": SCHEMA_VERSION, "revision": 0, "updatedAt": None, "tiles": []}


def _text(document: dict[str, Any]) -> str:
    return json.dumps(document, ensure_ascii=False, indent=1) + "\n"


class TileStore:
    """Single writer (this process); the storage may also be changed from outside."""

    def __init__(self, storage: Storage | None, clock: Callable[[], datetime] = utc_now) -> None:
        self._storage = storage
        self._clock = clock
        self.document: dict[str, Any] = empty_document()
        #: Why writes are refused (None: writable); see the constants in storage.py.
        self.reason: str | None = NOT_CONFIGURED
        self._marker: object = None
        #: Clicks counted since the last write (batched storage only).
        self._clicks: dict[str, int] = {}
        #: The text of a failed write: it may have reached the storage all the same (the
        #: answer was lost), and then already holds the pending clicks.
        self._unsure: str | None = None
        self._flushing: asyncio.Task[None] | None = None
        self._closed = False
        self._lock = asyncio.Lock()
        #: Called with the document after every change of its revision (a save, or the file
        #: replaced from outside).
        self.on_change: list[Callable[[dict[str, Any]], None]] = []

    @property
    def writable(self) -> bool:
        return self.reason is None

    def storage(self) -> dict[str, Any]:
        return {"writable": self.writable, "reason": self.reason}

    async def load(self) -> bool:
        """Re-reads the list when it changed in storage (and writes pending clicks); True when
        the revision changed."""
        async with self._lock:
            changed = await self._load()
            if self._clicks and self.writable:
                await self._save_clicks()
        if changed:
            self._notify()
        return changed

    async def flush(self) -> None:
        """Writes pending clicks."""
        if self._clicks:
            await self.load()

    def flush_soon(self) -> None:
        """Writes pending clicks in the background (the tiles source stopped)."""
        if self._closed or not self._clicks or (self._flushing is not None and not self._flushing.done()):
            return
        try:
            self._flushing = asyncio.get_running_loop().create_task(self.flush(), name="tiles-flush")
        except RuntimeError:
            pass

    async def close(self, timeout_s: float) -> None:
        """Writes pending clicks on shutdown, within `timeout_s` in all."""
        self._closed = True
        try:
            async with asyncio.timeout(timeout_s):
                if self._flushing is not None:
                    await self._flushing
                await self.flush()
        except TimeoutError:
            log.warning("Tiles: %d pending clicks not written within %.0f s of shutdown", sum(self._clicks.values()), timeout_s)

    async def _load(self) -> bool:
        if self._storage is None:
            self.reason = NOT_CONFIGURED
            return False
        try:
            snapshot = await self._storage.read(self._marker)
        except StorageError as exc:
            self.reason = exc.reason
            return False
        changed = False
        if snapshot.text is not None:
            try:
                document = parse_document(snapshot.text)
            except ValueError:
                self.reason = UNREADABLE
                return False
            if snapshot.text == self._unsure:
                self._clicks.clear()
            for tile in document["tiles"]:
                tile["clicks"] += self._clicks.get(tile["id"], 0)
            self._unsure = None
            changed = document["revision"] != self.document["revision"] or document["tiles"] != self.document["tiles"]
            self.document = document
        self._marker = snapshot.marker
        self.reason = snapshot.reason
        return changed

    async def _save_clicks(self) -> None:
        try:
            await self._write(backup=False)
        except StoreUnavailable:
            pass

    async def replace(self, body: TileList) -> dict[str, Any]:
        """The whole list replaced (edits, moves, import). Click counters of tiles that already
        exist stay the store's; new tiles keep the counter they bring (an imported export)."""
        async with self._lock:
            await self._load()
            if not self.writable:
                raise StoreUnavailable(self.reason or NOT_CONFIGURED)
            if body.revision != self.document["revision"]:
                raise RevisionConflict()
            clicks = {t["id"]: t["clicks"] for t in self.document["tiles"]}
            tiles = []
            for tile in body.tiles:
                item = tile.model_dump()
                if tile.id in clicks:
                    item["clicks"] = clicks[tile.id]
                tiles.append(item)
            previous = self.document
            self.document = {
                "version": SCHEMA_VERSION,
                "revision": previous["revision"] + 1,
                "updatedAt": iso(self._clock()),
                "tiles": tiles,
            }
            try:
                await self._write(backup=True)
            except StoreUnavailable:
                self.document = previous
                raise
            document = self.document
        self._notify()
        return document

    async def click(self, tile_id: str) -> int:
        async with self._lock:
            batched = self._storage is not None and self._storage.batch_clicks
            if not batched:
                await self._load()
            if not self.writable:
                raise StoreUnavailable(self.reason or NOT_CONFIGURED)
            for tile in self.document["tiles"]:
                if tile["id"] == tile_id:
                    tile["clicks"] += 1
                    self._clicks[tile_id] = self._clicks.get(tile_id, 0) + 1
                    if not batched:
                        await self._write(backup=False)
                    return tile["clicks"]
            raise UnknownTile(tile_id)

    async def _write(self, backup: bool) -> None:
        assert self._storage is not None
        text = _text(self.document)
        try:
            self._marker = await self._storage.write(text, backup)
        except StorageError as exc:
            self._unsure = text
            self.reason = exc.reason
            raise StoreUnavailable(exc.reason) from exc
        self._unsure = None
        self._clicks.clear()

    def _notify(self) -> None:
        for callback in self.on_change:
            callback(self.document)
