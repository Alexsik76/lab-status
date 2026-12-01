"""Where the tile list is kept: one JSON file in a directory on a network share, or in Google
Drive (drive.py). Both answer `read` with the text when it changed since the marker the store
last saw, and `write` with the new marker."""

import asyncio
import logging
import os
import tempfile
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Protocol

from ..stream.polling import utc_now

log = logging.getLogger(__name__)

FILE_NAME = "tiles.json"
BACKUP_DIR = "backups"
BACKUPS_KEPT = 20

#: File systems accepted as a network share (from /proc/self/mountinfo); `fuse.*` too.
NETWORK_FS = frozenset({"nfs", "nfs4", "cifs", "smb3", "smbfs", "9p", "ceph", "glusterfs", "virtiofs"})

#: Why the list cannot be written (the page explains each).
NOT_CONFIGURED, NOT_NETWORK, UNREADABLE, WRITE_FAILED = "not_configured", "not_network", "unreadable", "write_failed"
UNREACHABLE, AUTH_FAILED = "unreachable", "auth_failed"


class StorageError(Exception):
    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True)
class Snapshot:
    #: The file's text when it changed since the marker given to `read`; None when unchanged or
    #: when there is no file yet.
    text: str | None
    marker: object
    #: Why writes are refused (None: writable).
    reason: str | None = None


class Storage(Protocol):
    #: Clicks are kept in memory and written with the next read (each write is a request).
    batch_clicks: bool

    async def read(self, known: object) -> Snapshot: ...

    async def write(self, text: str, backup: bool) -> object: ...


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


def write_atomically(path: Path, text: str) -> None:
    fd, tmp = tempfile.mkstemp(prefix=".tiles-", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


class FileStorage:
    """`tiles.json` in a directory meant to be a network share mounted into the container (not a
    Docker volume: losing the stack must not lose the list). Writes go to a temporary file moved
    into place; the version a save replaces is kept in `backups/` (the latest `BACKUPS_KEPT`).
    The marker is the file's modification time."""

    batch_clicks = False

    def __init__(
        self,
        directory: str | Path,
        require_network_fs: bool = True,
        clock: Callable[[], datetime] = utc_now,
        fs_type: Callable[[Path], str | None] = filesystem_type,
    ) -> None:
        self.directory = Path(directory)
        self._require_network_fs = require_network_fs
        self._clock = clock
        self._fs_type = fs_type

    @property
    def path(self) -> Path:
        return self.directory / FILE_NAME

    async def read(self, known: object) -> Snapshot:
        return await asyncio.to_thread(self._read, known)

    def _read(self, known: object) -> Snapshot:
        if not self.directory.is_dir():
            log.warning("Tiles: directory %s does not exist", self.directory)
            raise StorageError(NOT_CONFIGURED)
        try:
            mtime = self.path.stat().st_mtime if self.path.exists() else None
            text = self.path.read_text(encoding="utf-8") if mtime is not None and mtime != known else None
        except OSError as exc:
            log.warning("Tiles: cannot read %s: %s", self.path, exc)
            raise StorageError(UNREADABLE) from exc
        fs_type = self._fs_type(self.directory)
        reason = None
        if self._require_network_fs and not is_network_fs(fs_type):
            log.warning("Tiles: %s is on %s, not a network share; writes refused", self.directory, fs_type)
            reason = NOT_NETWORK
        return Snapshot(text, mtime, reason)

    async def write(self, text: str, backup: bool) -> object:
        return await asyncio.to_thread(self._write, text, backup)

    def _write(self, text: str, backup: bool) -> object:
        try:
            if backup and self.path.exists():
                self._backup()
            write_atomically(self.path, text)
            return self.path.stat().st_mtime
        except OSError as exc:
            log.error("Tiles: cannot write %s: %s", self.path, exc)
            raise StorageError(WRITE_FAILED) from exc

    def _backup(self) -> None:
        folder = self.directory / BACKUP_DIR
        folder.mkdir(exist_ok=True)
        stamp = self._clock().astimezone(UTC).strftime("%Y%m%dT%H%M%S%fZ")
        (folder / f"tiles-{stamp}.json").write_bytes(self.path.read_bytes())
        old = sorted(folder.glob("tiles-*.json"))
        for stale in old[:-BACKUPS_KEPT]:
            stale.unlink(missing_ok=True)
