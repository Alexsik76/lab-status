import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SourceStatuses } from '../composables/useSourceStatuses'
import RefreshClock from './RefreshClock.vue'

const NOW = Date.parse('2026-11-17T01:00:00Z')
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString()
/** Local HH:MM:SS of the moment `seconds` before NOW (the tests run in any time zone). */
const hhmmss = (seconds: number) => {
  const d = new Date(NOW - seconds * 1000)
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':')
}

const polled = (seconds: number, periodS = 300, state: 'live' | 'error' = 'live', error: string | null = null) => ({
  state,
  error,
  updatedAt: ago(seconds),
  periodS,
})

const statuses = (inventoryAge: number, extra: SourceStatuses = {}): SourceStatuses => ({
  inventory: polled(inventoryAge),
  services: polled(40, 180),
  proxmox: polled(3, 15),
  metrics: polled(20, 60),
  containers: { ...polled(100), state: 'live' },
  arp: { state: 'live', error: null },
  ...extra,
})

const mountClock = (s: SourceStatuses, streamState = 'open') =>
  mount(RefreshClock, { props: { statuses: s, streamState: streamState as 'open' } })

/** Lit or unlit by the diamond's fill: a colour or none. */
const pattern = (wrapper: ReturnType<typeof mountClock>) =>
  wrapper.findAll('svg polygon.bit').map((b) => (b.attributes('fill') === 'none' ? '0' : '1')).join('')
const bitColor = (wrapper: ReturnType<typeof mountClock>) =>
  (wrapper.find('.refresh-btn').element as HTMLElement).style.getPropertyValue('--bit-color')

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(() => vi.useRealTimers())

describe('RefreshClock', () => {
  it('shows the inventory age in binary, most significant bit left', () => {
    expect(pattern(mountClock(statuses(0)))).toBe('000000000')
    expect(pattern(mountClock(statuses(5)))).toBe('000000101')
    expect(pattern(mountClock(statuses(300)))).toBe('100101100')
    expect(pattern(mountClock(statuses(600)))).toBe('111111111') // above 511: all lit
  })

  it('draws one inline SVG of nine diamonds, 6 px wide, 7 px apart, most significant left', () => {
    const wrapper = mountClock(statuses(5))
    const svgs = wrapper.findAll('.refresh-btn svg')
    expect(svgs).toHaveLength(1)
    const svg = svgs[0]
    expect([svg.attributes('width'), svg.attributes('height'), svg.attributes('viewBox')]).toEqual([
      '63',
      '13',
      '-0.5 -0.5 63 13',
    ])
    const diamonds = svg.findAll('polygon.bit')
    expect(diamonds).toHaveLength(9)
    expect(diamonds[0].attributes('points')).toBe('3,3 6,6 3,9 0,6')
    expect(diamonds[8].attributes('points')).toBe('59,3 62,6 59,9 56,6')
    expect(diamonds.map((d) => d.attributes('data-bit'))).toEqual(['8', '7', '6', '5', '4', '3', '2', '1', '0'])
    // Lit: filled and outlined with the current colour; unlit: no fill, the CSS grey outline.
    const colour = bitColor(wrapper)
    expect(colour).toMatch(/^rgb\(/)
    expect(diamonds[8].attributes()).toMatchObject({ fill: colour, stroke: colour })
    expect(diamonds[0].attributes('fill')).toBe('none')
    expect(diamonds[0].attributes('stroke')).toBeUndefined()
    expect(wrapper.find('.refresh-btn span.bit').exists()).toBe(false)
  })

  it('takes the bit count from the inventory period', () => {
    expect(mountClock(statuses(0)).findAll('svg polygon.bit')).toHaveLength(9)
    const short = mountClock({ ...statuses(0), inventory: polled(3, 15) })
    expect(short.findAll('svg polygon.bit')).toHaveLength(4)
    expect(pattern(short)).toBe('0011')
    expect(mountClock({}).findAll('svg polygon.bit')).toHaveLength(9) // no status yet: the default period
  })

  it('colours the lit bits by the fraction of the period elapsed', () => {
    expect(bitColor(mountClock(statuses(0)))).toBe('rgb(52, 211, 84)')
    expect(bitColor(mountClock(statuses(150)))).toBe('rgb(245, 204, 30)')
    expect(bitColor(mountClock(statuses(300)))).toBe('rgb(240, 78, 38)')
    expect(bitColor(mountClock(statuses(420)))).toBe('rgb(240, 78, 38)')
  })

  it('turns orange-red when any source is in error, whatever the age', () => {
    const wrapper = mountClock(statuses(10, { proxmox: polled(30, 15, 'error', 'Proxmox is unreachable.') }))
    expect(bitColor(wrapper)).toBe('rgb(240, 78, 38)')
    expect(wrapper.find('.refresh-btn').classes()).toContain('has-error')
    // A partial failure (live with an error) is not a source in error.
    const partial = mountClock(statuses(0, { inventory: polled(0, 300, 'live', 'NetBox is unreachable.') }))
    expect(bitColor(partial)).toBe('rgb(52, 211, 84)')
  })

  it('is a button that asks for a refresh, with an accessible label', async () => {
    const wrapper = mountClock(statuses(42))
    const button = wrapper.find('button.refresh-btn')
    expect(button.attributes('aria-label')).toBe(`Refresh, data 42 s old, updated ${hhmmss(42)}`)
    await button.trigger('click')
    expect(wrapper.emitted('refresh')).toHaveLength(1)
    expect(mountClock({}).find('button').attributes('aria-label')).toBe('Refresh, data age unknown')
  })

  it('is one block: the clock on top, the HH:MM:SS of the inventory below', () => {
    const wrapper = mountClock(statuses(42))
    const button = wrapper.find('button.refresh-btn')
    const children = button.element.children
    expect([...children].map((c) => c.tagName.toLowerCase())).toEqual(['svg', 'span'])
    expect(button.find('svg').findAll('polygon.bit')).toHaveLength(9)
    expect(button.find('.updated-time').text()).toBe(hhmmss(42))
    expect(button.text()).not.toMatch(/rendered/i)
    expect(mountClock({}).find('.updated-time').text()).toBe('--:--:--')
  })

  it('falls back to the stored inventory time until the source reports', () => {
    const stored = new Date(NOW - 3600_000)
    const wrapper = mount(RefreshClock, { props: { statuses: {}, streamState: 'open', updatedAt: stored } })
    expect(wrapper.find('.updated-time').text()).toBe(hhmmss(3600))
  })

  it('starts the tooltip with the full date and time of the inventory', () => {
    const wrapper = mountClock(statuses(42))
    const tip = wrapper.find('[role="tooltip"]')
    const first = tip.element.firstElementChild as HTMLElement
    expect(first.className).toBe('tip-when')
    const d = new Date(NOW - 42_000)
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    expect(first.textContent).toBe(
      `${days[d.getDay()]} ${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()} · ${hhmmss(42)}`,
    )
  })

  it('sends the refresh from a click anywhere in the block', async () => {
    const wrapper = mountClock(statuses(42))
    await wrapper.find('.refresh-btn svg').trigger('click')
    await wrapper.find('.refresh-btn .updated-time').trigger('click')
    expect(wrapper.emitted('refresh')).toHaveLength(2)
  })

  it('lists every source in the tooltip', () => {
    const wrapper = mountClock(
      statuses(12, {
        proxmox: polled(75, 15, 'error', 'Proxmox is unreachable.'),
        containers: { ...polled(5), state: 'live', error: 'docker-2: Portainer is unreachable.' },
        arp: { state: 'connecting', error: null },
      }),
    )
    const tip = wrapper.find('[role="tooltip"]')
    expect(wrapper.find('button').attributes('aria-describedby')).toBe(tip.attributes('id'))
    expect(tip.findAll('.tip-line').map((l) => l.text())).toEqual([
      'NetBox inventory 12 s ago',
      'Service checks 40 s ago',
      'Proxmox 1 min 15 s ago · Proxmox is unreachable.',
      'Proxmox graphs 20 s ago',
      'Containers live · docker-2: Portainer is unreachable.',
      'ARP connecting',
      'Wi-Fi no data yet',
      'Zigbee no data yet',
      'Storage no data yet',
    ])
    expect(mountClock({}).findAll('.tip-line').map((l) => l.text())[0]).toBe('NetBox inventory no data yet')
  })

  it('counts with real time once per second', async () => {
    const wrapper = mountClock(statuses(10))
    vi.advanceTimersByTime(3000)
    await wrapper.vm.$nextTick()
    expect(wrapper.find('button').attributes('aria-label')).toBe(`Refresh, data 13 s old, updated ${hhmmss(10)}`)
    expect(pattern(wrapper)).toBe('000001101')
  })

  it('does not redraw while the stream is paused, and catches up when it resumes', async () => {
    const wrapper = mountClock(statuses(10), 'paused')
    vi.advanceTimersByTime(5000)
    await wrapper.vm.$nextTick()
    expect(wrapper.find('button').attributes('aria-label')).toBe(`Refresh, data 10 s old, updated ${hhmmss(10)}`)
    expect(wrapper.find('.tip-line[data-source="arp"]').text()).toBe('ARP paused')
    await wrapper.setProps({ streamState: 'open' })
    expect(wrapper.find('button').attributes('aria-label')).toBe(`Refresh, data 15 s old, updated ${hhmmss(10)}`)
  })

  it('returns to zero when a new updatedAt arrives', async () => {
    const wrapper = mountClock(statuses(250))
    expect(pattern(wrapper)).not.toBe('000000000')
    await wrapper.setProps({ statuses: statuses(0) })
    expect(pattern(wrapper)).toBe('000000000')
  })

  it('is busy, not dimmed, while a refresh is being sent, and ignores a click meanwhile', async () => {
    const wrapper = mount(RefreshClock, { props: { statuses: statuses(250), streamState: 'open', refreshing: true } })
    expect(wrapper.find('button').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('button').attributes('aria-busy')).toBe('true')
    await wrapper.find('button').trigger('click')
    expect(wrapper.emitted('refresh')).toBeUndefined()
    expect(pattern(wrapper)).not.toBe('000000000')
  })

  it('returns to zero at the click and counts from it until newer data arrives', async () => {
    const wrapper = mountClock(statuses(250))
    await wrapper.find('button').trigger('click')
    expect(wrapper.emitted('refresh')).toHaveLength(1)
    expect(pattern(wrapper)).toBe('000000000')
    expect(wrapper.find('.updated-time').text()).toBe(hhmmss(0))
    await vi.advanceTimersByTimeAsync(3_000)
    expect(wrapper.find('button').attributes('aria-label')).toBe(`Refresh, data 3 s old, updated ${hhmmss(0)}`)
    // The fresh inventory (read 1 s after the click) takes over.
    await wrapper.setProps({ statuses: statuses(-1) })
    expect(wrapper.find('button').attributes('aria-label')).toBe(`Refresh, data 2 s old, updated ${hhmmss(-1)}`)
    // An answer older than the click (e.g. a status re-sent on reconnect) does not.
    await wrapper.find('button').trigger('click')
    await wrapper.setProps({ statuses: statuses(60) })
    expect(pattern(wrapper)).toBe('000000000')
  })
})
