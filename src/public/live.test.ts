import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMessage, createLiveFeed, liveUrl, type LiveHandlers } from './live'

class FakeWebSocket {
  static instances: FakeWebSocket[] = []
  onopen: (() => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  closed = false
  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this)
  }
  close() {
    this.closed = true
  }
}
const latest = () => FakeWebSocket.instances.at(-1)!

let visibility: DocumentVisibilityState = 'visible'
function setVisibility(value: DocumentVisibilityState) {
  visibility = value
  document.dispatchEvent(new Event('visibilitychange'))
}

function handlers() {
  return { doc: vi.fn(), home: vi.fn(), here: vi.fn(), alive: vi.fn(), connected: vi.fn() } satisfies LiveHandlers
}

const feeds: { close(): void }[] = []
function feed(h = handlers()) {
  const f = createLiveFeed({
    url: 'wss://public.example.org/live',
    handlers: h,
    WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
    hiddenCloseMs: 30_000,
    retryInitialMs: 1_000,
    retryMaxMs: 4_000,
  })
  feeds.push(f)
  return f
}

beforeEach(() => {
  vi.useFakeTimers()
  FakeWebSocket.instances = []
  visibility = 'visible'
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
})
afterEach(() => {
  feeds.splice(0).forEach((f) => f.close())
  vi.useRealTimers()
})

describe('liveUrl', () => {
  it('is the site\'s own /live, wss on https', () => {
    expect(liveUrl({ protocol: 'https:', host: 'public.example.org' } as Location)).toBe('wss://public.example.org/live')
    expect(liveUrl({ protocol: 'http:', host: 'localhost:8787' } as Location)).toBe('ws://localhost:8787/live')
  })
})

describe('applyMessage', () => {
  it('reads documents, heartbeats and home state; ignores the rest', () => {
    const h = handlers()
    applyMessage(JSON.stringify({ type: 'doc', sentAt: '2026-01-02T10:00:00Z', doc: { tiles: [] } }), h)
    expect(h.doc).toHaveBeenCalledTimes(1)
    expect(h.alive).toHaveBeenCalledWith(new Date('2026-01-02T10:00:00Z'))
    applyMessage(JSON.stringify({ type: 'home', online: false, since: '2026-01-02T10:05:00Z' }), h)
    expect(h.home).toHaveBeenLastCalledWith(false, new Date('2026-01-02T10:05:00Z'))
    applyMessage(JSON.stringify({ type: 'home', online: 'yes', since: 'bad' }), h)
    expect(h.home).toHaveBeenLastCalledWith(false, null)
    applyMessage(JSON.stringify({ type: 'here', home: true }), h)
    expect(h.here).toHaveBeenLastCalledWith(true)
    applyMessage(JSON.stringify({ type: 'here', home: 'yes' }), h)
    expect(h.here).toHaveBeenLastCalledWith(false)
    for (const raw of ['nope', '[]', 'null', JSON.stringify({ type: 'other' }), 42, new ArrayBuffer(2)]) applyMessage(raw, h)
    expect(h.doc).toHaveBeenCalledTimes(1)
    expect(h.home).toHaveBeenCalledTimes(2)
  })
})

describe('createLiveFeed', () => {
  it('reopens a dropped feed with backoff', () => {
    const h = handlers()
    feed(h)
    latest().onopen!()
    expect(h.connected).toHaveBeenLastCalledWith(true)
    latest().onclose!()
    expect(h.connected).toHaveBeenLastCalledWith(false)
    vi.advanceTimersByTime(999)
    expect(FakeWebSocket.instances).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(FakeWebSocket.instances).toHaveLength(2)
    latest().onclose!()
    vi.advanceTimersByTime(2_000)
    expect(FakeWebSocket.instances).toHaveLength(3)
  })

  it('closes while the tab stays hidden, and reopens when it is shown', () => {
    feed()
    latest().onopen!()
    setVisibility('hidden')
    vi.advanceTimersByTime(29_999)
    expect(latest().closed).toBe(false)
    vi.advanceTimersByTime(1)
    expect(latest().closed).toBe(true)
    vi.advanceTimersByTime(120_000)
    expect(FakeWebSocket.instances).toHaveLength(1)
    setVisibility('visible')
    expect(FakeWebSocket.instances).toHaveLength(2)
  })

  it('keeps the feed through a short hide', () => {
    feed()
    setVisibility('hidden')
    vi.advanceTimersByTime(10_000)
    setVisibility('visible')
    vi.advanceTimersByTime(60_000)
    expect(FakeWebSocket.instances).toHaveLength(1)
    expect(latest().closed).toBe(false)
  })

  it('stops for good when closed', () => {
    const f = feed()
    f.close()
    expect(latest().closed).toBe(true)
    vi.advanceTimersByTime(60_000)
    setVisibility('hidden')
    setVisibility('visible')
    expect(FakeWebSocket.instances).toHaveLength(1)
  })
})
