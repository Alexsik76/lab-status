import asyncio
import json
import time
from collections.abc import AsyncIterator

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse

from ..stream.hub import Message, StreamHub

router = APIRouter()

#: The stream's heartbeat: a named event (an EventSource never sees SSE comments), so the page
#: notices a lost connection within two missed beats (~5 s) instead of waiting for TCP.
PING_S = 2.0
PING = "event: ping\ndata: {}\n\n"
#: One stream lives at most this long: then it asks the page to reconnect (`reconnect` event)
#: and ends. The page opens a new one at once, unnoticed; a connection nobody watches any more
#: (a forgotten tab, a half-open socket) cannot hold the sources running for longer.
STREAM_MAX_S = 120.0
RECONNECT = "event: reconnect\ndata: {}\n\n"


def format_sse(message: Message) -> str:
    name, event = message
    return f"event: {name}\ndata: {json.dumps(event, separators=(',', ':'))}\n\n"


async def stream_events(hub: StreamHub) -> AsyncIterator[str]:
    queue = hub.subscribe()
    deadline = time.monotonic() + STREAM_MAX_S
    try:
        yield "retry: 5000\n\n"
        while True:
            left = deadline - time.monotonic()
            if left <= 0:
                yield RECONNECT
                return
            try:
                message = await asyncio.wait_for(queue.get(), min(PING_S, left))
            except TimeoutError:
                yield PING
                continue
            yield format_sse(message)
    finally:
        hub.unsubscribe(queue)


@router.get("/stream")
async def stream(request: Request) -> StreamingResponse:
    """The page's single Server-Sent Events channel; the `event:` field names the source."""
    return StreamingResponse(
        stream_events(request.app.state.hub),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
