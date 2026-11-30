import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PublicApp from './PublicApp.vue'
import { countsLine, parsePublic, PUBLIC_URL } from './api'
import { lang } from '../i18n'

// The texts checked here are the Ukrainian ones.
beforeEach(() => {
  lang.value = 'uk'
})

const tile = (id: string, col: number, row: number, extra: Record<string, unknown> = {}) => ({
  id, name: id, icon: null, col, row, check: true,
  status: { up: true, ms: 20, since: '2026-01-02T09:00:00Z' }, ...extra,
})

const DOC = {
  tiles: [
    tile('grafana', 0, 0),
    tile('recipes', 1, 0, { status: { up: false, ms: null, since: '2026-01-02T09:58:00Z' } }),
    tile('wiki', 0, 1, { status: null }),
    tile('docs', 2, 1, { check: false, status: null }),
  ],
  counts: { machines: 4, guests: 7, containers: 19 },
  updatedAt: '2026-01-02T10:15:00Z',
}

const SITE = { fullUrl: 'https://status.example.net/' }

/** The page's WebSocket: the test opens it and sends the service's messages. */
class FakeWebSocket {
  static instances: FakeWebSocket[] = []
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  closed = false
  sent: unknown[] = []
  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this)
  }
  open() {
    this.onopen?.()
  }
  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) })
  }
  close() {
    this.closed = true
  }
  drop() {
    this.onclose?.()
  }
  send(data: unknown) {
    this.sent.push(data)
  }
  static latest() {
    return FakeWebSocket.instances.at(-1)!
  }
}

/** GET /api/public answers `body`. */
function stubFetch(body: unknown, ok = true) {
  const calls: string[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    calls.push(String(input))
    return { ok, status: ok ? 200 : 503, json: async () => body }
  })
  vi.stubGlobal('fetch', fetchMock)
  return Object.assign(fetchMock, { calls })
}

function setSite(site: { fullUrl: string | null } | undefined) {
  ;(globalThis as Record<string, unknown>).__PUBLIC_SITE__ = site
}

beforeEach(() => {
  FakeWebSocket.instances = []
  vi.stubGlobal('WebSocket', FakeWebSocket)
  setSite(undefined)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  delete (globalThis as Record<string, unknown>).__PUBLIC_SITE__
})

/** Mounts the page with its feed open and the service's greeting received. */
async function mountLive(doc: unknown = DOC, sentAt = '2026-01-02T10:15:00Z') {
  const wrapper = mount(PublicApp)
  const ws = FakeWebSocket.latest()
  ws.open()
  ws.receive({ type: 'home', online: true, since: null })
  ws.receive({ type: 'doc', sentAt, doc })
  await flushPromises()
  return { wrapper, ws }
}

describe('parsePublic', () => {
  it('keeps only the allowed fields', () => {
    const doc = parsePublic({ ...DOC, tiles: [{ ...DOC.tiles[0], clicks: 9, pinned: true }], extra: 'x' })
    expect(doc.tiles).toEqual([DOC.tiles[0]])
    expect(Object.keys(doc).sort()).toEqual(['counts', 'panels', 'tiles', 'updatedAt'])
  })

  it('drops tiles without a name or a free cell, any address, and icons that are addresses', () => {
    const doc = parsePublic({
      tiles: [
        tile('b', 0, 0, { name: '' }),
        tile('c', 0, 0, { icon: 'https://192.0.2.9/favicon.png', url: 'https://c.example.org' }),
        tile('d', 0, 0),
        tile('e', 1, 0, { icon: 'data:image/png;base64,AAAA' }),
      ],
    })
    expect(doc.tiles.map((t) => [t.id, t.icon])).toEqual([['c', null], ['e', 'data:image/png;base64,AAAA']])
    expect(JSON.stringify(doc)).not.toContain('example.org')
    expect(doc.counts).toEqual({ machines: null, guests: null, containers: null })
  })

  it('writes the counts line', () => {
    expect(countsLine(DOC.counts)).toBe('4 машини · 7 гостей · 19 контейнерів')
  })
})

describe('PublicApp view switch', () => {
  it('appears only when the service says this browser is at home, and sends no request for it', async () => {
    setSite(SITE)
    const fetchMock = stubFetch(DOC)
    const { wrapper, ws } = await mountLive()
    expect(wrapper.find('.view-switch').exists()).toBe(false)
    ws.receive({ type: 'here', home: true })
    await flushPromises()
    const view = wrapper.find('.view-switch')
    expect(view.exists()).toBe(true)
    expect(view.attributes('role')).toBe('switch')
    expect(view.attributes('aria-checked')).toBe('false')
    // The address is used on the move only; it is not in the markup.
    expect(wrapper.html()).not.toContain('status.example.net')
    expect(fetchMock.calls).toEqual([])
    ws.receive({ type: 'here', home: false })
    await flushPromises()
    expect(wrapper.find('.view-switch').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps its place while hidden, so the counts do not move', async () => {
    setSite(SITE)
    stubFetch(DOC)
    const { wrapper } = await mountLive()
    expect(wrapper.find('.view-slot').exists()).toBe(true)
    expect(wrapper.find('.view-slot').element.nextElementSibling?.classList.contains('homelab-counts')).toBe(true)
    wrapper.unmount()
  })

  it('opens the full page on a click', async () => {
    setSite(SITE)
    stubFetch(DOC)
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    const { wrapper, ws } = await mountLive()
    ws.receive({ type: 'here', home: true })
    await flushPromises()
    await wrapper.find('.view-switch').trigger('keydown', { key: ' ' })
    expect(assign).toHaveBeenCalledWith('https://status.example.net/')
    wrapper.unmount()
  })

  it('hides when the feed closes or the browser goes offline', async () => {
    setSite(SITE)
    stubFetch(DOC)
    const { wrapper, ws } = await mountLive()
    ws.receive({ type: 'here', home: true })
    await flushPromises()
    window.dispatchEvent(new Event('offline'))
    await flushPromises()
    expect(wrapper.find('.view-switch').exists()).toBe(false)
    ws.receive({ type: 'here', home: true })
    await flushPromises()
    expect(wrapper.find('.view-switch').exists()).toBe(true)
    ws.drop()
    await flushPromises()
    expect(wrapper.find('.view-switch').exists()).toBe(false)
    wrapper.unmount()
  })

  it('is absent without the full page\'s address, even at home', async () => {
    stubFetch(DOC)
    const { wrapper, ws } = await mountLive()
    ws.receive({ type: 'here', home: true })
    await flushPromises()
    expect(wrapper.find('.view-switch').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('PublicApp', () => {
  it('shows the live document: tiles without links or addresses, and makes no request', async () => {
    const fetchMock = stubFetch(DOC)
    const { wrapper, ws } = await mountLive({ ...DOC, tiles: DOC.tiles.map((t) => ({ ...t, url: `https://${t.id}.example.org` })) })
    expect(ws.url).toMatch(/^ws:\/\/[^/]+\/live$/)
    expect(fetchMock.calls).toEqual([])
    const tiles = wrapper.findAll('.tile')
    expect(tiles).toHaveLength(4)
    expect(wrapper.find('.view-switch').exists()).toBe(false)
    expect(wrapper.html()).not.toContain('example.org')
    expect(wrapper.find('.tiles-grid [title]').exists()).toBe(false)
    const recipes = tiles.find((t) => t.attributes('aria-label')?.startsWith('recipes'))!
    expect(recipes.attributes('aria-label')).toBe('recipes: недоступна')
    expect(recipes.find('.tile-body').classes()).toContain('is-down')
    expect(wrapper.text()).toContain('4 машини · 7 гостей · 19 контейнерів')
    expect(wrapper.find('.tiles-wrap button').exists()).toBe(false)
    expect(wrapper.find('nav').exists()).toBe(false)
    expect(wrapper.find('.home-lost').exists()).toBe(false)
    expect(ws.sent).toEqual([])
    wrapper.unmount()
    expect(ws.closed).toBe(true)
  })

  it('updates in place when home sends a new document', async () => {
    stubFetch(DOC)
    const { wrapper, ws } = await mountLive()
    ws.receive({ type: 'doc', sentAt: '2026-01-02T10:15:01Z', doc: { ...DOC, tiles: [tile('grafana', 0, 0)] } })
    await flushPromises()
    expect(wrapper.findAll('.tile')).toHaveLength(1)
    wrapper.unmount()
  })

  it('says that home is not connected, with the time, and keeps the last data', async () => {
    stubFetch(DOC)
    const { wrapper, ws } = await mountLive()
    const since = new Date(2026, 0, 2, 10, 20)
    ws.receive({ type: 'home', online: false, since: since.toISOString() })
    await flushPromises()
    expect(wrapper.find('.home-lost').text()).toContain("Дім не на зв'язку з 02.01 10:20")
    expect(wrapper.findAll('.tile')).toHaveLength(4)
    ws.receive({ type: 'home', online: true, since: null })
    await flushPromises()
    expect(wrapper.find('.home-lost').exists()).toBe(false)
    wrapper.unmount()
  })

  it('counts home as not connected after 30 s without a message', async () => {
    vi.useFakeTimers()
    stubFetch(DOC)
    const { wrapper, ws } = await mountLive()
    await vi.advanceTimersByTimeAsync(20_000)
    ws.receive({ type: 'alive', sentAt: new Date().toISOString() })
    await vi.advanceTimersByTimeAsync(25_000)
    expect(wrapper.find('.home-lost').exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(wrapper.find('.home-lost').exists()).toBe(true)
    wrapper.unmount()
  })

  it('reads GET /api/public once when the feed does not open', async () => {
    vi.useFakeTimers()
    const fetchMock = stubFetch({ ...DOC, tiles: [] })
    const wrapper = mount(PublicApp)
    await vi.advanceTimersByTimeAsync(3_000)
    await flushPromises()
    expect(fetchMock.calls).toEqual([PUBLIC_URL])
    expect(wrapper.text()).toContain('Плиток немає.')
    wrapper.unmount()
  })

  it('says so when the data cannot be read', async () => {
    vi.useFakeTimers()
    stubFetch({}, false)
    const wrapper = mount(PublicApp)
    await vi.advanceTimersByTimeAsync(3_000)
    await flushPromises()
    expect(wrapper.text()).toContain('Дані тимчасово недоступні.')
    wrapper.unmount()
  })
})
