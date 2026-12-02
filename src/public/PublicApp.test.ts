import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, onBeforeUnmount, ref } from 'vue'
import PublicApp from './PublicApp.vue'
import { countsLine, parsePublic, PUBLIC_URL } from './api'
import { lang } from '../i18n'

/*
 * The lab's pages (src/App.vue, tested on their own) are replaced by a mark with the view
 * switch they carry: here only when they are shown matters.
 */
vi.mock('../App.vue', () => ({
  default: defineComponent({
    props: { embedded: Boolean },
    emits: ['public', 'lost', 'state'],
    setup(props, { emit }) {
      // What the lab's part hands over (src/labState.ts), when a test sets it.
      const state = (globalThis as Record<string, unknown>).__LAB_STATE__
      if (state) {
        emit('state', state)
        onBeforeUnmount(() => emit('state', null))
      }
      return () =>
        h('main', { class: 'lab-app', 'data-embedded': String(props.embedded) }, [
          h('button', { class: 'view-switch', role: 'switch', 'aria-checked': 'true', onKeydown: () => emit('public') }),
          h('button', { class: 'stream-lost', onClick: () => emit('lost') }),
        ])
    },
  }),
}))

// The texts checked here are the Ukrainian ones.
beforeEach(() => {
  lang.value = 'uk'
})

const tile = (id: string, col: number, row: number, extra: Record<string, unknown> = {}) => ({
  id, name: id, icon: null, col, row, check: true, publicUrl: null,
  status: { up: true, ms: 20, since: '2026-01-02T09:00:00Z' }, ...extra,
})

const DOC = {
  tiles: [
    tile('grafana', 0, 0),
    tile('recipes', 1, 0, { status: { up: false, ms: null, since: '2026-01-02T09:58:00Z' } }),
    tile('wiki', 0, 1, { status: null }),
    tile('docs', 2, 1, { check: false, status: null }),
  ],
  counts: { machines: 4, guests: 7, stoppedGuests: 1, containers: 19 },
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

/** The full page's tile list (with addresses; one tile is not public). */
const LAB = {
  tiles: [
    { id: 'grafana', name: 'grafana', url: 'https://grafana.example.org/', icon: null, col: 0, row: 0, check: true, public: true },
    { id: 'secret', name: 'secret', url: 'https://secret.example.org/', icon: null, col: 1, row: 1, check: true, public: false },
  ],
}

const SITE_JSON = 'https://status.example.net/site.json'

/**
 * GET /api/public answers `body`; the full page's tile list answers as `lab` says. The read of
 * the stack's addresses that precedes the lab's pages is counted apart (`site`).
 */
function stubFetch(body: unknown, ok = true, options: { lab?: 'up' | 'down'; labBody?: unknown } = {}) {
  const calls: string[] = []
  const site: string[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    ;(url === SITE_JSON ? site : calls).push(url)
    if (url.startsWith('https://status.example.net/')) {
      if (options.lab === 'up') return { ok: true, status: 200, json: async () => options.labBody ?? LAB }
      throw new TypeError('Failed to fetch')
    }
    return { ok, status: ok ? 200 : 503, json: async () => body }
  })
  vi.stubGlobal('fetch', fetchMock)
  return Object.assign(fetchMock, { calls, site })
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
  localStorage.removeItem('lab-status.lab')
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
    expect(doc.counts).toEqual({ machines: null, guests: null, stoppedGuests: null, containers: null })
  })

  it('keeps an internet address that passes the check, and drops a local one', () => {
    const doc = parsePublic({
      tiles: [
        tile('a', 0, 0, { publicUrl: 'https://a.example.org/' }),
        tile('b', 1, 0, { publicUrl: 'https://192.168.1.5/' }),
        tile('c', 2, 0, { publicUrl: 'http://c.example.org/' }),
        tile('d', 3, 0, { publicUrl: 42 }),
      ],
    })
    expect(doc.tiles.map((t) => [t.id, t.publicUrl])).toEqual([['a', 'https://a.example.org/'], ['b', null], ['c', null], ['d', null]])
  })

  it('writes the counts line', () => {
    expect(countsLine(DOC.counts)).toBe('4 машини · 7 гостей (1 зупинено) · 19 контейнерів')
  })
})

describe('PublicApp view switch', () => {
  it('appears only when the service says this browser is at home; a failed automatic read stays public quietly', async () => {
    setSite(SITE)
    const fetchMock = stubFetch(DOC)
    const { wrapper, ws } = await mountLive()
    expect(wrapper.find('.view-switch').exists()).toBe(false)
    expect(fetchMock.calls).toEqual([])
    ws.receive({ type: 'here', home: true })
    await flushPromises()
    const view = wrapper.find('.view-switch')
    expect(view.exists()).toBe(true)
    expect(view.attributes('role')).toBe('switch')
    expect(view.attributes('aria-checked')).toBe('false')
    // The address is used for the read only; it is not in the markup.
    expect(wrapper.html()).not.toContain('status.example.net')
    expect(fetchMock.calls).toEqual(['https://status.example.net/api/tiles'])
    expect(wrapper.find('.lab-failed').exists()).toBe(false)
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

  it('at home, the lab view comes on by itself in place: the lab\'s own pages, on this address', async () => {
    setSite(SITE)
    const fetchMock = stubFetch(DOC, true, { lab: 'up' })
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    const { wrapper, ws } = await mountLive()
    ws.receive({ type: 'here', home: true })
    await flushPromises()
    expect(assign).not.toHaveBeenCalled()
    expect(fetchMock.calls).toEqual(['https://status.example.net/api/tiles'])
    // The stack's addresses are read once, before the lab's pages (and their stream) are there.
    expect(fetchMock.site).toHaveLength(1)
    // The lab's part is mounted beside the same header, panels and grid; nothing of the full page's address is in the markup.
    expect(wrapper.find('.lab-app').attributes('data-embedded')).toBe('true')
    expect(wrapper.find('.home-app').exists()).toBe(true)
    expect(wrapper.find('.view-switch').attributes('aria-checked')).toBe('true')
    expect(wrapper.html()).not.toContain('status.example.net')
    expect(localStorage.getItem('lab-status.lab')).toBe('1')
    // Back to public: the lab's pages are gone from the page.
    await wrapper.find('.view-switch').trigger('keydown', { key: ' ' })
    await flushPromises()
    expect(wrapper.find('.lab-app').exists()).toBe(false)
    expect(wrapper.find('.view-switch').attributes('aria-checked')).toBe('false')
    expect(wrapper.findAll('a.tile[href]')).toHaveLength(0)
    // The page switch's place is kept, hidden and without addresses.
    expect(wrapper.find('.header-bar-pages').classes()).toContain('is-idle')
    expect(wrapper.find('.header-bar-pages').attributes('aria-hidden')).toBe('true')
    expect(wrapper.findAll('.header-bar-pages a')).toHaveLength(0)
    expect(wrapper.html()).not.toContain('example.net')
    expect(wrapper.findAll('.tile')).toHaveLength(4)
    wrapper.unmount()
  })

  it('one grid in both views: the lab view feeds the same tiles, which keep their elements and icons', async () => {
    setSite(SITE)
    stubFetch(DOC, true, { lab: 'up' })
    const own = (id: string, col: number, row: number) => ({
      id, name: id, url: `https://${id}.example.org/`, icon: null, col, row, clicks: 0, pinned: false, check: true, public: true, widget: null, publicUrl: null,
    })
    const save = vi.fn()
    ;(globalThis as Record<string, unknown>).__LAB_STATE__ = {
      page: ref('home'),
      homeShown: ref(true),
      offline: ref(false),
      tiles: {
        tiles: ref([own('grafana', 0, 0), own('recipes', 1, 0), own('wiki', 0, 1), own('docs', 2, 1), own('secret', 3, 1)]),
        checks: ref({}),
        loaded: ref(true),
        writable: ref(true),
        storageMessage: ref(null),
        saveError: ref(null),
        save,
        countClick: vi.fn(),
        dismissError: vi.fn(),
      },
      tileLive: computed(() => ({ online: true, containers: null, proxmox: null, zigbee: null, wifi: null, lab: null, sources: null, nas: null })),
      panels: computed(() => ({ wan: null, proxmox: { badge: { tone: 'unknown', text: 'невідомо' }, gauges: [] }, truenas: null, power: null })),
      editRequested: ref(false),
      header: computed(() => ({ counts: { machines: 9, guests: 1, stoppedGuests: 0, containers: 2 }, refreshing: false, updatedAt: null, statuses: {}, streamState: 'open', arpPhase: 'live', arpDisconnected: 0 })),
      refresh: vi.fn(),
    }
    try {
      const proxmoxPanel = { nodes: 2, nodesOnline: 2, guests: 3, guestsRunning: 3, cpu: 0.25, cores: 8, mem: 4, maxmem: 8, disk: 1, maxdisk: 2, cpuHistory: [0.2, 0.3], memHistory: [0.5, 0.5] }
      const { wrapper, ws } = await mountLive({ ...DOC, panels: { wan: null, proxmox: proxmoxPanel, truenas: null, power: null } })
      expect(wrapper.findAll('.panel-proxmox .gauge')).toHaveLength(3)
      const before = wrapper.findAll('.tiles-grid .tile').map((el) => el.element)
      expect(before).toHaveLength(4)
      expect(wrapper.find('.tiles-toolbar .tb-btn').exists()).toBe(false)
      ws.receive({ type: 'here', home: true })
      await flushPromises()
      // The same elements, now links to their own addresses, plus the lab's own tile; the toolbar gets its buttons.
      const after = wrapper.findAll('.tiles-grid .tile')
      expect(after).toHaveLength(5)
      expect(before.every((el) => after.some((w) => w.element === el))).toBe(true)
      expect(after.map((el) => el.attributes('href'))).toContain('https://secret.example.org/')
      expect(wrapper.findAll('.tiles-toolbar .tb-btn').map((b) => b.text())).toContain('Змінити')
      expect(wrapper.find('.header-bar-pages').classes()).not.toContain('is-idle')
      // The counts line stays the public document's: the same in both views.
      expect(wrapper.text()).toContain('4 машини · 7 гостей (1 зупинено)')
      expect(wrapper.text()).not.toContain('9 машин')
      // The panels stay the public document's: the same data, so nothing blinks on the switch.
      expect(wrapper.findAll('.panel-proxmox .gauge')).toHaveLength(3)
      // The editor works on the same grid.
      await wrapper.findAll('.tb-btn').find((b) => b.text() === 'Змінити')!.trigger('click')
      expect(wrapper.findAll('.tiles-grid .tile').every((el) => before.includes(el.element) || el.text().includes('secret'))).toBe(true)
      // Another lab page: the grid is hidden, not taken away.
      const st = (globalThis as Record<string, any>).__LAB_STATE__
      st.page.value = 'hosts'
      st.homeShown.value = false
      await flushPromises()
      expect(wrapper.find('.tiles-page').attributes('style')).toContain('display: none')
      st.page.value = 'home'
      st.homeShown.value = true
      await flushPromises()
      // Back to public: still the same elements, links gone, the edit mode closed.
      await wrapper.find('.view-switch').trigger('keydown', { key: ' ' })
      await flushPromises()
      const back = wrapper.findAll('.tiles-grid .tile')
      expect(back.map((el) => el.element)).toEqual(before)
      expect(wrapper.findAll('a.tile[href]')).toHaveLength(0)
      expect(wrapper.find('.tiles-page').classes()).not.toContain('is-editing')
      expect(save).not.toHaveBeenCalled()
      wrapper.unmount()
    } finally {
      delete (globalThis as Record<string, unknown>).__LAB_STATE__
    }
  })

  it('turned off by hand, stays public while home is reachable; on again after home is lost and reached again', async () => {
    setSite(SITE)
    const fetchMock = stubFetch(DOC, true, { lab: 'up' })
    const { wrapper, ws } = await mountLive()
    ws.receive({ type: 'here', home: true })
    await flushPromises()
    expect(wrapper.find('.view-switch').attributes('aria-checked')).toBe('true')
    await wrapper.find('.view-switch').trigger('keydown', { key: ' ' })
    await flushPromises()
    expect(wrapper.find('.view-switch').attributes('aria-checked')).toBe('false')
    // The service says "at home" again: nothing changes, nothing is read.
    ws.receive({ type: 'here', home: true })
    await flushPromises()
    expect(wrapper.find('.view-switch').attributes('aria-checked')).toBe('false')
    expect(fetchMock.calls).toHaveLength(1)
    // On again by hand, off by hand: still the switch decides.
    await wrapper.find('.view-switch').trigger('keydown', { key: ' ' })
    await flushPromises()
    expect(wrapper.find('.view-switch').attributes('aria-checked')).toBe('true')
    await wrapper.find('.view-switch').trigger('keydown', { key: ' ' })
    await flushPromises()
    // Home lost (the browser went offline), then reached again: the lab view comes on by itself.
    window.dispatchEvent(new Event('offline'))
    await flushPromises()
    expect(wrapper.find('.view-switch').exists()).toBe(false)
    ws.receive({ type: 'here', home: true })
    await flushPromises()
    expect(wrapper.find('.view-switch').attributes('aria-checked')).toBe('true')
    expect(wrapper.find('.lab-app').exists()).toBe(true)
    wrapper.unmount()
  })

  it('while the lab view is on, reads nothing by itself; when the lab\'s pages lose their stream, one read decides', async () => {
    vi.useFakeTimers()
    setSite(SITE)
    let up = true
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) !== SITE_JSON) calls.push(String(input))
      if (!up) throw new TypeError('Failed to fetch')
      return { ok: true, status: 200, json: async () => LAB }
    }))
    const { wrapper, ws } = await mountLive()
    ws.receive({ type: 'here', home: true })
    await flushPromises()
    expect(wrapper.find('.lab-app').exists()).toBe(true)
    expect(calls).toHaveLength(1)
    // No request of its own, however long the view stays on.
    await vi.advanceTimersByTimeAsync(60_000)
    expect(calls).toHaveLength(1)
    // The stream is lost while home still answers (the backend restarts): the view stays.
    await wrapper.find('.stream-lost').trigger('click')
    await flushPromises()
    expect(calls).toHaveLength(2)
    expect(wrapper.find('.lab-app').exists()).toBe(true)
    // Lost, and home does not answer: the view is public in place, with no notice.
    up = false
    await wrapper.find('.stream-lost').trigger('click')
    await flushPromises()
    expect(calls).toHaveLength(3)
    expect(wrapper.find('.lab-app').exists()).toBe(false)
    expect(wrapper.find('.view-switch').attributes('aria-checked')).toBe('false')
    expect(wrapper.find('.lab-failed').exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(calls).toHaveLength(3)
    wrapper.unmount()
  })

  it('through a VPN, a lost stream with home not answering hides the switch too', async () => {
    setSite(SITE)
    localStorage.setItem('lab-status.lab', '1')
    let up = true
    vi.stubGlobal('fetch', vi.fn(async () => {
      if (!up) throw new TypeError('Failed to fetch')
      return { ok: true, status: 200, json: async () => LAB }
    }))
    const { wrapper, ws } = await mountLive()
    ws.receive({ type: 'here', home: false })
    await flushPromises()
    expect(wrapper.find('.view-switch').attributes('aria-checked')).toBe('true')
    up = false
    await wrapper.find('.stream-lost').trigger('click')
    await flushPromises()
    expect(wrapper.find('.view-switch').exists()).toBe(false)
    expect(wrapper.find('.lab-app').exists()).toBe(false)
    wrapper.unmount()
  })

  it('stays public when the tile list cannot be read', async () => {
    setSite(SITE)
    stubFetch(DOC, true, { lab: 'down' })
    const { wrapper, ws } = await mountLive()
    ws.receive({ type: 'here', home: true })
    await flushPromises()
    await wrapper.find('.view-switch').trigger('keydown', { key: ' ' })
    await flushPromises()
    expect(wrapper.find('.view-switch').attributes('aria-checked')).toBe('false')
    expect(wrapper.find('.lab-app').exists()).toBe(false)
    expect(localStorage.getItem('lab-status.lab')).toBeNull()
    // The reason is said; no other address is offered.
    expect(wrapper.find('.lab-failed').text()).toContain('не відповів')
    expect(wrapper.find('.lab-failed a').exists()).toBe(false)
    wrapper.unmount()
  })

  it('a browser that opened the lab view before checks once on load when not at home (VPN)', async () => {
    setSite(SITE)
    localStorage.setItem('lab-status.lab', '1')
    const fetchMock = stubFetch(DOC, true, { lab: 'up' })
    const { wrapper, ws } = await mountLive()
    ws.receive({ type: 'here', home: false })
    await flushPromises()
    expect(wrapper.find('.view-switch').exists()).toBe(true)
    // That check turns the lab view on.
    expect(wrapper.find('.view-switch').attributes('aria-checked')).toBe('true')
    expect(wrapper.find('.lab-app').exists()).toBe(true)
    ws.receive({ type: 'here', home: false })
    await flushPromises()
    expect(fetchMock.calls).toEqual(['https://status.example.net/api/tiles'])
    wrapper.unmount()
  })

  it('without the mark, away from home: no request to home at all, and no switch', async () => {
    setSite(SITE)
    const fetchMock = stubFetch(DOC, true, { lab: 'up' })
    const { wrapper, ws } = await mountLive()
    ws.receive({ type: 'here', home: false })
    await flushPromises()
    expect(fetchMock.calls).toEqual([])
    expect(wrapper.find('.view-switch').exists()).toBe(false)
    wrapper.unmount()
  })

  /** Holds the pointer on the "homelab" title for the long press. */
  async function longPress(wrapper: ReturnType<typeof mount>, ms = 800, keepFakeClock = false) {
    vi.useFakeTimers()
    const title = wrapper.find('.homelab-title')
    await title.trigger('pointerdown', { button: 0, isPrimary: true, clientX: 5, clientY: 5 })
    vi.advanceTimersByTime(ms)
    await title.trigger('pointerup')
    if (!keepFakeClock) vi.useRealTimers()
    await flushPromises()
  }

  it('a long press on the title checks the tunnel by hand: the mark is set, the lab view comes on', async () => {
    setSite(SITE)
    const fetchMock = stubFetch(DOC, true, { lab: 'up' })
    const { wrapper, ws } = await mountLive()
    ws.receive({ type: 'here', home: false })
    await flushPromises()
    expect(wrapper.find('.view-switch').exists()).toBe(false)
    await longPress(wrapper)
    expect(localStorage.getItem('lab-status.lab')).toBe('1')
    expect(fetchMock.calls).toEqual(['https://status.example.net/api/tiles'])
    expect(wrapper.find('.view-switch').exists()).toBe(true)
    expect(wrapper.find('.lab-app').exists()).toBe(true)
    expect(wrapper.find('.lab-toast').exists()).toBe(false)
    wrapper.unmount()
  })

  it('a long press in a remembered browser checks again and keeps the mark', async () => {
    setSite(SITE)
    localStorage.setItem('lab-status.lab', '1')
    stubFetch(DOC, true, { lab: 'down' })
    const { wrapper, ws } = await mountLive()
    ws.receive({ type: 'here', home: false })
    await flushPromises()
    await longPress(wrapper)
    expect(localStorage.getItem('lab-status.lab')).toBe('1')
    expect(wrapper.find('.view-switch').exists()).toBe(false)
    expect(wrapper.find('.lab-toast').text()).toBe('Домашня мережа недосяжна')
    wrapper.unmount()
  })

  it('a long press keeps a switch set to "public" by hand', async () => {
    setSite(SITE)
    const fetchMock = stubFetch(DOC, true, { lab: 'up' })
    const { wrapper, ws } = await mountLive()
    ws.receive({ type: 'here', home: true })
    await flushPromises()
    await wrapper.find('.view-switch').trigger('keydown', { key: ' ' })
    await flushPromises()
    expect(wrapper.find('.view-switch').attributes('aria-checked')).toBe('false')
    await longPress(wrapper)
    expect(fetchMock.calls).toHaveLength(2)
    expect(wrapper.find('.view-switch').attributes('aria-checked')).toBe('false')
    expect(wrapper.find('.lab-app').exists()).toBe(false)
    expect(wrapper.find('.lab-toast').exists()).toBe(false)
    wrapper.unmount()
  })

  it('before the service has said where this browser is, nothing is read; at home, one read for the lab view', async () => {
    setSite(SITE)
    localStorage.setItem('lab-status.lab', '1')
    const fetchMock = stubFetch(DOC, true, { lab: 'up' })
    const { wrapper, ws } = await mountLive()
    await flushPromises()
    expect(fetchMock.calls).toEqual([])
    ws.receive({ type: 'here', home: true })
    await flushPromises()
    expect(fetchMock.calls).toEqual(['https://status.example.net/api/tiles'])
    wrapper.unmount()
  })

  it('a short press or a drag on the title does nothing', async () => {
    setSite(SITE)
    const fetchMock = stubFetch(DOC, true, { lab: 'up' })
    const { wrapper, ws } = await mountLive()
    ws.receive({ type: 'here', home: false })
    await flushPromises()
    await longPress(wrapper, 300)
    vi.useFakeTimers()
    const title = wrapper.find('.homelab-title')
    await title.trigger('pointerdown', { button: 0, isPrimary: true, clientX: 5, clientY: 5 })
    await title.trigger('pointermove', { clientX: 5, clientY: 40 })
    vi.advanceTimersByTime(1000)
    vi.useRealTimers()
    await flushPromises()
    expect(fetchMock.calls).toEqual([])
    expect(localStorage.getItem('lab-status.lab')).toBeNull()
    wrapper.unmount()
  })

  it('a failed check by hand stores nothing, says so for a few seconds and stays public', async () => {
    setSite(SITE)
    stubFetch(DOC, true, { lab: 'down' })
    const { wrapper, ws } = await mountLive()
    ws.receive({ type: 'here', home: false })
    await flushPromises()
    await longPress(wrapper, 800, true)
    expect(wrapper.find('.view-switch').exists()).toBe(false)
    expect(localStorage.getItem('lab-status.lab')).toBeNull()
    expect(wrapper.find('.lab-toast').text()).toBe('Домашня мережа недосяжна')
    vi.advanceTimersByTime(4100)
    vi.useRealTimers()
    await flushPromises()
    const toast = wrapper.find('.lab-toast')
    // Gone, or fading out (the test DOM never ends a CSS transition).
    expect(!toast.exists() || toast.classes().includes('lab-fade-leave-active')).toBe(true)
    wrapper.unmount()
  })

  it('a failed fallback check shows no switch', async () => {
    setSite(SITE)
    localStorage.setItem('lab-status.lab', '1')
    stubFetch(DOC, true, { lab: 'down' })
    const { wrapper, ws } = await mountLive()
    ws.receive({ type: 'here', home: false })
    await flushPromises()
    expect(wrapper.find('.view-switch').exists()).toBe(false)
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
    expect(wrapper.text()).toContain('4 машини · 7 гостей (1 зупинено) · 19 контейнерів')
    expect(wrapper.find('.tiles-wrap button').exists()).toBe(false)
    expect(wrapper.find('nav').exists()).toBe(false)
    expect(wrapper.find('.home-lost').exists()).toBe(false)
    expect(ws.sent).toEqual([])
    wrapper.unmount()
    expect(ws.closed).toBe(true)
  })

  it('a public service is a raised link to its internet address; the other tiles lie flat', async () => {
    stubFetch(DOC)
    const doc = { ...DOC, tiles: [tile('grafana', 0, 0, { publicUrl: 'https://grafana.example.com/' }), ...DOC.tiles.slice(1)] }
    const { wrapper } = await mountLive(doc)
    const links = wrapper.findAll('a.tile[href]')
    expect(links.map((a) => a.attributes('href'))).toEqual(['https://grafana.example.com/'])
    expect(links[0].classes()).toContain('tile-raised')
    // Marked by a small globe in the dot's place and the domain under the name.
    expect(links[0].find('.tile-globe').classes()).toContain('globe-up')
    expect(links[0].find('.tile-dot').exists()).toBe(false)
    expect(links[0].find('.tile-sub').text()).toBe('grafana.example.com')
    // The others: no address, a group named with its state, lying flat.
    const flat = wrapper.findAll('.tile:not([href])')
    expect(flat).toHaveLength(3)
    expect(flat.every((el) => el.attributes('role') === 'group' && !el.classes().includes('tile-raised'))).toBe(true)
    // A public service that does not answer lies flat and dim, still a link.
    const down = { ...doc, tiles: [tile('grafana', 0, 0, { publicUrl: 'https://grafana.example.com/', status: { up: false, ms: null, since: null } })] }
    const ws = FakeWebSocket.latest()
    ws.receive({ type: 'doc', sentAt: '2026-01-02T10:15:01Z', doc: down })
    await flushPromises()
    expect(wrapper.find('a.tile').classes()).toEqual(expect.arrayContaining(['tile-down']))
    expect(wrapper.find('a.tile').classes()).not.toContain('tile-raised')
    wrapper.unmount()
  })

  it('marks a published service that is not checked by a dim globe; a checked one glows with each round', async () => {
    stubFetch(DOC)
    const doc = {
      ...DOC,
      tiles: [
        tile('grafana', 0, 0, { publicUrl: 'https://grafana.example.com/' }),
        tile('docs', 1, 0, { check: false, status: null, publicUrl: 'https://docs.example.com/' }),
      ],
    }
    const { wrapper, ws } = await mountLive(doc)
    const [own, foreign] = wrapper.findAll('a.tile').map((a) => a.find('.tile-globe'))
    expect(own.classes()).toEqual(expect.arrayContaining(['globe-own', 'globe-up', 'is-pulse']))
    expect(foreign.classes()).toContain('globe-foreign')
    expect(foreign.classes()).not.toContain('is-pulse')
    const first = wrapper.find('.tile-globe').element
    ws.receive({ type: 'doc', sentAt: '2026-01-02T10:16:01Z', doc: { ...doc, updatedAt: '2026-01-02T10:16:00Z' } })
    await flushPromises()
    // A new round re-creates the glowing globe, so its glow runs again.
    expect(wrapper.find('.tile-globe').element).not.toBe(first)
    wrapper.unmount()
  })

  it('while home is not connected, a public service stays a link and every state is unknown', async () => {
    stubFetch(DOC)
    const doc = { ...DOC, tiles: [tile('grafana', 0, 0, { publicUrl: 'https://grafana.example.com/' }), ...DOC.tiles.slice(1)] }
    const { wrapper, ws } = await mountLive(doc)
    ws.receive({ type: 'home', online: false, since: new Date(2026, 0, 2, 10, 20).toISOString() })
    await flushPromises()
    const link = wrapper.find('a.tile')
    expect(link.attributes('href')).toBe('https://grafana.example.com/')
    expect(link.classes()).toContain('tile-raised')
    expect(wrapper.findAll('.tile-dot').every((d) => d.classes().includes('dot-unknown'))).toBe(true)
    expect(link.find('.tile-globe').classes()).toContain('globe-unknown')
    expect(wrapper.findAll('.tile-down')).toHaveLength(0)
    wrapper.unmount()
  })

  it('updates in place when home sends a new document', async () => {
    stubFetch(DOC)
    const { wrapper, ws } = await mountLive()
    ws.receive({ type: 'doc', sentAt: '2026-01-02T10:15:01Z', doc: { ...DOC, tiles: [tile('grafana', 0, 0)] } })
    await flushPromises()
    expect(wrapper.findAll('.tile')).toHaveLength(1)
    wrapper.unmount()
  })

  it('while home is not connected, keeps the last data with every state unknown, and no banner moves the page', async () => {
    stubFetch(DOC)
    const { wrapper, ws } = await mountLive()
    const since = new Date(2026, 0, 2, 10, 20)
    ws.receive({ type: 'home', online: false, since: since.toISOString() })
    await flushPromises()
    expect(wrapper.find('.home-lost').exists()).toBe(false)
    expect(wrapper.text()).not.toContain("Дім не на зв'язку")
    expect(wrapper.findAll('.tile')).toHaveLength(4)
    expect(wrapper.findAll('.dot-up')).toHaveLength(0)
    ws.receive({ type: 'home', online: true, since: null })
    await flushPromises()
    expect(wrapper.findAll('.dot-up').length).toBeGreaterThan(0)
    wrapper.unmount()
  })

  it('counts home as not connected after 30 s without a message', async () => {
    vi.useFakeTimers()
    stubFetch(DOC)
    const { wrapper, ws } = await mountLive()
    await vi.advanceTimersByTimeAsync(20_000)
    ws.receive({ type: 'alive', sentAt: new Date().toISOString() })
    await vi.advanceTimersByTimeAsync(25_000)
    expect(wrapper.findAll('.dot-up').length).toBeGreaterThan(0)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(wrapper.findAll('.dot-up')).toHaveLength(0)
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
