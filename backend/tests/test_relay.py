"""The public page's relay (app/public/relay.py) against a fake service connection."""

import asyncio
import json

import pytest

from app.stream.hub import Event, Source, StreamHub
from app.public.relay import PublicRelay, parse_viewers


class FakeConnection:
    """The service's side: the test pushes messages to home and reads what home sent."""

    def __init__(self) -> None:
        self.incoming: asyncio.Queue[str | Exception] = asyncio.Queue()
        self.sent: list[dict] = []
        self.closed = False

    async def send(self, message: str) -> None:
        self.sent.append(json.loads(message))

    async def recv(self) -> str:
        item = await self.incoming.get()
        if isinstance(item, Exception):
            raise item
        return item

    async def close(self) -> None:
        self.closed = True

    def viewers(self, count: int) -> None:
        self.incoming.put_nowait(json.dumps({"type": "viewers", "count": count}))

    def docs(self) -> list[dict]:
        return [m for m in self.sent if m["type"] == "doc"]


class Ticker(Source):
    """A source that publishes whenever the test asks."""

    name = "ticker"

    def __init__(self) -> None:
        super().__init__()
        self.running = False

    async def run(self) -> None:
        self.running = True
        try:
            await asyncio.Event().wait()
        finally:
            self.running = False

    def initial_events(self) -> list[Event]:
        return []

    def tick(self) -> None:
        self.publish({"type": "data", "data": 1})


class Setup:
    def __init__(self, period_s: float = 0.05, heartbeat_s: float = 10.0) -> None:
        self.source = Ticker()
        self.hub = StreamHub([self.source], grace_s=0.01)
        self.connections: list[FakeConnection] = []
        self.document = {"tiles": [], "n": 0}
        self.builds = 0

        async def connect() -> FakeConnection:
            connection = FakeConnection()
            self.connections.append(connection)
            return connection

        async def build() -> dict:
            self.builds += 1
            return dict(self.document)

        self.relay = PublicRelay(
            connect, self.hub, build, period_s=period_s, heartbeat_s=heartbeat_s, retry_initial_s=0.01, retry_max_s=0.02
        )

    async def __aenter__(self) -> "Setup":
        self.task = asyncio.create_task(self.relay.run())
        await until(lambda: self.connections)
        return self

    async def __aexit__(self, *exc: object) -> None:
        self.task.cancel()
        await asyncio.gather(self.task, return_exceptions=True)
        await self.hub.aclose()

    @property
    def ws(self) -> FakeConnection:
        return self.connections[-1]


async def until(predicate, timeout: float = 2.0) -> None:
    deadline = asyncio.get_running_loop().time() + timeout
    while not predicate():
        if asyncio.get_running_loop().time() > deadline:
            raise AssertionError("condition not reached")
        await asyncio.sleep(0.005)


def test_parse_viewers_accepts_only_counts() -> None:
    assert parse_viewers('{"type":"viewers","count":3}') == 3
    assert parse_viewers('{"type":"viewers","count":0}') == 0
    for raw in ('{"type":"viewers","count":-1}', '{"type":"viewers","count":true}', '{"type":"viewers"}',
                '{"type":"doc","count":1}', "[]", "nope", b'{"type":"viewers","count":1}',
                '{"type":"viewers","count":1,"pad":"' + "x" * 5000 + '"}'):
        assert parse_viewers(raw) is None, raw


async def test_no_viewers_no_subscription_and_nothing_sent() -> None:
    async with Setup() as s:
        await asyncio.sleep(0.1)
        assert s.relay.connected
        assert s.hub.subscriber_count == 0 and not s.source.running
        assert s.ws.sent == [] and s.builds == 0


async def test_a_viewer_starts_the_sources_and_gets_the_document_at_once() -> None:
    async with Setup() as s:
        s.ws.viewers(1)
        await until(lambda: s.ws.docs())
        assert s.hub.subscriber_count == 1
        await until(lambda: s.source.running)
        doc = s.ws.docs()[0]
        assert doc["doc"] == {"tiles": [], "n": 0} and doc["sentAt"].endswith("Z")


async def test_many_viewers_cost_home_the_same_as_one() -> None:
    async with Setup() as s:
        s.ws.viewers(1)
        await until(lambda: s.ws.docs())
        s.ws.viewers(10_000)
        await asyncio.sleep(0.1)
        assert s.hub.subscriber_count == 1
        assert len(s.ws.docs()) == 1  # nothing changed: nothing re-sent


async def test_sends_only_changes_at_most_once_per_period() -> None:
    async with Setup(period_s=0.2) as s:
        s.ws.viewers(1)
        await until(lambda: s.ws.docs())
        for i in range(20):
            s.document["n"] = i + 1
            s.source.tick()
            await asyncio.sleep(0.01)
        await asyncio.sleep(0.25)
        docs = s.ws.docs()
        # About 0.45 s of changes at a period of 0.2 s: the first and at most three more.
        assert 2 <= len(docs) <= 4
        assert docs[-1]["doc"]["n"] == 20
        s.source.tick()  # an event without a change
        await asyncio.sleep(0.3)
        assert len(s.ws.docs()) == len(docs)


async def test_last_viewer_leaving_releases_the_sources() -> None:
    async with Setup() as s:
        s.ws.viewers(2)
        await until(lambda: s.hub.subscriber_count == 1)
        s.ws.viewers(0)
        await until(lambda: s.hub.subscriber_count == 0)
        await until(lambda: not s.source.running)


async def test_heartbeat_only_while_viewers_are_connected() -> None:
    async with Setup(heartbeat_s=0.05) as s:
        await asyncio.sleep(0.15)
        assert s.ws.sent == []
        s.ws.viewers(1)
        await until(lambda: any(m["type"] == "alive" for m in s.ws.sent))


async def test_reconnects_and_drops_the_subscription_when_the_connection_is_lost() -> None:
    async with Setup() as s:
        first = s.ws
        first.viewers(1)
        await until(lambda: s.hub.subscriber_count == 1)
        first.incoming.put_nowait(ConnectionError("lost"))
        await until(lambda: len(s.connections) == 2)
        assert first.closed
        assert s.hub.subscriber_count == 0
        s.ws.viewers(1)
        await until(lambda: s.ws.docs())


async def test_a_failing_build_does_not_end_the_session() -> None:
    async with Setup() as s:
        async def broken() -> dict:
            raise RuntimeError("upstream")

        good = s.relay._build
        s.relay._build = broken
        s.ws.viewers(1)
        await asyncio.sleep(0.1)
        assert s.ws.docs() == [] and len(s.connections) == 1
        s.relay._build = good
        s.source.tick()
        await until(lambda: s.ws.docs())


@pytest.mark.parametrize("message", ['{"type":"doc","doc":{}}', "garbage"])
async def test_other_service_messages_are_ignored(message: str) -> None:
    async with Setup() as s:
        s.ws.incoming.put_nowait(message)
        await asyncio.sleep(0.05)
        assert s.relay.viewers == 0 and s.relay.connected
