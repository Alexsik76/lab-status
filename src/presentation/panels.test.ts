import { describe, expect, it } from 'vitest'
import { parsePanels } from '../public/api'
import type { PowerData, WanData } from '../types/panels'
import {
  datacenterSummary,
  powerView,
  proxmoxView,
  rateText,
  spanText,
  truenasView,
  wanChart,
  wanView,
  wattText,
} from './panels'

const NOW = new Date('2026-01-10T12:00:00Z')
const t0 = NOW.getTime() / 1000

const wan: WanData = {
  running: true,
  rxBps: 42_600_000,
  txBps: 8_100_000,
  upSince: '2025-12-29T08:00:00Z',
  rttMs: 9.4,
  loss: 0,
  history: Array.from({ length: 60 }, (_, i) => [t0 - 3600 + i * 60, 20e6 + i * 1e5, 3e6] as [number, number, number]),
}

describe('panel texts', () => {
  it('formats rates, spans and power', () => {
    expect(rateText(42_600_000)).toEqual({ value: '42,6', unit: 'Мбіт/с' })
    expect(rateText(512_000)).toEqual({ value: '512', unit: 'кбіт/с' })
    expect(rateText(1_250_000_000)).toEqual({ value: '1,25', unit: 'Гбіт/с' })
    expect(spanText(12 * 86400 + 4 * 3600 + 120)).toBe('12 д 4 год')
    expect(spanText(6000)).toBe('1 год 40 хв')
    expect(spanText(20)).toBe('<1 хв')
    expect(wattText(310)).toBe('310 Вт')
    expect(wattText(-1240)).toBe('1,2 кВт')
  })
})

describe('wanView', () => {
  it('shows the link up with its rates, uptime and latency', () => {
    const v = wanView(wan, null, true, NOW)
    expect(v.badge).toEqual({ tone: 'up', text: 'працює' })
    expect(v.rx).toEqual({ value: '42,6', unit: 'Мбіт/с' })
    expect(v.uptime).toBe('без розривів 12 д 4 год')
    expect(v.latency).toBe('затримка 9 мс')
    expect(v.chart?.rx.line.startsWith('M')).toBe(true)
  })

  it('tells a down link, loss and a failed source apart', () => {
    expect(wanView({ ...wan, running: false }, null, true, NOW).badge.tone).toBe('down')
    expect(wanView({ ...wan, loss: 33 }, null, true, NOW).badge).toEqual({ tone: 'warn', text: 'втрати 33 %' })
    const failed = wanView(wan, { type: 'status', state: 'error', error: 'WAN: x', updatedAt: null, periodS: 10 }, true, NOW)
    expect(failed.badge).toEqual({ tone: 'down', text: 'дані застаріли', title: 'WAN: x' })
    expect(wanView(wan, null, false, NOW).badge.text).toBe('стан невідомий')
  })

  it('needs two points for a chart', () => {
    expect(wanChart([[t0, 1, 1]], NOW, 100, 50)).toBeNull()
  })
})

describe('Proxmox panel', () => {
  const resources = [
    { type: 'node', node: 'a', status: 'online', cpu: 0.05, maxcpu: 8, mem: 20e9, maxmem: 32e9 },
    { type: 'node', node: 'b', status: 'online', cpu: 0.15, maxcpu: 8, mem: 10e9, maxmem: 32e9 },
    { type: 'node', node: 'c', status: 'offline' },
    { type: 'qemu', node: 'a', status: 'running' },
    { type: 'lxc', node: 'b', status: 'stopped' },
    { type: 'lxc', node: 'b', status: 'stopped', template: 1 },
    { type: 'storage', storage: 's', node: 'a', shared: 1, status: 'available', disk: 1e12, maxdisk: 4e12 },
    { type: 'storage', storage: 's', node: 'b', shared: 1, status: 'available', disk: 1e12, maxdisk: 4e12 },
  ]
  const rrd = {
    a: [{ cpu: 0.1, memused: 1, memtotal: 2 }, { cpu: 0.2, memused: 1, memtotal: 2 }],
    b: [{ cpu: 0.3, memused: 1, memtotal: 2 }, { cpu: 0.4, memused: 2, memtotal: 2 }],
  }

  it('sums the online nodes and each storage once', () => {
    const s = datacenterSummary(resources, rrd)
    expect(s).toMatchObject({ nodes: 3, nodesOnline: 2, guests: 2, guestsRunning: 1, cores: 16, disk: 1e12, maxdisk: 4e12 })
    expect(s.cpu).toBeCloseTo(0.1)
    expect(s.cpuHistory.map((v) => +v.toFixed(2))).toEqual([0.2, 0.3])
    expect(s.memHistory).toEqual([0.5, 0.75])
  })

  it('draws three gauges and names the counts', () => {
    const v = proxmoxView(datacenterSummary(resources, rrd), null, true)!
    expect(v.gauges.map((g) => [g.label, g.pct])).toEqual([['CPU', 10], ['Пам’ять', 47], ['Сховище', 25]])
    expect(v.gauges[0].sub).toBe('з 16 ядер')
    expect(v.gauges[0].spark).toMatch(/^M/)
    expect(v.badge).toEqual({ tone: 'warn', text: '2 з 3 вузлів · 1 гість' })
  })
})

describe('truenasView', () => {
  const T = 2 ** 40
  it('lists every pool by size with warning colours', () => {
    const v = truenasView(
      [
        { name: 'small', status: 'ONLINE', healthy: true, size: T, allocated: 0.92 * T, disks: 1, scrubAt: '2026-01-09T12:00:00Z' },
        { name: 'big', status: 'ONLINE', healthy: true, size: 10 * T, allocated: 6 * T, disks: 4, scrubAt: '2026-01-07T11:00:00Z' },
      ],
      null,
      true,
      NOW,
    )!
    expect(v.pools.map((p) => [p.name, p.pct, p.tone])).toEqual([['big', 60, 'ok'], ['small', 92, 'down']])
    expect(v.pools[0].sub).toBe('6,0 ТБ з 10,0 ТБ · 4 диски')
    expect(v.badge).toEqual({ tone: 'up', text: 'пули справні' })
    expect(v.scrub).toBe('перевірка цілісності 3 дні тому')
  })

  it('names an unhealthy pool', () => {
    const v = truenasView([{ name: 'tank', status: 'DEGRADED', healthy: false, size: T, allocated: 0.85 * T }], null, true, NOW)!
    expect(v.badge).toEqual({ tone: 'down', text: 'tank: DEGRADED' })
    expect(v.pools[0]).toMatchObject({ tone: 'warn', problem: 'DEGRADED' })
  })
})

describe('powerView', () => {
  const outage: PowerData = {
    pv: 310, grid: 0, load: 540, battery: 230, soc: 64, batteryTemp: 16, gridUp: false,
    gridChangedAt: '2026-01-10T10:20:00Z', runtimeS: 9 * 3600 + 120,
  }
  it('shows an outage with its length and the battery estimate', () => {
    const v = powerView(outage, null, true, NOW)!
    expect(v.badge).toEqual({ tone: 'warn', text: 'мережі немає 1 год 40 хв' })
    expect(v.grid).toBe('немає')
    expect(v.flows).toEqual({ pv: 'in', grid: null, load: 'out', battery: 'in' })
    expect(v.runtime).toBe('вистачить приблизно на 9 год 2 хв')
    expect(v.battery).toBe('розряд 230 Вт · 16 °C')
  })
  it('with the grid up: export and charging run outwards, no estimate', () => {
    const v = powerView({ ...outage, gridUp: true, grid: -400, battery: -300, runtimeS: null }, null, true, NOW)!
    expect(v.badge).toEqual({ tone: 'up', text: 'мережа є' })
    expect(v.flows.grid).toBe('out')
    expect(v.flows.battery).toBe('out')
    expect(v.runtime).toBe('')
    expect(v.battery).toBe('заряд 300 Вт · 16 °C')
  })
  it('a source that never answered shows nothing', () => {
    expect(powerView(null, null, true, NOW)).toBeNull()
  })
})

describe('parsePanels', () => {
  it('copies typed fields only and drops malformed panels', () => {
    const p = parsePanels({
      wan: { running: true, rxBps: 5, txBps: 'x', history: [[1, 2, 3], [1, 'x', 3]], extra: 'no' },
      proxmox: 'nope',
      truenas: { pools: [{ name: 'tank', size: 10, allocated: 5, path: '/mnt/x' }, { size: 1 }] },
      power: null,
    })
    expect(p.wan).toEqual({ running: true, rxBps: 5, txBps: null, upSince: null, rttMs: null, loss: null, history: [[1, 2, 3]] })
    expect(p.proxmox).toBeNull()
    expect(p.truenas?.pools).toEqual([{ name: 'tank', status: null, healthy: null, size: 10, allocated: 5, disks: null, scrubAt: null }])
    expect(p.power).toBeNull()
    expect(parsePanels(undefined)).toEqual({ wan: null, proxmox: null, truenas: null, power: null })
  })
})
