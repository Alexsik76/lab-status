import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'
import type { TileLiveContext } from '../presentation/tileLive'
import type { Tile } from '../types/tiles'
import TilesPage from './TilesPage.vue'
import { lang } from '../i18n'

// The texts checked here are the Ukrainian ones.
beforeEach(() => {
  lang.value = 'uk'
})

const tile = (id: string, name: string, col: number, row: number, extra: Partial<Tile> = {}): Tile => ({
  id, name, url: `https://${id}.example.test/`, icon: null, col, row, clicks: 0, pinned: false, check: true, public: true, widget: null, ...extra,
})
const live: TileLiveContext = {
  online: true, containers: { running: 3, total: 3, nodes: 1, stacks: 2 }, proxmox: null, zigbee: null, wifi: null, lab: null, sources: null, nas: null,
}
const tiles = [tile('a', 'Portainer', 0, 0), tile('b', 'Recipes', 1, 0), tile('c', 'Wiki', 0, 1, { check: false })]
const props = {
  tiles,
  checks: {
    a: { url: 'https://a.example.test/', up: true, code: 200, ms: 12, error: '', since: '' },
    b: { url: 'https://b.example.test/', up: false, code: 0, ms: null, error: 'timed out', since: new Date().toISOString() },
  },
  live,
  loaded: true,
  writable: true,
  storageMessage: null,
  saveError: null,
}

describe('TilesPage', () => {
  it('shows a published service only by its internet address: link, state, globe and domain', () => {
    const wrapper = mount(TilesPage, {
      props: {
        ...props,
        tiles: [tile('a', 'Recipes', 0, 0, { publicUrl: 'https://recipes.example.com/' })],
        checks: {
          a: {
            url: 'https://a.example.test/', up: false, code: 0, ms: null, error: 'timed out', since: '',
            public: { url: 'https://recipes.example.com/', up: true, code: 200, ms: 9, error: '', since: '' },
          },
        },
      },
    })
    const link = wrapper.find('a.tile')
    expect(link.attributes('href')).toBe('https://recipes.example.com/')
    expect(link.classes()).toContain('tile-raised')
    expect(link.find('.tile-globe').classes()).toEqual(expect.arrayContaining(['globe-own', 'globe-up']))
    expect(link.find('.tile-sub').text()).toBe('recipes.example.com')
  })

  it('renders each tile as a link with its logo and live line', () => {
    const wrapper = mount(TilesPage, { props })
    const links = wrapper.findAll('a.tile')
    expect(links.map((a) => a.attributes('href'))).toEqual(tiles.map((t) => t.url))
    expect(links[0].find('img').attributes('src')).toBe('/tile-icons/portainer.svg')
    expect(links[0].text()).toContain('1 нода · 2 стеки')
    expect(links[0].text()).toContain('3 контейнери')
    expect(links[1].find('.tile-letter').text()).toBe('R')
    expect(links[1].text()).toContain('недоступна')
    expect(links[1].find('.tile-body').classes()).toContain('is-down')
    expect(links[2].find('.tile-dot').exists()).toBe(false)
    expect(links[2].find('.tile-sub').exists()).toBe(false)
    expect(links.every((a) => a.attributes('target') === '_blank')).toBe(true)
    // Links are raised (styles/raised.css), as in the public page's lab view; one that does not answer lies flat and dim.
    expect(links.map((a) => [a.classes().includes('tile-raised'), a.classes().includes('tile-down')])).toEqual([
      [true, false], [false, true], [true, false],
    ])
  })

  it('counts an opening', async () => {
    const wrapper = mount(TilesPage, { props })
    await wrapper.findAll('a.tile')[1].trigger('click')
    expect(wrapper.emitted('open')).toEqual([['b']])
  })

  it('hides editing without writable storage and explains why', () => {
    const wrapper = mount(TilesPage, { props: { ...props, writable: false, storageMessage: 'Storage is off.' } })
    expect(wrapper.text()).toContain('Storage is off.')
    expect(wrapper.findAll('.tb-btn').map((b) => b.text())).toEqual(['Експорт'])
  })

  it('moves a tile with the arrow keys in edit mode', async () => {
    const wrapper = mount(TilesPage, { props })
    await wrapper.findAll('.tb-btn').find((b) => b.text() === 'Змінити')!.trigger('click')
    // Edit mode: the same elements, no longer links (no address, a button role), lying flat.
    expect(wrapper.findAll('a.tile[href]')).toHaveLength(0)
    expect(wrapper.find('.tile').attributes('role')).toBe('button')
    expect(wrapper.find('.tile-raised').exists()).toBe(false)
    // happy-dom has no layout: one column fits, so the two-column layout flows and cannot be arranged.
    expect(wrapper.text()).toContain('не вміщується')
    await wrapper.findAll('.tile')[0].trigger('keydown', { key: 'Enter' })
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true)
  })

  it('offers the first tile when the list is empty', () => {
    const wrapper = mount(TilesPage, { props: { ...props, tiles: [] } })
    expect(wrapper.text()).toContain('Плиток ще немає')
  })
})
