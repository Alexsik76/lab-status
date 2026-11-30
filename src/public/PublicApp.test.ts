import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import PublicApp from './PublicApp.vue'
import { countsLine, parsePublic, PUBLIC_URL } from './api'

const DOC = {
  services: [
    { name: 'Grafana', url: 'https://grafana.example.org', state: 'up' },
    { name: 'Recipes', url: 'https://recipes.example.org', state: 'down' },
    { name: 'Wiki', url: 'https://wiki.example.org', state: 'unknown' },
  ],
  counts: { machines: 4, guests: 7, containers: 19, services: { up: 11, total: 12 } },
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
    const doc = parsePublic({
      ...DOC,
      services: [{ ...DOC.services[0], ip: '192.0.2.1', mac: '00:00:5E:00:53:01' }],
      extra: 'secret',
    })
    expect(doc.services).toEqual([DOC.services[0]])
    expect(Object.keys(doc).sort()).toEqual(['counts', 'panels', 'services', 'updatedAt'])
  })

  it('drops entries without an http(s) URL or a name', () => {
    const doc = parsePublic({
      services: [
        { name: 'X', url: 'javascript:alert(1)', state: 'up' },
        { name: '', url: 'https://a.example.org', state: 'up' },
        { name: 'Y', url: 'https://y.example.org/', state: 'weird' },
      ],
    })
    expect(doc.services).toEqual([{ name: 'Y', url: 'https://y.example.org', state: 'unknown' }])
    expect(doc.counts).toEqual({ machines: null, guests: null, containers: null, services: { up: 0, total: 0 } })
  })

  it('writes the counts line', () => {
    expect(countsLine(DOC.counts)).toBe('4 machines · 7 guests · 19 containers')
  })
})

describe('PublicApp', () => {
  it('reads only the public endpoint and shows each public service', async () => {
    const fetchMock = stubFetch(DOC)
    const wrapper = mount(PublicApp)
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect((fetchMock.mock.calls[0] as unknown[])[0]).toBe(PUBLIC_URL)
    const links = wrapper.findAll('a.tile')
    expect(links.map((a) => a.attributes('href'))).toEqual(DOC.services.map((s) => s.url))
    expect(links[0].attributes('target')).toBe('_blank')
    expect(links[1].find('.tile-body').classes()).toContain('is-down')
    expect(wrapper.text()).toContain('4 machines · 7 guests · 19 containers')
    expect(wrapper.text()).toContain('служби працюють: 11 з 12')
    wrapper.unmount()
  })

  it('says so when there are no public services', async () => {
    stubFetch({ ...DOC, services: [] })
    const wrapper = mount(PublicApp)
    await flushPromises()
    expect(wrapper.text()).toContain('Публічних служб немає.')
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
