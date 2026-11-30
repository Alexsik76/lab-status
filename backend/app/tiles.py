"""Link tiles of the Home page: one JSON file on a network share, and their live checks.

The tiles replace a browser's bookmark folder: each is a link with a name, an optional icon,
a cell on the page's grid (shared by every device), a click counter, a pin flag, and whether
the backend checks its address. The list lives in one file, `tiles.json`, in `TILES_DIR`,
which is meant to be a network share mounted into the container (not a Docker volume: losing
the stack must not lose the list). Every change is written to a temporary file and moved into
place; the version it replaces is kept in `backups/` (the latest `BACKUPS_KEPT`).

The `tiles` stream source publishes the list (`{"type": "data", "data": document}`) whenever
its revision changes, the results of the reachability checks
(`{"type": "checks", "checks": {id: result}}`) whenever they change, and a status event like
the polling sources'. Clicks are counted in the same file but change neither the revision
nor the stream: they are kept for a later ordering by use.
"""

import asyncio
import json
import logging
import os
import re
import tempfile
import time
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any, Literal

import httpx
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from .checks import describe_check_error
from .hub import Event, Source
from .polling import CONNECTING, IDLE, LIVE, iso, utc_now

log = logging.getLogger(__name__)

FILE_NAME = "tiles.json"
BACKUP_DIR = "backups"
BACKUPS_KEPT = 20
SCHEMA_VERSION = 1

CHECK_TIMEOUT_S = 3.0
RETRY_DELAY_S = 2.0
CONCURRENCY = 8

#: Largest icon given inline as a `data:` URL (the page scales uploads down to 96 px first).
MAX_ICON_DATA_BYTES = 256 * 1024
MAX_TILES = 500
GRID_COLUMNS = 64
GRID_ROWS = 200

#: Special live data a tile can show (from sources the dashboard already reads); `none` turns
#: it off, a missing value lets the page pick one from the tile's icon.
WIDGETS = ("none", "portainer", "proxmox", "homeassistant", "netbox", "labstatus", "truenas")

#: File systems accepted as a network share (from /proc/self/mountinfo); `fuse.*` too.
NETWORK_FS = frozenset({"nfs", "nfs4", "cifs", "smb3", "smbfs", "9p", "ceph", "glusterfs", "virtiofs"})

#: Why the store cannot be written (the page explains each).
NOT_CONFIGURED, NOT_NETWORK, UNREADABLE, WRITE_FAILED = "not_configured", "not_network", "unreadable", "write_failed"

TileId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,40}$")]


class Tile(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: TileId
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    url: Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]
    #: null: picked by name from the page's icon set; a slug of that set; an http(s) image URL;
    #: or an uploaded image as a `data:image/...` URL.
    icon: str | None = None
    col: int = Field(ge=0, lt=GRID_COLUMNS)
    row: int = Field(ge=0, lt=GRID_ROWS)
    clicks: int = Field(default=0, ge=0)
    pinned: bool = False
    check: bool = True
    #: Shown on the public page (the public port).
    public: bool = True
    widget: Literal[WIDGETS] | None = None  # type: ignore[valid-type]

    @field_validator("url")
    @classmethod
    def _http_url(cls, value: str) -> str:
        if not re.match(r"^https?://[^\s/?#]+", value, re.IGNORECASE):
            raise ValueError("must be an http:// or https:// address")
        return value

    @field_validator("icon")
    @classmethod
    def _icon(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return None
        if value.startswith("data:"):
            if not re.match(r"^data:image/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$", value):
                raise ValueError("must be a base64 data:image URL")
            if len(value) > MAX_ICON_DATA_BYTES:
                raise ValueError("uploaded icon is too large")
            return value
        if re.match(r"^https?://", value, re.IGNORECASE):
            if len(value) > 2000:
                raise ValueError("icon URL is too long")
            return value
        if not re.match(r"^[a-z0-9][a-z0-9-]{0,63}$", value):
            raise ValueError("must be an icon name, an image URL or a data:image URL")
        return value


class TileList(BaseModel):
    """Body of `PUT /api/tiles`: the whole list, and the revision it was edited from."""

    revision: int = Field(ge=0)
    tiles: list[Tile] = Field(max_length=MAX_TILES)

    @model_validator(mode="after")
    def _unique(self) -> "TileList":
        ids, cells = set(), set()
        for tile in self.tiles:
            if tile.id in ids:
                raise ValueError(f"duplicate tile id {tile.id}")
            if (tile.col, tile.row) in cells:
                raise ValueError(f"two tiles in cell {tile.col},{tile.row}")
            ids.add(tile.id)
            cells.add((tile.col, tile.row))
        return self


class StoreUnavailable(Exception):
    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


class RevisionConflict(Exception):
    """The list changed since the revision the client edited."""


class UnknownTile(Exception):
    pass


def filesystem_type(path: Path, mountinfo: str | None = None) -> str | None:
    """File system type of the mount holding `path`, from /proc/self/mountinfo (Linux)."""
    if mountinfo is None:
        try:
            mountinfo = Path("/proc/self/mountinfo").read_text()
        except OSError:
            return None
    target = str(path)
    best, best_type = "", None
    for line in mountinfo.splitlines():
        left, sep, right = line.partition(" - ")
        fields = left.split()
        if not sep or len(fields) < 5 or not right:
            continue
        mount_point = fields[4].replace("\\040", " ")
        inside = target == mount_point or target.startswith(mount_point.rstrip("/") + "/")
        if inside and len(mount_point) >= len(best):
            best, best_type = mount_point, right.split()[0]
    return best_type


def is_network_fs(fs_type: str | None) -> bool:
    return fs_type is not None and (fs_type in NETWORK_FS or fs_type.startswith("fuse."))


def empty_document() -> dict[str, Any]:
    return {"version": SCHEMA_VERSION, "revision": 0, "updatedAt": None, "tiles": []}


class TileStore:
    """The list in memory and in `TILES_DIR/tiles.json`. Single writer (this process)."""

    def __init__(
        self,
        directory: str | Path | None,
        require_network_fs: bool = True,
        clock: Callable[[], datetime] = utc_now,
        fs_type: Callable[[Path], str | None] = filesystem_type,
    ) -> None:
        self.directory = Path(directory) if directory else None
        self._require_network_fs = require_network_fs
        self._clock = clock
        self._fs_type = fs_type
        self.document: dict[str, Any] = empty_document()
        #: Why writes are refused (None: writable); see the module constants.
        self.reason: str | None = NOT_CONFIGURED
        self._mtime: float | None = None
        self._lock = asyncio.Lock()
        #: Called with the document after every change of its revision (a save, or the file
        #: replaced from outside).
        self.on_change: list[Callable[[dict[str, Any]], None]] = []

    @property
    def path(self) -> Path | None:
        return self.directory / FILE_NAME if self.directory else None

    @property
    def writable(self) -> bool:
        return self.reason is None

    def storage(self) -> dict[str, Any]:
        return {"writable": self.writable, "reason": self.reason}

    def load(self) -> bool:
        """Reads the file when it changed on disk; True when the revision changed."""
        if self.directory is None:
            self.reason = NOT_CONFIGURED
            return False
        fs_type = self._fs_type(self.directory)
        if not self.directory.is_dir():
            self.reason = NOT_CONFIGURED
            log.warning("Tiles: directory %s does not exist", self.directory)
            return False
        path = self.directory / FILE_NAME
        try:
            mtime = path.stat().st_mtime if path.exists() else None
            if mtime is not None and mtime != self._mtime:
                document = self._parse(json.loads(path.read_text(encoding="utf-8")))
                self._mtime = mtime
                changed = document["revision"] != self.document["revision"] or document["tiles"] != self.document["tiles"]
                self.document = document
            else:
                changed = False
        except (OSError, ValueError) as exc:
            log.warning("Tiles: cannot read %s: %s", path, exc)
            self.reason = UNREADABLE
            return False
        if self._require_network_fs and not is_network_fs(fs_type):
            log.warning("Tiles: %s is on %s, not a network share; writes refused", self.directory, fs_type)
            self.reason = NOT_NETWORK
        else:
            self.reason = None
        if changed:
            self._notify()
        return changed

    @staticmethod
    def _parse(raw: Any) -> dict[str, Any]:
        if not isinstance(raw, dict) or not isinstance(raw.get("tiles"), list):
            raise ValueError("not a tiles document")
        tiles = TileList(revision=int(raw.get("revision") or 0), tiles=raw["tiles"])
        return {
            "version": SCHEMA_VERSION,
            "revision": tiles.revision,
            "updatedAt": raw.get("updatedAt"),
            "tiles": [t.model_dump() for t in tiles.tiles],
        }

    async def replace(self, body: TileList) -> dict[str, Any]:
        """The whole list replaced (edits, moves, import). Click counters of tiles that already
        exist stay the store's; new tiles keep the counter they bring (an imported export)."""
        async with self._lock:
            self.load()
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
            document = {
                "version": SCHEMA_VERSION,
                "revision": self.document["revision"] + 1,
                "updatedAt": iso(self._clock()),
                "tiles": tiles,
            }
            self._write(document, backup=True)
            self.document = document
        self._notify()
        return document

    async def click(self, tile_id: str) -> int:
        async with self._lock:
            self.load()
            if not self.writable:
                raise StoreUnavailable(self.reason or NOT_CONFIGURED)
            for tile in self.document["tiles"]:
                if tile["id"] == tile_id:
                    tile["clicks"] += 1
                    self._write(self.document, backup=False)
                    return tile["clicks"]
            raise UnknownTile(tile_id)

    def _write(self, document: dict[str, Any], backup: bool) -> None:
        assert self.directory is not None
        path = self.directory / FILE_NAME
        text = json.dumps(document, ensure_ascii=False, indent=1) + "\n"
        try:
            if backup and path.exists():
                self._backup(path)
            fd, tmp = tempfile.mkstemp(prefix=".tiles-", suffix=".tmp", dir=self.directory)
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as handle:
                    handle.write(text)
                    handle.flush()
                    os.fsync(handle.fileno())
                os.replace(tmp, path)
            except BaseException:
                Path(tmp).unlink(missing_ok=True)
                raise
            self._mtime = path.stat().st_mtime
        except OSError as exc:
            log.error("Tiles: cannot write %s: %s", path, exc)
            raise StoreUnavailable(WRITE_FAILED) from exc

    def _backup(self, path: Path) -> None:
        assert self.directory is not None
        folder = self.directory / BACKUP_DIR
        folder.mkdir(exist_ok=True)
        stamp = self._clock().astimezone(UTC).strftime("%Y%m%dT%H%M%S%fZ")
        (folder / f"tiles-{stamp}.json").write_bytes(path.read_bytes())
        old = sorted(folder.glob("tiles-*.json"))
        for stale in old[:-BACKUPS_KEPT]:
            stale.unlink(missing_ok=True)

    def _notify(self) -> None:
        for callback in self.on_change:
            callback(self.document)


async def check_url(client: httpx.AsyncClient, url: str) -> dict[str, Any]:
    """One reachability check with one retry: any answer below HTTP 500 is up; `ms` is the
    time to the response headers."""
    error = ""
    for attempt in range(2):
        started = time.monotonic()
        try:
            response = await client.get(url, timeout=CHECK_TIMEOUT_S, follow_redirects=False)
        except httpx.HTTPError as exc:
            error = describe_check_error(exc)
            if attempt == 0:
                await asyncio.sleep(RETRY_DELAY_S)
            continue
        ms = round((time.monotonic() - started) * 1000)
        return {"up": response.status_code < 500, "code": response.status_code, "ms": ms, "error": ""}
    return {"up": False, "code": 0, "ms": None, "error": error}


class TilesSource(Source):
    """Publishes the list and checks every tile with `check` set, every `period_s`, and the
    new or changed addresses as soon as the list changes."""

    name = "tiles"

    def __init__(
        self,
        store: TileStore,
        client: httpx.AsyncClient,
        period_s: float = 60.0,
        clock: Callable[[], datetime] = utc_now,
    ) -> None:
        super().__init__()
        self.store = store
        self._client = client
        self.period_s = period_s
        self._clock = clock
        self._semaphore = asyncio.Semaphore(CONCURRENCY)
        self._wake = asyncio.Event()
        self._running = False
        #: id -> {"url", "up", "code", "ms", "error", "since"}; `since` is when `up` last changed.
        self.checks: dict[str, dict[str, Any]] = {}
        self.state = IDLE
        self.updated_at: datetime | None = None
        self.rounds = 0
        self._round_lock = asyncio.Lock()
        self._round_at: float | None = None  # time.monotonic() of the last completed round
        store.on_change.append(self._on_change)

    def _on_change(self, document: dict[str, Any]) -> None:
        self.publish({"type": "data", "data": self._public(document)})
        if self._running:
            self._wake.set()

    def _public(self, document: dict[str, Any]) -> dict[str, Any]:
        return {**document, "storage": self.store.storage()}

    def _targets(self) -> dict[str, str]:
        return {t["id"]: t["url"] for t in self.store.document["tiles"] if t["check"]}

    async def run(self) -> None:
        self._running = True
        self._set_state(CONNECTING)
        try:
            full_at = 0.0
            while True:
                self._wake.clear()
                was_writable = self.store.writable
                self.store.load()
                if self.store.writable != was_writable:
                    self.publish({"type": "data", "data": self._public(self.store.document)})
                due = time.monotonic() - full_at >= self.period_s
                await self.check_round(full=due)
                if due:
                    full_at = time.monotonic()
                timeout = max(0.0, self.period_s - (time.monotonic() - full_at))
                try:
                    await asyncio.wait_for(self._wake.wait(), timeout)
                except TimeoutError:
                    pass
        finally:
            self._running = False

    async def latest(self) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
        """For readers without a subscription (the public view): the tiles and their checks.
        While the source runs it answers from its state; otherwise it re-reads the list and
        runs a full round when none completed within the period (one at a time)."""
        if not self._running:
            async with self._round_lock:
                if self._round_at is None or time.monotonic() - self._round_at > self.period_s:
                    self.store.load()
                    await self.check_round(full=True)
        return self.store.document["tiles"], self.checks

    async def check_round(self, full: bool = True) -> None:
        """Checks every target (`full`), or only those without a result for their address."""
        targets = self._targets()
        pending = {
            tile_id: url
            for tile_id, url in targets.items()
            if full or self.checks.get(tile_id, {}).get("url") != url
        }
        results = await asyncio.gather(*(self._one(url) for url in pending.values()))
        now = iso(self._clock())
        checks = {tile_id: result for tile_id, result in self.checks.items() if tile_id in targets}
        for tile_id, result in zip(pending, results):
            previous = checks.get(tile_id)
            same = previous is not None and previous["url"] == pending[tile_id] and previous["up"] == result["up"]
            since = previous["since"] if same else now
            checks[tile_id] = {"url": pending[tile_id], **result, "since": since}
        self.rounds += 1
        self.updated_at = self._clock()
        self._round_at = time.monotonic()
        if checks != self.checks:
            self.checks = checks
            self.publish(self._checks_event())
        self._set_state(LIVE, force=True)

    async def _one(self, url: str) -> dict[str, Any]:
        async with self._semaphore:
            return await check_url(self._client, url)

    def refresh(self) -> None:
        if self._running:
            self._wake.set()

    def _checks_event(self) -> Event:
        return {"type": "checks", "checks": self.checks}

    def _status_event(self) -> Event:
        return {
            "type": "status",
            "state": self.state,
            "error": None if self.store.writable else f"Tiles: storage {self.store.reason}",
            "updatedAt": iso(self.updated_at),
            "periodS": self.period_s,
        }

    def _set_state(self, state: str, force: bool = False) -> None:
        if state == self.state and not force:
            return
        self.state = state
        self.publish(self._status_event())

    def initial_events(self) -> list[Event]:
        return [
            self._status_event(),
            {"type": "data", "data": self._public(self.store.document)},
            self._checks_event(),
        ]

    def stopped(self) -> None:
        self._running = False
        self.state = IDLE

    def health(self) -> dict[str, Any]:
        return {
            "state": self.state,
            "error": self._status_event()["error"],
            "updatedAt": iso(self.updated_at),
            "periodS": self.period_s,
            "tiles": len(self.store.document["tiles"]),
            "storage": self.store.storage(),
        }

