import httpx
import pytest

from app.truenas import TrueNasSource, parse_pools

POOLS = [
    {"name": "tank", "status": "ONLINE", "healthy": True, "size": 7000, "allocated": 4500, "topology": {}},
    {"name": "fast", "status": "DEGRADED", "healthy": False, "size": {"parsed": 1000}, "allocated": {"parsed": 100}},
    {"id": 3},
]


def source(handler) -> TrueNasSource:
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return TrueNasSource("https://nas.example.test/", "key", client)


def test_parses_pools_and_wrapped_numbers() -> None:
    assert parse_pools(POOLS) == [
        {"name": "tank", "status": "ONLINE", "healthy": True, "size": 7000, "allocated": 4500},
        {"name": "fast", "status": "DEGRADED", "healthy": False, "size": 1000, "allocated": 100},
    ]


async def test_reads_pools_with_the_api_key() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json=POOLS)

    s = source(handler)
    events: list[dict] = []
    s.attach(events.append)
    await s.cycle()
    assert str(seen[0].url) == "https://nas.example.test/api/v2.0/pool"
    assert seen[0].headers["Authorization"] == "Bearer key"
    assert events[0] == {"type": "data", "data": {"pools": parse_pools(POOLS)}}
    assert s.state == "live"


@pytest.mark.parametrize(
    "answer, message",
    [
        (httpx.Response(401), "TrueNAS refused the API key."),
        (httpx.Response(500), "TrueNAS responded with HTTP 500."),
        (httpx.Response(200, json={"not": "a list"}), "TrueNAS returned an unexpected pool list."),
        (httpx.ConnectError("refused to 192.0.2.9"), "TrueNAS is unreachable."),
    ],
)
async def test_reports_short_errors_without_addresses(answer, message: str) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if isinstance(answer, Exception):
            raise answer
        return answer

    s = source(handler)
    await s.cycle()
    assert s.state == "error" and s.error == message
