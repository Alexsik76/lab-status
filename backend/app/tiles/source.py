"""The `tiles` stream source: publishes the list (`{"type": "data", "data": document}`) whenever
its revision changes, the results of the reachability checks
(`{"type": "checks", "checks": {id: result}}`) whenever they change, and a status event like
the polling sources'."""

import asyncio
import logging
import time
from collections.abc import Callable
from datetime import datetime
from typing import Any

import httpx

from ..sources.checks import describe_check_error
from ..stream.hub import Event, Source
from ..stream.polling import CONNECTING, IDLE, LIVE, iso, utc_now
from .store import TileStore

log = logging.getLogger(__name__)

CHECK_TIMEOUT_S = 3.0
RETRY_DELAY_S = 2.0
CONCURRENCY = 8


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
        #: id -> {"url", "up", "code", "ms", "error", "since"[, "public": the same for the
        #: internet address]}; `since` is when `up` last changed.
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

    def _targets(self) -> dict[tuple[str, str], str]:
        """(tile id, `url` | `public`) -> address: every checked tile's address, and its
        internet address when it has one."""
        targets: dict[tuple[str, str], str] = {}
        for t in self.store.document["tiles"]:
            if t["check"]:
                targets[(t["id"], "url")] = t["url"]
                if t.get("publicUrl"):
                    targets[(t["id"], "public")] = t["publicUrl"]
        return targets

    async def run(self) -> None:
        self._running = True
        self._set_state(CONNECTING)
        try:
            full_at = 0.0
            while True:
                self._wake.clear()
                was_writable = self.store.writable
                await self.store.load()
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
                    await self.store.load()
                    await self.check_round(full=True)
        return self.store.document["tiles"], self.checks

    async def check_round(self, full: bool = True) -> None:
        """Checks every target (`full`), or only those without a result for their address.
        A tile's result is that of its address, with the result of its internet address under
        `public` when it has one."""
        targets = self._targets()
        previous = self._flat(self.checks)
        pending = {
            key: url for key, url in targets.items() if full or previous.get(key, {}).get("url") != url
        }
        results = await asyncio.gather(*(self._one(url) for url in pending.values()))
        now = iso(self._clock())
        flat = {key: result for key, result in previous.items() if key in targets}
        for key, result in zip(pending, results):
            before = flat.get(key)
            same = before is not None and before["url"] == pending[key] and before["up"] == result["up"]
            flat[key] = {"url": pending[key], **result, "since": before["since"] if same else now}
        checks: dict[str, dict[str, Any]] = {}
        for (tile_id, kind), result in flat.items():
            if kind == "url":
                checks[tile_id] = dict(result)
        for (tile_id, kind), result in flat.items():
            if kind == "public" and tile_id in checks:
                checks[tile_id]["public"] = result
        self.rounds += 1
        self.updated_at = self._clock()
        self._round_at = time.monotonic()
        if checks != self.checks:
            self.checks = checks
            self.publish(self._checks_event())
        self._set_state(LIVE, force=True)

    @staticmethod
    def _flat(checks: dict[str, dict[str, Any]]) -> dict[tuple[str, str], dict[str, Any]]:
        flat: dict[tuple[str, str], dict[str, Any]] = {}
        for tile_id, result in checks.items():
            flat[(tile_id, "url")] = {k: v for k, v in result.items() if k != "public"}
            if "public" in result:
                flat[(tile_id, "public")] = result["public"]
        return flat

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
        self.store.flush_soon()

    def health(self) -> dict[str, Any]:
        return {
            "state": self.state,
            "error": self._status_event()["error"],
            "updatedAt": iso(self.updated_at),
            "periodS": self.period_s,
            "tiles": len(self.store.document["tiles"]),
            "storage": self.store.storage(),
        }
