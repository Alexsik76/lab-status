"""The public page's live relay: one outgoing WebSocket from home to the Cloudflare service.

The public page is served by Cloudflare, not from home. Home keeps a single connection to the
service's home endpoint (`RELAY_URL`, authenticated with `RELAY_KEY` as a bearer token) and
sends it the public document (the same allow-list as `GET /api/public`, app/public/document.py); the
service keeps the latest one and fans it out to every visitor. However many visitors (or bots)
there are, home sends one document stream, at most once per `RELAY_PERIOD_S`.

The service tells home how many visitors are connected. With none, the relay holds no
subscription to the stream hub, so its sources stop as they do when no page is open; with
one or more, it subscribes like one open page. Messages (JSON text frames):

- service -> home: `{"type": "viewers", "count": n}`;
- home -> service: `{"type": "doc", "doc": {...}, "sentAt": iso}` when the document changed
  (checked after any hub event, at most once per period), and `{"type": "alive", "sentAt": iso}`
  after `HEARTBEAT_S` without a document while visitors are connected, so their pages can tell
  a quiet home from a lost one.

Nothing the service sends is trusted beyond the viewer count; any other message is ignored.
"""

import asyncio
import json
import logging
import time
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any, Protocol

from websockets.asyncio.client import connect as ws_connect

from ..stream.hub import Message, StreamHub

log = logging.getLogger(__name__)

#: Without a document for this long (visitors connected), home sends `alive`.
HEARTBEAT_S = 10.0
#: Reconnect backoff after a failed or lost connection.
RETRY_INITIAL_S = 1.0
RETRY_MAX_S = 60.0
#: The largest message accepted from the service (only viewer counts are expected).
MAX_INCOMING = 4096


class Connection(Protocol):
    async def send(self, message: str) -> None: ...
    async def recv(self) -> str | bytes: ...
    async def close(self) -> None: ...


Connect = Callable[[], Awaitable[Connection]]
BuildDocument = Callable[[], Awaitable[dict[str, Any]]]


def _now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def parse_viewers(raw: str | bytes) -> int | None:
    """The viewer count from a service message, or None for anything else."""
    if isinstance(raw, bytes) or len(raw) > MAX_INCOMING:
        return None
    try:
        message = json.loads(raw)
    except ValueError:
        return None
    if not isinstance(message, dict) or message.get("type") != "viewers":
        return None
    count = message.get("count")
    if isinstance(count, bool) or not isinstance(count, int) or count < 0:
        return None
    return count


class PublicRelay:
    def __init__(
        self,
        connect: Connect,
        hub: StreamHub,
        build_document: BuildDocument,
        period_s: float = 1.0,
        heartbeat_s: float = HEARTBEAT_S,
        retry_initial_s: float = RETRY_INITIAL_S,
        retry_max_s: float = RETRY_MAX_S,
    ) -> None:
        self._connect = connect
        self._hub = hub
        self._build = build_document
        self._period_s = period_s
        self._heartbeat_s = heartbeat_s
        self._retry_initial_s = retry_initial_s
        self._retry_max_s = retry_max_s
        self._queue: asyncio.Queue[Message] | None = None
        self.viewers = 0
        self.connected = False

    # ---- the hub subscription follows the viewer count ----

    def _follow(self, viewers: int) -> None:
        self.viewers = viewers
        if viewers > 0 and self._queue is None:
            self._queue = self._hub.subscribe()
        elif viewers == 0 and self._queue is not None:
            self._hub.unsubscribe(self._queue)
            self._queue = None

    def health(self) -> dict[str, Any]:
        return {"connected": self.connected, "viewers": self.viewers, "subscribed": self._queue is not None}

    # ---- one connection ----

    async def _session(self, ws: Connection) -> None:
        changed = asyncio.Event()
        viewers_changed = asyncio.Event()

        async def read() -> None:
            while True:
                count = parse_viewers(await ws.recv())
                if count is not None:
                    self._follow(count)
                    viewers_changed.set()
                    if count > 0:
                        changed.set()  # a new visitor gets the current document at once

        async def drain() -> None:
            # Any hub event may change the document; the queue is consumed only as a trigger.
            while True:
                queue = self._queue
                if queue is None:
                    viewers_changed.clear()
                    await viewers_changed.wait()
                    continue
                try:
                    await asyncio.wait_for(queue.get(), 1.0)
                    changed.set()
                except TimeoutError:
                    pass

        async def send() -> None:
            last_payload: str | None = None
            last_sent = 0.0
            while True:
                try:
                    await asyncio.wait_for(changed.wait(), self._heartbeat_s)
                except TimeoutError:
                    if self.viewers > 0:
                        await ws.send(json.dumps({"type": "alive", "sentAt": _now_iso()}))
                        last_sent = time.monotonic()
                    continue
                wait = self._period_s - (time.monotonic() - last_sent)
                if wait > 0:
                    await asyncio.sleep(wait)
                changed.clear()
                if self.viewers == 0:
                    continue
                try:
                    document = await self._build()
                except Exception as exc:  # noqa: BLE001 - try again on the next change.
                    log.warning("relay: cannot build the document (%s)", type(exc).__name__)
                    continue
                payload = json.dumps(document, separators=(",", ":"), sort_keys=True)
                if payload == last_payload:
                    continue
                last_payload = payload
                await ws.send(f'{{"type":"doc","sentAt":"{_now_iso()}","doc":{payload}}}')
                last_sent = time.monotonic()

        tasks = [asyncio.create_task(t()) for t in (read, drain, send)]
        try:
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_EXCEPTION)
            for task in done:
                task.result()
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)

    async def run(self) -> None:
        """Keeps the connection up until cancelled; reconnects with backoff."""
        delay = self._retry_initial_s
        while True:
            try:
                ws = await self._connect()
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 - the service may be down; retry.
                log.warning("relay: cannot connect (%s)", type(exc).__name__)
            else:
                self.connected = True
                delay = self._retry_initial_s
                log.info("relay: connected")
                try:
                    await self._session(ws)
                except asyncio.CancelledError:
                    raise
                except Exception as exc:  # noqa: BLE001
                    log.warning("relay: connection lost (%s)", type(exc).__name__)
                finally:
                    self.connected = False
                    self._follow(0)
                    try:
                        await ws.close()
                    except Exception:  # noqa: BLE001
                        pass
            await asyncio.sleep(delay)
            delay = min(delay * 2, self._retry_max_s)


def websocket_connect(url: str, key: str) -> Connect:
    """The real connection: wss with the key as a bearer token, protocol pings every 20 s."""

    async def connect() -> Connection:
        return await ws_connect(
            url,
            additional_headers={"Authorization": f"Bearer {key}"},
            max_size=MAX_INCOMING,
            ping_interval=20,
            ping_timeout=20,
            open_timeout=10,
        )

    return connect
