import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import AppHeader from './AppHeader.vue'

const props = {
  page: 'hosts' as const,
  counts: { machines: 6, guests: 8, stoppedGuests: 1, containers: 28 },
  refreshing: false,
  updatedAt: null,
  arpPhase: 'live' as const,
  arpDisconnected: 0,
}

describe('AppHeader', () => {
  it('shows the view switch, on "lab", only when the public view is configured', () => {
    expect(mount(AppHeader, { props }).find('.view-switch').exists()).toBe(false)
    const view = mount(AppHeader, { props: { ...props, publicUrl: 'https://public.example.org/' } }).find('.view-switch')
    expect(view.attributes('role')).toBe('switch')
    expect(view.attributes('aria-checked')).toBe('true')
  })

  it('as the one page\'s header, the view switch changes the view in place; the public view keeps the page switch\'s place', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    const wrapper = mount(AppHeader, { props: { ...props, embedded: true, switchShown: true } })
    await wrapper.find('.view-switch').trigger('keydown', { key: ' ' })
    expect(wrapper.emitted('toggle')).toHaveLength(1)
    expect(assign).not.toHaveBeenCalled()
    // Not shown while home is not reachable.
    await wrapper.setProps({ switchShown: false })
    expect(wrapper.find('.view-switch').exists()).toBe(false)
    // The public view: totals of its own, the page switch hidden and without addresses, no refresh block.
    await wrapper.setProps({ idle: true, view: 'public', summaryText: '3 machines' })
    expect(wrapper.text()).toContain('3 machines')
    const pages = wrapper.find('.header-bar-pages')
    expect(pages.classes()).toContain('is-idle')
    expect(pages.attributes('aria-hidden')).toBe('true')
    expect(pages.findAll('a')).toHaveLength(0)
    expect(wrapper.find('.refresh-clock').exists()).toBe(false)
    vi.unstubAllGlobals()
  })

  it('shows the summary and links the four pages in order', () => {
    const wrapper = mount(AppHeader, { props })
    expect(wrapper.text()).toContain('6 machines · 8 guests (1 stopped) · 28 containers')
    const items = wrapper.findAll('.switch-item')
    expect(items.map((a) => a.attributes('href'))).toEqual(['#/', '#/hosts', '#/topology', '#/arp'])
    expect(items.map((a) => a.text())).toEqual(['Home', 'Hosts', 'Topology', 'ARP'])
    expect(wrapper.find('[aria-current="page"]').text()).toBe('Hosts')
  })

  it('moves the thumb to the current page', () => {
    for (const page of ['home', 'hosts', 'topology', 'arp'] as const) {
      const wrapper = mount(AppHeader, { props: { ...props, page } })
      expect(wrapper.find('.page-switch').classes()).toContain(`on-${page}`)
      expect(wrapper.findAll('[aria-current="page"]')).toHaveLength(1)
    }
    expect(mount(AppHeader, { props: { ...props, page: 'topology' } }).find('[aria-current="page"]').text()).toBe('Topology')
  })

  it('shows the refresh block on Hosts and Topology, the live state on ARP', () => {
    const on = (page: 'hosts' | 'topology' | 'arp') => mount(AppHeader, { props: { ...props, page } })
    expect(on('hosts').find('.refresh-btn').exists()).toBe(true)
    expect(on('topology').find('.refresh-btn').exists()).toBe(true)
    expect(on('arp').find('.refresh-btn').exists()).toBe(false)
    expect(on('arp').find('.arp-live').text()).toBe('live')
  })

  it('counts disconnected ARP entries on the ARP tab, hidden when there are none', () => {
    expect(mount(AppHeader, { props }).find('.switch-badge').exists()).toBe(false)
    const badge = mount(AppHeader, { props: { ...props, arpDisconnected: 3 } }).find('.switch-badge')
    expect(badge.text()).toMatch(/^3/)
    expect(badge.find('[role="tooltip"]').text()).toBe('3 addresses do not answer: ARP status failed or incomplete, or the guest is stopped')
  })

  it('has no "rendered" text: the time sits in the refresh block', () => {
    const wrapper = mount(AppHeader, { props: { ...props, updatedAt: new Date('2026-11-17T06:46:29Z') } })
    expect(wrapper.text()).not.toMatch(/rendered/i)
    expect(wrapper.find('.header-bar-right .refresh-btn .updated-time').exists()).toBe(true)
  })
})
