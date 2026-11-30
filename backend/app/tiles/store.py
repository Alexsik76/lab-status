"""The tile list in one JSON file on a network share.

The list lives in `tiles.json` in `TILES_DIR`, meant to be a network share mounted into the
container (not a Docker volume: losing the stack must not lose the list). Every change is
written to a temporary file and moved into place; the version it replaces is kept in
`backups/` (the latest `BACKUPS_KEPT`). Clicks are counted in the same file but change neither
the revision nor the stream: they are kept for a later ordering by use.
"""

import asyncio
import json
import logging
import os
import tempfile
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from ..stream.polling import iso, utc_now
from .models import TileList

log = logging.getLogger(__name__)

FILE_NAME = "tiles.json"
BACKUP_DIR = "backups"
BACKUPS_KEPT = 20
SCHEMA_VERSION = 1

#: File systems accepted as a network share (from /proc/self/mountinfo); `fuse.*` too.
NETWORK_FS = frozenset({"nfs", "nfs4", "cifs", "smb3", "smbfs", "9p", "ceph", "glusterfs", "virtiofs"})

#: Why the store cannot be written (the page explains each).
NOT_CONFIGURED, NOT_NETWORK, UNREADABLE, WRITE_FAILED = "not_configured", "not_network", "unreadable", "write_failed"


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
