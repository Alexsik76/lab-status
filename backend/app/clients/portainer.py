"""Portainer's API: the environments, their Docker containers and Docker event streams."""

import json
import logging
from collections.abc import AsyncIterator
from typing import Any

import httpx

from ..config import Portainer

log = logging.getLogger(__name__)

Json = dict[str, Any]

REQUEST_TIMEOUT_S = 10.0
#: Portainer environment types served by the Docker API: local Docker, agent, edge agent.
DOCKER_TYPES = frozenset({1, 2, 4})


class PortainerError(Exception):
    pass


def describe(exc: BaseException) -> str:
    if isinstance(exc, PortainerError):
        return str(exc)
    if isinstance(exc, httpx.TimeoutException):
        return "Portainer did not respond in time."
    if isinstance(exc, httpx.HTTPStatusError):
        r = exc.response
        return f"Portainer responded with HTTP {r.status_code} {r.reason_phrase}.".replace(" .", ".")
    if isinstance(exc, httpx.HTTPError):
        return "Portainer is unreachable."
    log.warning("Portainer: unexpected failure: %r", exc)
    return f"Portainer returned an unexpected response ({type(exc).__name__})."


class PortainerClient:
    def __init__(self, settings: Portainer, client: httpx.AsyncClient) -> None:
        self._base = settings.url
        self._headers = {"X-API-Key": settings.token, "Accept": "application/json"}
        self._client = client

    async def _get(self, path: str, params: dict[str, str] | None = None) -> Any:
        response = await self._client.get(
            f"{self._base}/api/{path}", params=params, headers=self._headers, timeout=REQUEST_TIMEOUT_S
        )
        response.raise_for_status()
        return response.json()

    async def endpoints(self) -> list[Json]:
        body = await self._get("endpoints")
        if not isinstance(body, list):
            raise PortainerError("Portainer returned an unexpected environment list.")
        return body

    async def containers(self, endpoint_id: int, container_id: str | None = None) -> list[Json]:
        params = {"all": "1"}
        if container_id is not None:
            params["filters"] = json.dumps({"id": [container_id]})
        body = await self._get(f"endpoints/{endpoint_id}/docker/containers/json", params)
        if not isinstance(body, list):
            raise PortainerError("Portainer returned an unexpected container list.")
        return body

    async def events(self, endpoint_id: int) -> AsyncIterator[Json]:
        """Docker container events, one JSON object per line, until the stream ends."""
        # Type only: an action filter makes the stream too quiet for Portainer's buffering (see
        # app/sources/containers.py). No compression either, so no layer adds a buffer of its own.
        params = {"filters": json.dumps({"type": ["container"]})}
        headers = {**self._headers, "Accept-Encoding": "identity"}
        timeout = httpx.Timeout(REQUEST_TIMEOUT_S, read=None)
        async with self._client.stream(
            "GET", f"{self._base}/api/endpoints/{endpoint_id}/docker/events",
            params=params, headers=headers, timeout=timeout,
        ) as response:
            response.raise_for_status()
            async for line in response.aiter_lines():
                line = line.strip()
                if line:
                    try:
                        yield json.loads(line)
                    except ValueError:
                        log.warning("Ignoring a malformed Docker event line: %.100s", line)
