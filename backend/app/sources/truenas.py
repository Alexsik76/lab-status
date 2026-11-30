"""TrueNAS storage pools for the Home page's TrueNAS tile (read-only).

One polling source, `truenas`. Each cycle opens a short JSON-RPC 2.0 WebSocket connection to
`{TRUENAS_URL}/api/current` (wss:// for https://), logs in with the API key of a read-only user
(`auth.login_ex`, mechanism `API_KEY_PLAIN`, with `TRUENAS_USER`; without a user name the older
`auth.login_with_api_key`), calls `pool.query` and closes. TrueNAS 25.x deprecates the REST API
and refuses it for such keys, hence the WebSocket. Published as
`{"pools": [{"name", "status", "healthy", "size", "allocated", "disks", "scrubAt"}]}` (sizes in
bytes; `disks` the leaf disks of the pool's topology; `scrubAt` the end of the last finished
scrub, ISO 8601 UTC; either may be null). The source is off
unless `TRUENAS_URL` and `TRUENAS_TOKEN` are set. TLS is not verified (a NAS often has a
self-signed certificate), like the other upstreams. Plain http:// is refused: TrueNAS revokes
an API key that was sent over an unencrypted connection.
"""

import asyncio
import json
import logging
import ssl
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any, Protocol

import websockets
from websockets.asyncio.client import connect as ws_connect

from ..stream.polling import PollingSource

log = logging.getLogger(__name__)
ws_log = logging.getLogger(__name__ + ".websocket")

TIMEOUT_S = 10.0
MAX_MESSAGE_BYTES = 4 * 1024 * 1024


class TrueNasError(Exception):
    pass


class Connection(Protocol):
    async def send(self, message: str) -> None: ...
    async def recv(self) -> str | bytes: ...
    async def close(self) -> None: ...


Connect = Callable[[str], Awaitable[Connection]]


def _insecure_context() -> ssl.SSLContext:
    context = ssl.create_default_context()
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE
    return context


async def default_connect(url: str) -> Connection:
    return await ws_connect(
        url, ssl=_insecure_context(), max_size=MAX_MESSAGE_BYTES, open_timeout=TIMEOUT_S, proxy=None, logger=ws_log
    )


def websocket_url(url: str) -> str:
    """`{TRUENAS_URL}/api/current` over wss://; a bare host name is taken as https://."""
    url = url.rstrip("/")
    if url.startswith("http://") or url.startswith("ws://"):
        raise TrueNasError("TRUENAS_URL must use https: TrueNAS revokes an API key sent over plain HTTP.")
    for prefix in ("https://", "wss://"):
        url = url.removeprefix(prefix)
    return f"wss://{url}/api/current"


def _number(value: Any) -> int | None:
    """Pool sizes are plain integers; some versions wrap them as `{"parsed": n}`."""
    if isinstance(value, dict):
        value = value.get("parsed")
    if isinstance(value, bool):
        return None
    return int(value) if isinstance(value, int | float) else None


def count_disks(topology: Any) -> int | None:
    """Leaf disks of a pool's `topology` (every vdev group: data, special, log, cache, spare...)."""
    if not isinstance(topology, dict):
        return None

    def leaves(node: Any) -> int:
        if not isinstance(node, dict):
            return 0
        children = node.get("children")
        if isinstance(children, list) and children:
            return sum(leaves(child) for child in children)
        return 1 if node.get("type") == "DISK" else 0

    return sum(leaves(vdev) for group in topology.values() if isinstance(group, list) for vdev in group)


def scrub_finished_at(scan: Any) -> str | None:
    """End of the last finished scrub (ISO 8601 UTC); `end_time` is `{"$date": ms}` over JSON-RPC."""
    if not isinstance(scan, dict) or scan.get("function") != "SCRUB" or scan.get("state") != "FINISHED":
        return None
    end = scan.get("end_time")
    if isinstance(end, dict):
        end = end.get("$date")
    if isinstance(end, bool) or not isinstance(end, int | float) or end <= 0:
        return None
    seconds = end / 1000 if end > 1e11 else end
    return datetime.fromtimestamp(seconds, UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def parse_pools(body: Any) -> list[dict[str, Any]]:
    if not isinstance(body, list):
        raise TrueNasError("TrueNAS returned an unexpected pool list.")
    pools = []
    for item in body:
        if not isinstance(item, dict) or not isinstance(item.get("name"), str):
            continue
        pools.append(
            {
                "name": item["name"],
                "status": item.get("status") if isinstance(item.get("status"), str) else None,
                "healthy": item.get("healthy") if isinstance(item.get("healthy"), bool) else None,
                "size": _number(item.get("size")),
                "allocated": _number(item.get("allocated")),
                "disks": count_disks(item.get("topology")),
                "scrubAt": scrub_finished_at(item.get("scan")),
            }
        )
    return pools


async def call(ws: Connection, request_id: int, method: str, params: list[Any]) -> Any:
    """One JSON-RPC call; notifications and other ids are skipped."""
    await ws.send(json.dumps({"jsonrpc": "2.0", "id": request_id, "method": method, "params": params}))
    while True:
        raw = await ws.recv()
        try:
            message = json.loads(raw)
        except ValueError as exc:
            raise TrueNasError("TrueNAS returned a message that is not valid JSON.") from exc
        if not isinstance(message, dict) or message.get("id") != request_id:
            continue
        if "error" in message:
            error = message["error"] if isinstance(message["error"], dict) else {}
            code = error.get("code")
            raise TrueNasError(f"TrueNAS refused {method}" + (f" (error {code})." if code is not None else "."))
        return message.get("result")


async def read_pools(ws: Connection, user: str, token: str) -> Any:
    if user:
        login = await call(
            ws, 1, "auth.login_ex", [{"mechanism": "API_KEY_PLAIN", "username": user, "api_key": token}]
        )
        ok = isinstance(login, dict) and login.get("response_type") == "SUCCESS"
    else:
        ok = await call(ws, 1, "auth.login_with_api_key", [token]) is True
    if not ok:
        raise TrueNasError("TrueNAS refused the API key.")
    return await call(ws, 2, "pool.query", [])


class TrueNasSource(PollingSource):
    def __init__(
        self, url: str, token: str, user: str = "", connect: Connect = default_connect, period_s: float = 300.0
    ) -> None:
        super().__init__("truenas", period_s)
        self._url = url
        self._token = token
        self._user = user
        self._connect = connect

    async def fetch(self) -> dict[str, Any]:
        url = websocket_url(self._url)
        async with asyncio.timeout(TIMEOUT_S):
            ws = await self._connect(url)
            try:
                body = await read_pools(ws, self._user, self._token)
            finally:
                await ws.close()
        return {"pools": parse_pools(body)}

    def describe_error(self, exc: Exception) -> str:
        if isinstance(exc, TrueNasError):
            message = str(exc)
        elif isinstance(exc, TimeoutError):
            message = f"TrueNAS did not respond within {TIMEOUT_S:.0f} s."
        elif isinstance(exc, websockets.InvalidStatus):
            message = f"TrueNAS responded with HTTP {exc.response.status_code}."
        elif isinstance(exc, websockets.ConnectionClosed):
            message = "TrueNAS closed the connection."
        elif isinstance(exc, (OSError, websockets.InvalidHandshake, websockets.InvalidURI)):
            message = "TrueNAS is unreachable."
        else:
            message = "TrueNAS could not be read."
        return message.replace(self._token, "***") if self._token else message
