import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'
import { powerView, truenasView } from '../presentation/panels'
import InfoPanels from './InfoPanels.vue'
import { lang } from '../i18n'

// The texts checked here are the Ukrainian ones.
beforeEach(() => {
  lang.value = 'uk'
})

const NOW = new Date('2026-01-10T12:00:00Z')

describe('InfoPanels', () => {
  it('renders nothing without any source', () => {
    const wrapper = mount(InfoPanels, { props: { wan: null, proxmox: null, truenas: null, power: null } })
    expect(wrapper.find('.panels').exists()).toBe(false)
  })

  it('renders only the panels whose source runs', () => {
    const truenas = truenasView([{ name: 'tank', status: 'ONLINE', healthy: true, size: 100, allocated: 85 }], null, true, NOW)
    const power = powerView(
      { pv: 0, grid: 900, load: 600, battery: -300, soc: 80, batteryTemp: null, gridUp: true, gridChangedAt: null, runtimeS: null },
      null, true, NOW,
    )
    const wrapper = mount(InfoPanels, { props: { wan: null, proxmox: null, truenas, power } })
    expect(wrapper.findAll('section').map((s) => s.attributes('aria-label'))).toEqual(['Сховище TrueNAS', 'Живлення'])
    expect(wrapper.find('.bar i').classes()).toContain('fill-warn')
    expect(wrapper.find('.c-grid').classes()).toContain('run-in')
    expect(wrapper.find('.c-bat').classes()).toContain('run-out')
    expect(wrapper.text()).toContain('мережа є')
  })
})
