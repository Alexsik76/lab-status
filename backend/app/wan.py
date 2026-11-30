"""The `wan` source: the router's external link for the Home page's link panel.

Read over the RouterOS API with the ARP mirror's connection settings (`ROUTEROS_*`). Unlike
the other sources it samples all the time, not only while a page is open, so that the hour's
graph is there when a page opens: the backend starts `run_forever()` itself, and the hub's
`run()` only waits. One API session is kept open between cycles (a new login every cycle
would fill the router's log) and reopened after a failure.

Every cycle (`WAN_PERIOD_S`, default 10 s), on that session:

- the WAN interface: `ROUTEROS_WAN_INTERFACE` when set, else the interface of the active
  default route (`/ip/route/print ?dst-address=0.0.0.0/0 ?active=true`: `immediate-gw` of
  RouterOS 7, `gateway-status` of RouterOS 6);
- `/interface/monitor-traffic =interface=<wan> =once=`: the current receive / send rate;
- `/interface/print ?name=<wan>`: `running` and `last-link-up-time`; with `/system/clock/print`
  (the router's own clock, so its time zone does not matter) the time the link came up;
- `/ping =address=<WAN_PING_HOST> =count=3`: the round-trip time and loss. Ping needs the
  `test` policy; a router that refuses it leaves the latency out (asked again every 10 min).

Published:

    {"running": bool | None, "rxBps": int | None, "txBps": int | None,
     "upSince": ISO 8601 | None, "rttMs": float | None, "loss": int | None,
     "history": [[epoch_s, rx_bps, tx_bps], ...]}

`history` holds one point per minute of the last hour (the averages of that minute's
samples; the current minute last). Errors start with "WAN: "; they never name the router's
address or the interface.
"""

import asyncio
import logging
import re
import time
from collections.abc import Awaitable, Callable
from datetime import datetime
from typing import Any

from .polling import PollingSource, iso, utc_now
from .routeros import RouterOsConnection, RouterOsError, describe

log = logging.getLogger(__name__)

Json = dict[str, Any]
Rows = list[dict[str, str]]

WAN_PERIOD_S = 10.0
ERROR_PREFIX = "WAN: "
COMMAND_TIMEOUT_S = 10.0
PING_COUNT = 3
#: Seconds before a refused ping (no `test` policy) is tried again.
PING_RETRY_S = 600.0
HISTORY_MINUTES = 60

_MONTHS = {m: i for i, m in enumerate(("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"), 1)}


def parse_router_datetime(date: str | None, clock: str | None = None) -> datetime | None:
    """A naive datetime from RouterOS text: `2026-11-18 08:12:01` (7.10+) or `nov/18/2026 08:12:01`
    (older), or a separate date and time as `/system/clock` gives them."""
    text = " ".join(part for part in ((date or "").strip(), (clock or "").strip()) if part)
    match = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2}):(\d{2})", text)
    if match:
        y, mo, d, h, mi, s = (int(g) for g in match.groups())
    else:
        match = re.fullmatch(r"([a-z]{3})/(\d{1,2})/(\d{4}) (\d{1,2}):(\d{2}):(\d{2})", text.lower())
        if not match or match.group(1) not in _MONTHS:
            return None
        mo = _MONTHS[match.group(1)]
        d, y, h, mi, s = (int(g) for g in match.groups()[1:])
    try:
        return datetime(y, mo, d, h, mi, s)
    except ValueError:
        return None


def parse_duration_ms(value: str | None) -> float | None:
    """RouterOS durations in milliseconds: `9ms`, `9ms456us`, `1s20ms`, `00:00:00.009`."""
    text = (value or "").strip()
    if not text:
        return None
    match = re.fullmatch(r"(\d+):(\d{2}):(\d{2}(?:\.\d+)?)", text)
    if match:
        h, m, s = match.groups()
        return (int(h) * 3600 + int(m) * 60 + float(s)) * 1000
    units = {"w": 604_800_000, "d": 86_400_000, "h": 3_600_000, "m": 60_000, "s": 1000, "ms": 1, "us": 0.001}
    parts = re.findall(r"(\d+(?:\.\d+)?)(ms|us|w|d|h|m|s)", text)
    if not parts or "".join(n + u for n, u in parts) != text:
        return None
    return sum(float(n) * units[u] for n, u in parts)


def _int(value: str | None) -> int | None:
    match = re.fullmatch(r"\s*(\d+)\s*", value or "")
    return int(match.group(1)) if match else None


def route_interface(row: dict[str, str]) -> str | None:
    """The outgoing interface of a default route row (RouterOS 7 or 6)."""
    gw = row.get("immediate-gw", "")
    if gw:
        return gw.rpartition("%")[2] if "%" in gw else (gw if not re.fullmatch(r"[\d.:a-fA-F]+", gw) else None)
    status = row.get("gateway-status", "")
    match = re.search(r"via\s+(\S+)", status)
    if match:
        return match.group(1)
    gateway = row.get("gateway", "")
    return gateway if gateway and not re.fullmatch(r"[\d.:a-fA-F,]+", gateway) else None


def parse_ping(rows: Rows) -> tuple[float | None, int | None]:
    """Average round-trip time (ms) and loss (%) from `/ping` replies."""
    if not rows:
        return None, None
    last = rows[-1]
    rtt = parse_duration_ms(last.get("avg-rtt"))
    if rtt is None:
        times = [t for t in (parse_duration_ms(r.get("time")) for r in rows) if t is not None]
        rtt = sum(times) / len(times) if times else None
    loss = _int((last.get("packet-loss") or "").rstrip("%"))
    if loss is None:
        sent, received = _int(last.get("sent")), _int(last.get("received"))
        loss = round(100 * (sent - received) / sent) if sent and received is not None else None
    return (round(rtt, 1) if rtt is not None else None), loss


class History:
    """Per-minute averages of the rate samples for the last hour."""

    def __init__(self, minutes: int = HISTORY_MINUTES) -> None:
        self._minutes = minutes
        #: minute (epoch // 60) -> [rx sum, tx sum, samples]
        self._buckets: dict[int, list[float]] = {}

    def add(self, epoch_s: float, rx: int, tx: int) -> None:
        minute = int(epoch_s // 60)
        bucket = self._buckets.setdefault(minute, [0.0, 0.0, 0])
        bucket[0] += rx
        bucket[1] += tx
        bucket[2] += 1
        for old in [m for m in self._buckets if m <= minute - self._minutes]:
            del self._buckets[old]

    def points(self) -> list[list[int]]:
        return [
            [minute * 60, round(rx / n), round(tx / n)]
            for minute, (rx, tx, n) in sorted(self._buckets.items())
        ]


async def command(conn: RouterOsConnection, words: list[str], tag: str) -> Rows:
    """One command on a shared session; its `!re` rows until `!done`. A `!trap` raises."""
    conn.send([*words, f".tag={tag}"])
    rows: Rows = []
    trap: str | None = None
    async for reply in conn.replies():
        if reply.tag != tag:
            continue
        if reply.word == "!re":
            rows.append(dict(reply.attrs))
        elif reply.word == "!trap":
            trap = reply.attrs.get("message", "trap")
        elif reply.word == "!fatal":
            raise RouterOsError("the router closed the session", reply.attrs.get("message"))
        elif reply.word == "!done":
            break
    if trap is not None:
        raise RouterOsError(f"the router refused {words[0]}", trap)
    return rows


class WanSource(PollingSource):
    def __init__(
        self,
        connect: Callable[[], Awaitable[RouterOsConnection]],
        interface: str = "",
        ping_host: str = "1.1.1.1",
        period_s: float = WAN_PERIOD_S,
        clock: Callable[[], datetime] = utc_now,
        monotonic: Callable[[], float] = time.monotonic,
    ) -> None:
        super().__init__("wan", period_s, clock)
        self._connect = connect
        self._interface = interface.strip()
        self._ping_host = ping_host.strip()
        self._monotonic = monotonic
        self._conn: RouterOsConnection | None = None
        self._tags = 0
        self._ping_refused_at: float | None = None
        self.history = History()

    # The hub's task only waits: sampling runs all the time from run_forever().
    async def run(self) -> None:
        await asyncio.Event().wait()

    def stopped(self) -> None:
        pass

    async def run_forever(self) -> None:
        try:
            await super().run()
        finally:
            await self._drop()

    async def _drop(self) -> None:
        conn, self._conn = self._conn, None
        if conn is not None:
            await conn.close()

    async def _command(self, words: list[str]) -> Rows:
        assert self._conn is not None
        self._tags += 1
        return await asyncio.wait_for(command(self._conn, words, f"w{self._tags}"), COMMAND_TIMEOUT_S)

    async def _wan_interface(self) -> str:
        if self._interface:
            return self._interface
        rows = await self._command(["/ip/route/print", "?dst-address=0.0.0.0/0", "?active=true"])
        for row in rows:
            name = route_interface(row)
            if name:
                return name
        raise RouterOsError("no active default route", None)

    async def _ping(self) -> tuple[float | None, int | None]:
        if not self._ping_host:
            return None, None
        now = self._monotonic()
        if self._ping_refused_at is not None and now - self._ping_refused_at < PING_RETRY_S:
            return None, None
        try:
            rows = await self._command(["/ping", f"=address={self._ping_host}", f"=count={PING_COUNT}"])
        except RouterOsError as exc:
            if "refused" not in str(exc):
                raise
            log.info("WAN: ping refused by the router (needs the test policy): %s", exc.detail)
            self._ping_refused_at = now
            return None, None
        self._ping_refused_at = None
        return parse_ping(rows)

    async def fetch(self) -> Json:
        try:
            if self._conn is None:
                self._conn = await self._connect()
            name = await self._wan_interface()
            traffic = await self._command(["/interface/monitor-traffic", f"=interface={name}", "=once="])
            interfaces = await self._command(["/interface/print", f"?name={name}"])
            clock = await self._command(["/system/clock/print"])
            rtt, loss = await self._ping()
        except BaseException:
            await self._drop()
            raise
        if not interfaces:
            raise RouterOsError("the WAN interface does not exist", None)
        iface = interfaces[0]
        running = iface.get("running") == "true" if "running" in iface else None
        rate = traffic[0] if traffic else {}
        rx = _int(rate.get("rx-bits-per-second"))
        tx = _int(rate.get("tx-bits-per-second"))
        now = self._clock()
        if rx is not None and tx is not None:
            self.history.add(now.timestamp(), rx, tx)
        up_since = None
        link_up = parse_router_datetime(iface.get("last-link-up-time"))
        router_now = parse_router_datetime(clock[0].get("date"), clock[0].get("time")) if clock else None
        if running and link_up and router_now and router_now >= link_up:
            up_since = iso(now - (router_now - link_up))
        return {
            "running": running,
            "rxBps": rx,
            "txBps": tx,
            "upSince": up_since,
            "rttMs": rtt,
            "loss": loss,
            "history": self.history.points(),
        }

    def describe_error(self, exc: Exception) -> str:
        if isinstance(exc, TimeoutError):
            return f"{ERROR_PREFIX}the router did not answer in time."
        return ERROR_PREFIX + describe(exc)

    def error_detail(self, exc: Exception) -> str | None:
        return getattr(exc, "detail", None) or (None if isinstance(exc, RouterOsError) else repr(exc))

