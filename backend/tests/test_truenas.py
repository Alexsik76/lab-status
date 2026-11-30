import json

import pytest

from app.sources.truenas import TrueNasError, TrueNasSource, parse_pools, websocket_url

POOLS = [
    {"name": "tank", "status": "ONLINE", "healthy": True, "size": 7000, "allocated": 4500, "topology": {}},
    {"name": "fast", "status": "DEGRADED", "healthy": False, "size": {"parsed": 1000}, "allocated": {"parsed": 100}},
    {"id": 3},
]


class FakeWs:
    """Answers JSON-RPC requests from a method -> reply table."""

    def __init__(self, replies: dict) -> None:
        self.replies = replies
        self.sent: list[dict] = []
        self.queue: list[str] = []
        self.closed = False

    async def send(self, message: str) -> None:
        request = json.loads(message)
        self.sent.append(request)
        reply = self.replies[request["method"]]
        self.queue.append(json.dumps({"method": "collection_update", "params": {}}))  # a notification
        self.queue.append(json.dumps({"jsonrpc": "2.0", "id": request["id"], **reply}))

    async def recv(self) -> str:
        return self.queue.pop(0)

    async def close(self) -> None:
        self.closed = True


def source(ws: FakeWs, user: str = "dash", url: str = "https://nas.example.test/") -> tuple[TrueNasSource, list[str]]:
    urls: list[str] = []

    async def connect(u: str) -> FakeWs:
        urls.append(u)
        return ws

    return TrueNasSource(url, "secret-key", user, connect=connect), urls


SUCCESS = {"result": {"response_type": "SUCCESS"}}


def test_parses_pools_and_wrapped_numbers() -> None:
    assert parse_pools(POOLS) == [
        {"name": "tank", "status": "ONLINE", "healthy": True, "size": 7000, "allocated": 4500, "disks": 0, "scrubAt": None},
        {"name": "fast", "status": "DEGRADED", "healthy": False, "size": 1000, "allocated": 100, "disks": None, "scrubAt": None},
    ]


def test_counts_disks_and_reads_the_last_scrub() -> None:
    topology = {
        "data": [
            {"type": "MIRROR", "children": [{"type": "DISK", "children": []}, {"type": "DISK", "children": []}]},
            {"type": "DISK", "children": []},
        ],
        "cache": [{"type": "DISK", "children": []}],
        "log": [],
    }
    scan = {"function": "SCRUB", "state": "FINISHED", "end_time": {"$date": 1767960000000}}
    [pool] = parse_pools([{"name": "tank", "topology": topology, "scan": scan}])
    assert pool["disks"] == 4
    assert pool["scrubAt"] == "2026-01-09T12:00:00Z"
    [running] = parse_pools([{"name": "tank", "scan": {**scan, "state": "SCANNING"}}])
    assert running["scrubAt"] is None


def test_websocket_url() -> None:
    assert websocket_url("https://nas.example.test/") == "wss://nas.example.test/api/current"
    assert websocket_url("nas.example.test") == "wss://nas.example.test/api/current"
    with pytest.raises(TrueNasError):
        websocket_url("http://nas.example.test")


async def test_logs_in_with_the_key_and_reads_pools() -> None:
    ws = FakeWs({"auth.login_ex": SUCCESS, "pool.query": {"result": POOLS}})
    s, urls = source(ws)
    events: list[dict] = []
    s.attach(events.append)
    await s.cycle()
    assert urls == ["wss://nas.example.test/api/current"]
    assert ws.sent[0]["method"] == "auth.login_ex"
    assert ws.sent[0]["params"] == [{"mechanism": "API_KEY_PLAIN", "username": "dash", "api_key": "secret-key"}]
    assert ws.sent[1]["method"] == "pool.query"
    assert ws.closed
    assert events[0] == {"type": "data", "data": {"pools": parse_pools(POOLS)}}
    assert s.state == "live"


async def test_without_a_user_uses_the_older_login() -> None:
    ws = FakeWs({"auth.login_with_api_key": {"result": True}, "pool.query": {"result": []}})
    s, _ = source(ws, user="")
    await s.cycle()
    assert ws.sent[0] == {"jsonrpc": "2.0", "id": 1, "method": "auth.login_with_api_key", "params": ["secret-key"]}
    assert s.data == {"pools": []}


@pytest.mark.parametrize(
    ("replies", "error"),
    [
        ({"auth.login_ex": {"result": {"response_type": "AUTH_ERR"}}}, "TrueNAS refused the API key."),
        ({"auth.login_ex": SUCCESS, "pool.query": {"error": {"code": 13}}}, "TrueNAS refused pool.query (error 13)."),
        ({"auth.login_ex": SUCCESS, "pool.query": {"result": {"x": 1}}}, "TrueNAS returned an unexpected pool list."),
    ],
)
async def test_errors_are_described(replies: dict, error: str) -> None:
    ws = FakeWs(replies)
    s, _ = source(ws)
    await s.cycle()
    assert s.state == "error"
    assert s.error == error
    assert ws.closed


async def test_plain_http_is_refused_before_connecting() -> None:
    ws = FakeWs({})
    s, urls = source(ws, url="http://nas.example.test")
    await s.cycle()
    assert urls == []
    assert "https" in (s.error or "")


async def test_unreachable_host_is_described() -> None:
    async def connect(u: str):
        raise OSError("connect to secret-key failed")

    s = TrueNasSource("https://nas.example.test", "secret-key", "dash", connect=connect)
    await s.cycle()
    assert s.error == "TrueNAS is unreachable."
