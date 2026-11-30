from collections.abc import AsyncIterator
from datetime import UTC, datetime


from app.clients.routeros import Reply
from app.sources.wan import History, WanSource, parse_router_datetime, route_interface

NOW = datetime(2026, 1, 10, 12, 0, 30, tzinfo=UTC)


class FakeRouter:
    """Answers commands from a path -> rows table (a string value is a `!trap` message)."""

    def __init__(self, answers: dict) -> None:
        self.answers = answers
        self.sent: list[list[str]] = []
        self.queue: list[Reply] = []
        self.closed = False

    def send(self, words: list[str]) -> None:
        self.sent.append(list(words))
        tag = next(w[5:] for w in words if w.startswith(".tag="))
        answer = self.answers.get(words[0], [])
        if isinstance(answer, str):
            self.queue.append(Reply("!trap", tag, {"message": answer}))
        else:
            self.queue.extend(Reply("!re", tag, dict(row)) for row in answer)
        self.queue.append(Reply("!done", tag))

    async def replies(self) -> AsyncIterator[Reply]:
        while self.queue:
            yield self.queue.pop(0)

    async def close(self) -> None:
        self.closed = True


ANSWERS = {
    "/ip/route/print": [{"dst-address": "0.0.0.0/0", "immediate-gw": "192.0.2.1%ether-wan"}],
    "/interface/monitor-traffic": [{"name": "ether-wan", "rx-bits-per-second": "42600000", "tx-bits-per-second": "8100000"}],
    "/interface/print": [{"name": "ether-wan", "running": "true", "last-link-up-time": "2026-01-08 10:00:00"}],
    "/system/clock/print": [{"date": "2026-01-10", "time": "14:00:00"}],
}


def make(answers: dict, interface: str = "") -> tuple[WanSource, list[FakeRouter]]:
    routers: list[FakeRouter] = []

    async def connect() -> FakeRouter:
        router = FakeRouter(answers)
        routers.append(router)
        return router

    return WanSource(connect, interface, clock=lambda: NOW), routers  # type: ignore[arg-type]


def test_router_datetimes() -> None:
    assert parse_router_datetime("2026-01-08 10:00:00") == datetime(2026, 1, 8, 10, 0, 0)
    assert parse_router_datetime("jan/08/2026 10:00:00") == datetime(2026, 1, 8, 10, 0, 0)
    assert parse_router_datetime("jan/08/2026", "10:00:00") == datetime(2026, 1, 8, 10, 0, 0)
    assert parse_router_datetime("") is None
    assert parse_router_datetime("xyz/08/2026 10:00:00") is None


def test_route_interface() -> None:
    assert route_interface({"immediate-gw": "192.0.2.1%ether-wan"}) == "ether-wan"
    assert route_interface({"immediate-gw": "pppoe-out"}) == "pppoe-out"
    assert route_interface({"gateway-status": "192.0.2.1 reachable via  ether-wan"}) == "ether-wan"
    assert route_interface({"gateway": "192.0.2.1"}) is None


def test_history_keeps_an_hour_of_minute_averages() -> None:
    h = History(minutes=3)
    h.add(60, 100, 10)
    h.add(90, 300, 30)
    h.add(120, 50, 5)
    h.add(250, 70, 7)
    assert h.points() == [[120, 50, 5], [240, 70, 7]]


async def test_a_cycle_reads_the_default_route_interface() -> None:
    s, routers = make(ANSWERS)
    await s.cycle()
    assert s.state == "live"
    assert s.data == {
        "running": True,
        "rxBps": 42600000,
        "txBps": 8100000,
        "upSince": "2026-01-08T08:00:30Z",
        "history": [[int(NOW.timestamp()) // 60 * 60, 42600000, 8100000]],
    }
    sent = [w[0] for w in routers[0].sent]
    assert sent == ["/ip/route/print", "/interface/monitor-traffic", "/interface/print", "/system/clock/print"]
    assert "=interface=ether-wan" in routers[0].sent[1]
    # The session is kept for the next cycle.
    await s.cycle()
    assert len(routers) == 1 and not routers[0].closed


async def test_configured_interface_skips_the_route() -> None:
    s, routers = make(ANSWERS, interface="ether-wan")
    await s.cycle()
    assert routers[0].sent[0][0] == "/interface/monitor-traffic"


async def test_link_down_has_no_up_since() -> None:
    s, _ = make({**ANSWERS, "/interface/print": [{"name": "ether-wan", "running": "false", "last-link-up-time": "2026-01-08 10:00:00"}]})
    await s.cycle()
    assert s.data["running"] is False and s.data["upSince"] is None


async def test_failure_drops_the_session_and_says_wan() -> None:
    s, routers = make({**ANSWERS, "/ip/route/print": []})
    await s.cycle()
    assert s.state == "error"
    assert s.error == "WAN: no active default route"
    assert routers[0].closed
    await s.cycle()
    assert len(routers) == 2
