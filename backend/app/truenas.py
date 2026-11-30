"""TrueNAS storage pools for the Home page's TrueNAS tile (read-only).

One polling source, `truenas`: `GET /api/v2.0/pool` with an API key of a read-only user,
published as `{"pools": [{"name", "status", "healthy", "size", "allocated"}]}` (bytes). The
source is off unless `TRUENAS_URL` and `TRUENAS_TOKEN` are set. TLS is not verified (a NAS
often has a self-signed certificate), like the other upstreams.
"""

import logging
from typing import Any

import httpx

from .polling import PollingSource

log = logging.getLogger(__name__)

TIMEOUT_S = 10.0


class TrueNasError(Exception):
    pass


def _number(value: Any) -> int | None:
    """Pool sizes are plain integers; some versions wrap them as `{"parsed": n}`."""
    if isinstance(value, dict):
        value = value.get("parsed")
    if isinstance(value, bool):
        return None
    return int(value) if isinstance(value, int | float) else None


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
            }
        )
    return pools


class TrueNasSource(PollingSource):
    def __init__(self, url: str, token: str, client: httpx.AsyncClient, period_s: float = 300.0) -> None:
        super().__init__("truenas", period_s)
        self._url = url.rstrip("/")
        self._headers = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
        self._client = client

    async def fetch(self) -> dict[str, Any]:
        try:
            response = await self._client.get(f"{self._url}/api/v2.0/pool", headers=self._headers, timeout=TIMEOUT_S)
        except httpx.TimeoutException as exc:
            raise TrueNasError(f"TrueNAS did not respond within {TIMEOUT_S:.0f} s.") from exc
        except httpx.HTTPError as exc:
            raise TrueNasError("TrueNAS is unreachable.") from exc
        if response.status_code in (401, 403):
            raise TrueNasError("TrueNAS refused the API key.")
        if response.is_error:
            raise TrueNasError(f"TrueNAS responded with HTTP {response.status_code}.")
        try:
            body = response.json()
        except ValueError as exc:
            raise TrueNasError("TrueNAS returned a response that is not valid JSON.") from exc
        return {"pools": parse_pools(body)}

    def describe_error(self, exc: Exception) -> str:
        return str(exc) if isinstance(exc, TrueNasError) else "TrueNAS could not be read."
