import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import PublicApp from './PublicApp.vue'
import { countsLine, parsePublic, PUBLIC_URL } from './api'

const tile = (id: string, col: number, row: number, extra: Record<string, unknown> = {}) => ({
  id, name: id, url: `https://${id}.example.org`, icon: null, col, row, check: true,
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

function stubFetch(body: unknown, ok = true) {
  const fetchMock = vi.fn(async () => ({ ok, status: ok ? 200 : 503, json: async () => body }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('parsePublic', () => {
  it('keeps only the allowed fields', () => {
    const doc = parsePublic({ ...DOC, tiles: [{ ...DOC.tiles[0], clicks: 9, pinned: true }], extra: 'x' })
    expect(doc.tiles).toEqual([DOC.tiles[0]])
    expect(Object.keys(doc).sort()).toEqual(['counts', 'tiles', 'updatedAt'])
  })

  it('drops tiles without an http(s) URL, a name or a free cell, and unsafe icons', () => {
    const doc = parsePublic({
      tiles: [
        tile('a', 0, 0, { url: 'javascript:alert(1)' }),
        tile('b', 0, 0, { name: '' }),
        tile('c', 0, 0, { icon: 'javascript:x' }),
        tile('d', 0, 0),
        tile('e', 1, 0, { icon: 'data:image/png;base64,AAAA' }),
      ],
    })
    expect(doc.tiles.map((t) => [t.id, t.icon])).toEqual([['c', null], ['e', 'data:image/png;base64,AAAA']])
    expect(doc.counts).toEqual({ machines: null, guests: null, containers: null })
  })

  it('writes the counts line', () => {
    expect(countsLine(DOC.counts)).toBe('4 machines · 7 guests · 19 containers')
  })
})

describe('PublicApp', () => {
  it('reads only the public endpoint and shows each tile as a link, read-only', async () => {
    const fetchMock = stubFetch(DOC)
    const wrapper = mount(PublicApp)
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect((fetchMock.mock.calls[0] as unknown[])[0]).toBe(PUBLIC_URL)
    const links = wrapper.findAll('a.tile')
    expect(links).toHaveLength(4)
    expect(links.map((a) => a.attributes('target'))).toEqual(['_blank', '_blank', '_blank', '_blank'])
    const recipes = links.find((a) => a.attributes('href') === 'https://recipes.example.org')!
    expect(recipes.find('.tile-body').classes()).toContain('is-down')
    expect(recipes.attributes('aria-label')).toBe('recipes: недоступна')
    expect(wrapper.text()).toContain('4 machines · 7 guests · 19 containers')
    expect(wrapper.find('button').exists()).toBe(false)
    expect(wrapper.find('nav').exists()).toBe(false)
    wrapper.unmount()
  })

  it('says so when there are no tiles', async () => {
    stubFetch({ ...DOC, tiles: [] })
    const wrapper = mount(PublicApp)
    await flushPromises()
    expect(wrapper.text()).toContain('Плиток немає.')
    wrapper.unmount()
  })

  it('says so when the data cannot be read', async () => {
    stubFetch({}, false)
    const wrapper = mount(PublicApp)
    await flushPromises()
    expect(wrapper.text()).toContain('Дані тимчасово недоступні.')
    wrapper.unmount()
  })
})
