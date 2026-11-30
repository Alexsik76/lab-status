import { beforeEach, describe, expect, it } from 'vitest'
import { buildSparkline } from '../domain/proxmox'
import type { TileCheck } from '../types/tiles'
import { agoText, nasStorage, truenasFill, plural, proxmoxSummary, sizeText, tileView, widgetText, type TileLiveContext } from './tileLive'
import { lang } from '../i18n'

// The texts checked here are the Ukrainian ones.
beforeEach(() => {
  lang.value = 'uk'
})

const NOW = new Date('2026-11-29T12:00:00Z')
const ctx: TileLiveContext = {
  online: true,
  containers: { running: 27, total: 28, nodes: 3, stacks: 12 },
  proxmox: { cpuPct: 6, spark: null },
  zigbee: 6,
  wifi: 9,
  lab: { machines: 5, guests: 8, containers: 21 },
  sources: { live: 8, total: 8 },
  nas: { used: 4.5 * 2 ** 40, total: 7 * 2 ** 40 },
}
const tile = { url: 'https://app.example.test/', check: true }
const check = (extra: Partial<TileCheck> = {}): TileCheck => ({
  url: 'https://app.example.test/',
  up: true,
  code: 200,
  ms: 41,
  error: '',
  since: '2026-11-29T11:00:00Z',
  ...extra,
})

describe('tile live line', () => {
  it('uses Ukrainian plural forms', () => {
    const forms = ['контейнер', 'контейнери', 'контейнерів'] as const
    expect([1, 2, 5, 11, 12, 21, 22, 25, 111].map((n) => plural(n, forms))).toEqual([
      'контейнер', 'контейнери', 'контейнерів', 'контейнерів', 'контейнерів', 'контейнер', 'контейнери', 'контейнерів', 'контейнерів',
    ])
  })

  it('says how long ago', () => {
    expect(agoText('2026-11-29T11:59:30Z', NOW)).toBe('<1 хв')
    expect(agoText('2026-11-29T11:46:00Z', NOW)).toBe('14 хв')
    expect(agoText('2026-11-29T09:00:00Z', NOW)).toBe('3 год')
    expect(agoText('2026-11-26T12:00:00Z', NOW)).toBe('3 дн')
    expect(agoText(null, NOW)).toBe('')
  })

  it('shows only the dot while reachable, the response time in the tooltip', () => {
    const view = tileView(tile, check(), null, ctx, NOW)
    expect(view).toMatchObject({ dot: 'up', down: false, text: '' })
    expect(view.title).toContain('HTTP 200, 41 мс')
  })

  it('shows since when a tile does not answer, with the reason in the tooltip', () => {
    const view = tileView(tile, check({ up: false, code: 0, ms: null, error: 'timed out', since: '2026-11-29T11:46:00Z' }), 'portainer', ctx, NOW)
    expect(view).toMatchObject({ dot: 'down', down: true, text: 'недоступна · 14 хв' })
    expect(view.title).toContain('час очікування вичерпано')
    expect(tileView(tile, check({ up: false, code: 502 }), null, ctx, NOW).title).toContain('HTTP 502')
  })

  it('shows special data instead of the time while reachable', () => {
    expect(tileView(tile, check(), 'portainer', ctx, NOW)).toMatchObject({ text: '3 ноди · 12 стеків', extra: '27 із 28 контейнерів' })
    expect(tileView(tile, check(), 'homeassistant', ctx, NOW).text).toBe('Zigbee 6 · Wi-Fi 9')
    expect(tileView(tile, check(), 'labstatus', ctx, NOW).text).toBe('8 джерел')
    expect(tileView(tile, check(), 'netbox', ctx, NOW).text).toBe('5 машин · 8 ВМ')
    expect(tileView(tile, check(), 'proxmox', ctx, NOW).text).toBe('CPU 6%')
    // No data from the source yet: the general status.
    expect(tileView(tile, check(), 'truenas', ctx, NOW).text).toBe('64% з 7,0 ТБ')
    expect(tileView(tile, check(), 'portainer', { ...ctx, containers: null }, NOW).text).toBe('')
  })

  it('unchecked tiles show no dot and no line, or their special data', () => {
    expect(tileView({ ...tile, check: false }, undefined, null, ctx, NOW)).toMatchObject({ dot: null, text: '' })
    expect(tileView({ ...tile, check: false }, undefined, 'homeassistant', ctx, NOW).text).toBe('Zigbee 6 · Wi-Fi 9')
  })

  it('is unknown while the stream is down, before the first check, or for a changed address', () => {
    expect(tileView(tile, check(), null, { ...ctx, online: false }, NOW)).toMatchObject({ dot: 'unknown', text: 'стан невідомий' })
    expect(tileView(tile, undefined, null, ctx, NOW)).toMatchObject({ dot: 'unknown', text: '' })
    expect(tileView(tile, check({ url: 'https://old.example.test/' }), null, ctx, NOW).dot).toBe('unknown')
  })

  it('omits a part of the Home Assistant line without data', () => {
    expect(widgetText('homeassistant', { ...ctx, wifi: null })?.text).toBe('Zigbee 6')
    expect(widgetText('homeassistant', { ...ctx, wifi: null, zigbee: null })).toBeNull()
  })
})

describe('proxmoxSummary', () => {
  it('weights node load by CPU count and averages the hour', () => {
    const resources = [
      { type: 'node', node: 'pve-a', status: 'online', cpu: 0.1, maxcpu: 4 },
      { type: 'node', node: 'pve-b', status: 'online', cpu: 0.4, maxcpu: 12 },
      { type: 'node', node: 'pve-c', status: 'offline', cpu: 0, maxcpu: 8 },
      { type: 'qemu', node: 'pve-a', name: 'vm', cpu: 0.9 },
    ]
    const rrd = { 'pve-a': [{ cpu: 0.1 }, { cpu: 0.2 }, { cpu: 0.3 }], 'pve-b': [{ cpu: 0.3 }, { cpu: 0.4 }] }
    const summary = proxmoxSummary(resources, rrd, buildSparkline)
    expect(summary?.cpuPct).toBe(33)
    expect(summary?.spark?.line).toMatch(/^M0\.0 /)
    expect(proxmoxSummary([], {}, buildSparkline)).toBeNull()
  })
})

describe('nasStorage', () => {
  it('takes the largest available NFS / SMB storage', () => {
    const resources = [
      { type: 'storage', storage: 'local-lvm', plugintype: 'lvmthin', disk: 1, maxdisk: 9e15, status: 'available' },
      { type: 'storage', storage: 'nas-a', plugintype: 'nfs', disk: 100, maxdisk: 400, status: 'available' },
      { type: 'storage', storage: 'nas-b', plugintype: 'cifs', disk: 300, maxdisk: 1000, status: 'available' },
      { type: 'storage', storage: 'nas-c', plugintype: 'nfs', disk: 0, maxdisk: 5000, status: 'unavailable' },
      { type: 'node', node: 'pve-a' },
    ]
    expect(nasStorage(resources)).toEqual({ used: 300, total: 1000 })
    expect(nasStorage([])).toBeNull()
  })

  it('formats binary sizes', () => {
    expect(sizeText(512)).toBe('512 Б')
    expect(sizeText(1.5 * 2 ** 30)).toBe('1,5 ГБ')
    expect(sizeText(512 * 2 ** 30)).toBe('512 ГБ')
    expect(sizeText(6.5 * 2 ** 40)).toBe('6,5 ТБ')
  })
})

describe('truenasFill', () => {
  it('takes the largest pool and names an unhealthy state', () => {
    expect(
      truenasFill([
        { status: 'ONLINE', healthy: true, size: 100, allocated: 10 },
        { status: 'DEGRADED', healthy: false, size: 1000, allocated: 640 },
        { status: 'ONLINE', healthy: true, size: null, allocated: null },
      ]),
    ).toEqual({ used: 640, total: 1000, problem: 'DEGRADED' })
    expect(truenasFill([])).toBeNull()
    expect(widgetText('truenas', { ...ctx, nas: { used: 640, total: 1000, problem: 'DEGRADED' } })?.text).toBe('DEGRADED · 64%')
  })
})
