import type { PowerData, WanData } from '../types/panels'
import type { SourceStatus } from '../types/stream'
import { plural, sizeText } from './tileLive'

/**
 * View models of the Home page's information panels (link, Proxmox, TrueNAS, power), built
 * from the stream's sources. Pure functions: every text and every SVG path is decided here.
 */

export type Tone = 'up' | 'warn' | 'down' | 'unknown'

export interface Badge {
  tone: Tone
  text: string
  title?: string
}

const comma = (value: number, digits: number) => value.toFixed(digits).replace('.', ',')

/** `42,6 Мбіт/с` as a value and a unit; below 1 Mbit/s in kbit/s, from 1 Gbit/s in Gbit/s. */
export function rateText(bps: number | null): { value: string; unit: string } {
  if (bps === null || !Number.isFinite(bps)) return { value: '—', unit: '' }
  if (bps >= 1e9) return { value: comma(bps / 1e9, 2), unit: 'Гбіт/с' }
  if (bps >= 1e6) return { value: comma(bps / 1e6, bps >= 1e8 ? 0 : 1), unit: 'Мбіт/с' }
  return { value: String(Math.round(bps / 1e3)), unit: 'кбіт/с' }
}

/** A span, two units at most: `12 д 4 год`, `1 год 40 хв`, `12 хв`, `<1 хв`. */
export function spanText(seconds: number): string {
  const minutes = Math.floor(Math.max(0, seconds) / 60)
  if (minutes < 1) return '<1 хв'
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const mins = minutes % 60
  if (days) return hours ? `${days} д ${hours} год` : `${days} д`
  if (hours) return mins ? `${hours} год ${mins} хв` : `${hours} год`
  return `${mins} хв`
}

const since = (iso: string | null | undefined, now: Date): number | null => {
  const at = iso ? Date.parse(iso) : NaN
  return Number.isFinite(at) ? (now.getTime() - at) / 1000 : null
}

/** `310 Вт`, `1,2 кВт` (absolute value: the sign is the direction, drawn separately). */
export function wattText(w: number | null): string {
  if (w === null) return '—'
  const a = Math.abs(w)
  return a >= 1000 ? `${comma(a / 1000, a >= 10_000 ? 0 : 1)} кВт` : `${Math.round(a)} Вт`
}

function errorBadge(status: SourceStatus | null, hasData: boolean, online: boolean): Badge | null {
  if (!online) return { tone: 'unknown', text: 'стан невідомий', title: "Немає зв'язку із сервером дашборда." }
  if (status?.state === 'error') {
    return { tone: 'down', text: hasData ? 'дані застаріли' : 'немає даних', title: status.error ?? undefined }
  }
  return null
}

const isObject = (d: unknown): d is Record<string, unknown> => !!d && typeof d === 'object' && !Array.isArray(d)

export const isWanData = (d: unknown): d is WanData => isObject(d) && Array.isArray(d.history)
export const isPowerData = (d: unknown): d is PowerData => isObject(d) && 'gridUp' in d

// ---- link ----

export interface WanView {
  badge: Badge
  rx: { value: string; unit: string }
  tx: { value: string; unit: string }
  chart: { rx: { line: string; area: string }; tx: { line: string; area: string } } | null
  uptime: string
  latency: string
}

/** Area chart paths of the last hour, x by time (the hour ending now), y up to the hour's peak. */
export function wanChart(
  history: readonly (readonly [number, number, number])[],
  now: Date,
  width: number,
  height: number,
): WanView['chart'] {
  const end = now.getTime() / 1000
  const start = end - 3600
  const points = history.filter((p) => p[0] >= start - 60)
  if (points.length < 2) return null
  const peak = Math.max(1e6, ...points.map((p) => Math.max(p[1], p[2]))) * 1.1
  const x = (t: number) => Math.max(0, Math.min(width, ((t + 30 - start) / 3600) * width))
  const y = (v: number) => height - 1 - (Math.max(0, v) / peak) * (height - 4)
  const build = (k: 1 | 2) => {
    const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)} ${y(p[k]).toFixed(1)}`).join(' ')
    const first = x(points[0][0]).toFixed(1)
    const last = x(points[points.length - 1][0]).toFixed(1)
    return { line, area: `${line} L${last} ${height} L${first} ${height} Z` }
  }
  return { rx: build(1), tx: build(2) }
}

export function wanView(data: WanData | null, status: SourceStatus | null, online: boolean, now: Date): WanView {
  const failed = errorBadge(status, !!data, online)
  let badge: Badge
  if (failed) badge = failed
  else if (!data) badge = { tone: 'unknown', text: 'очікування' }
  else if (data.running === false) badge = { tone: 'down', text: 'немає зв’язку' }
  else if (data.loss !== null && data.loss >= 100) badge = { tone: 'down', text: 'немає відповіді' }
  else if (data.loss !== null && data.loss > 0) badge = { tone: 'warn', text: `втрати ${data.loss} %` }
  else badge = { tone: 'up', text: 'працює' }
  const up = since(data?.upSince, now)
  return {
    badge,
    rx: rateText(data?.rxBps ?? null),
    tx: rateText(data?.txBps ?? null),
    chart: data ? wanChart(data.history, now, 296, 78) : null,
    uptime: up !== null ? `без розривів ${spanText(up)}` : '',
    latency: data?.rttMs != null ? `затримка ${Math.round(data.rttMs)} мс` : '',
  }
}

// ---- Proxmox ----

export interface Gauge {
  label: string
  pct: number
  sub: string
  spark: string | null
}

export interface ProxmoxView {
  badge: Badge
  gauges: Gauge[]
}

type Resource = { type: string }
type RrdPoint = { cpu?: number | null; memused?: number | null; memtotal?: number | null; maxcpu?: number | null }

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** A sparkline path of values, scaled to their own range (at least `minSpan` tall). */
export function sparkPath(vals: readonly number[], width: number, height: number, minSpan = 0.1): string | null {
  if (vals.length < 2) return null
  const lo = Math.min(...vals)
  const hi = Math.max(...vals)
  const span = Math.max(minSpan, hi - lo)
  const mid = (lo + hi) / 2
  const bottom = Math.max(0, mid - span / 2)
  return vals
    .map((v, i) => {
      const px = (i / (vals.length - 1)) * width
      const py = height - 2 - ((v - bottom) / span) * (height - 4)
      return `${i ? 'L' : 'M'}${px.toFixed(1)} ${Math.max(1, Math.min(height - 1, py)).toFixed(1)}`
    })
    .join(' ')
}

/** The nodes' series combined point by point (aligned at the newest point). */
function combined(
  series: readonly (readonly RrdPoint[])[],
  value: (points: readonly RrdPoint[]) => number | null,
): number[] {
  const length = series.length ? Math.min(...series.map((s) => s.length)) : 0
  const out: number[] = []
  for (let i = 0; i < length; i++) {
    const v = value(series.map((s) => s[s.length - length + i]))
    if (v !== null) out.push(v)
  }
  return out
}

/**
 * The datacenter in numbers, without names (the public view gets the same from the backend,
 * backend/app/panels.py). CPU as a fraction (0..1).
 */
export interface DatacenterSummary {
  nodes: number
  nodesOnline: number
  guests: number
  guestsRunning: number
  cpu: number
  cores: number
  mem: number
  maxmem: number
  disk: number
  maxdisk: number
  cpuHistory: number[]
  memHistory: number[]
}

/**
 * The datacenter as Proxmox's own summary shows it: CPU of the online nodes weighted by their
 * cores, their memory, and every available storage (a shared one counted once); the last hour
 * of CPU and memory from the nodes' load graphs.
 */
export function datacenterSummary(
  items: readonly Resource[],
  rrdByNode: Record<string, readonly RrdPoint[]>,
): DatacenterSummary {
  const resources = items as readonly (Resource & Record<string, unknown>)[]
  const nodes = resources.filter((r) => r.type === 'node')
  const live = nodes.filter((n) => n.status === 'online')
  const guests = resources.filter((r) => (r.type === 'qemu' || r.type === 'lxc') && !r.template)
  let cpuW = 0
  let cores = 0
  let mem = 0
  let maxmem = 0
  for (const n of live) {
    const c = num(n.maxcpu) ?? 1
    cpuW += Math.max(0, Math.min(1, num(n.cpu) ?? 0)) * c
    cores += c
    mem += num(n.mem) ?? 0
    maxmem += num(n.maxmem) ?? 0
  }
  const seen = new Set<string>()
  let disk = 0
  let maxdisk = 0
  for (const s of resources) {
    if (s.type !== 'storage' || s.status !== 'available') continue
    const key = s.shared ? `shared/${String(s.storage)}` : `${String(s.node)}/${String(s.storage)}`
    if (seen.has(key)) continue
    seen.add(key)
    disk += num(s.disk) ?? 0
    maxdisk += num(s.maxdisk) ?? 0
  }
  const series = live.map((n) => rrdByNode[String(n.node)] ?? []).filter((s) => s.length > 1)
  const cpuHistory = combined(series, (pts) => {
    let w = 0
    let c = 0
    for (const p of pts) {
      const cpu = num(p.cpu)
      if (cpu === null) continue
      const k = num(p.maxcpu) ?? 1
      w += Math.max(0, Math.min(1, cpu)) * k
      c += k
    }
    return c ? w / c : null
  })
  const memHistory = combined(series, (pts) => {
    let used = 0
    let total = 0
    for (const p of pts) {
      used += num(p.memused) ?? 0
      total += num(p.memtotal) ?? 0
    }
    return total ? used / total : null
  })
  return {
    nodes: nodes.length,
    nodesOnline: live.length,
    guests: guests.length,
    guestsRunning: guests.filter((g) => g.status === 'running').length,
    cpu: cores ? cpuW / cores : 0,
    cores,
    mem,
    maxmem,
    disk,
    maxdisk,
    cpuHistory,
    memHistory,
  }
}

export function proxmoxView(summary: DatacenterSummary | null, status: SourceStatus | null, online: boolean): ProxmoxView | null {
  if (!summary) {
    const failed = errorBadge(status, false, online)
    return failed ? { badge: failed, gauges: [] } : null
  }
  const s = summary
  const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0)
  const gauges: Gauge[] = [
    {
      label: 'CPU',
      pct: Math.round(s.cpu * 100),
      sub: `з ${s.cores} ${plural(s.cores, ['ядра', 'ядер', 'ядер'])}`,
      spark: sparkPath(s.cpuHistory, 108, 24),
    },
    { label: 'Пам’ять', pct: pct(s.mem, s.maxmem), sub: `${sizeText(s.mem)} з ${sizeText(s.maxmem)}`, spark: sparkPath(s.memHistory, 108, 24, 0.05) },
  ]
  if (s.maxdisk > 0) gauges.push({ label: 'Сховище', pct: pct(s.disk, s.maxdisk), sub: `${sizeText(s.disk)} з ${sizeText(s.maxdisk)}`, spark: null })
  const nodes =
    s.nodesOnline === s.nodes
      ? `${s.nodes} ${plural(s.nodes, ['вузол', 'вузли', 'вузлів'])}`
      : `${s.nodesOnline} з ${s.nodes} ${plural(s.nodes, ['вузла', 'вузлів', 'вузлів'])}`
  const counts = `${nodes} · ${s.guestsRunning} ${plural(s.guestsRunning, ['гість', 'гості', 'гостей'])}`
  const failed = errorBadge(status, true, online)
  const badge: Badge = failed ?? { tone: s.nodesOnline === s.nodes ? 'up' : 'warn', text: counts }
  return { badge, gauges }
}

// ---- TrueNAS ----

export interface PoolRow {
  name: string
  pct: number
  tone: 'ok' | 'warn' | 'down'
  sub: string
  problem: string | null
}

export interface TrueNasView {
  badge: Badge
  pools: PoolRow[]
  scrub: string
}

/** Fill at which a pool's bar turns to the warning colour, and to the alarm colour. */
export const POOL_WARN_PCT = 80
export const POOL_ALARM_PCT = 90

const dayAgo = (seconds: number) => {
  const days = Math.floor(seconds / 86400)
  if (days < 1) return 'сьогодні'
  if (days === 1) return 'вчора'
  return `${days} ${plural(days, ['день', 'дні', 'днів'])} тому`
}

export function truenasView(
  pools:
    | readonly {
        name: string
        status: string | null
        healthy: boolean | null
        size: number | null
        allocated: number | null
        disks?: number | null
        scrubAt?: string | null
      }[]
    | null,
  status: SourceStatus | null,
  online: boolean,
  now: Date,
): TrueNasView | null {
  if (!pools) {
    const failed = errorBadge(status, false, online)
    return failed ? { badge: failed, pools: [], scrub: '' } : null
  }
  const rows = [...pools]
    .filter((p) => typeof p.size === 'number' && p.size > 0 && typeof p.allocated === 'number')
    .sort((a, b) => (b.size ?? 0) - (a.size ?? 0))
    .map((p): PoolRow => {
      const pct = Math.round(((p.allocated as number) / (p.size as number)) * 100)
      const disks = typeof p.disks === 'number' && p.disks > 0 ? ` · ${p.disks} ${plural(p.disks, ['диск', 'диски', 'дисків'])}` : ''
      return {
        name: p.name,
        pct,
        tone: pct >= POOL_ALARM_PCT ? 'down' : pct >= POOL_WARN_PCT ? 'warn' : 'ok',
        sub: `${sizeText(p.allocated as number)} з ${sizeText(p.size as number)}${disks}`,
        problem: p.healthy === false ? p.status ?? 'помилка' : null,
      }
    })
  const sick = pools.filter((p) => p.healthy === false)
  const failed = errorBadge(status, true, online)
  let badge: Badge
  if (failed) badge = failed
  else if (sick.length) badge = { tone: 'down', text: sick.map((p) => `${p.name}: ${p.status ?? 'помилка'}`).join(', ') }
  else badge = { tone: 'up', text: pools.length === 1 ? 'пул справний' : 'пули справні' }
  // The oldest of the pools' last scrubs: how long the least recently checked data went unchecked.
  const ages = pools.map((p) => since(p.scrubAt, now)).filter((a): a is number => a !== null)
  const scrub = ages.length ? `перевірка цілісності ${dayAgo(Math.max(...ages))}` : ''
  return { badge, pools: rows, scrub }
}

// ---- power ----

export type FlowDir = 'in' | 'out' | null

export interface PowerView {
  badge: Badge | null
  pv: string | null
  grid: string | null
  gridDown: boolean
  load: string | null
  soc: number | null
  /** Direction on each spoke, relative to the inverter in the middle. */
  flows: { pv: FlowDir; grid: FlowDir; load: FlowDir; battery: FlowDir }
  runtime: string
  battery: string
}

/** Below this power (W) a line is drawn idle. */
export const FLOW_MIN_W = 20

const dir = (w: number | null, positiveIsIn: boolean): FlowDir => {
  if (w === null || Math.abs(w) < FLOW_MIN_W) return null
  return (w > 0) === positiveIsIn ? 'in' : 'out'
}

export function powerView(data: PowerData | null, status: SourceStatus | null, online: boolean, now: Date): PowerView | null {
  if (!data) {
    const failed = errorBadge(status, false, online)
    return failed
      ? { badge: failed, pv: null, grid: null, gridDown: false, load: null, soc: null, flows: { pv: null, grid: null, load: null, battery: null }, runtime: '', battery: '' }
      : null
  }
  const failed = errorBadge(status, true, online)
  const outage = since(data.gridChangedAt, now)
  let badge: Badge | null = failed
  if (!badge && data.gridUp === false) {
    badge = { tone: 'warn', text: outage !== null ? `мережі немає ${spanText(outage)}` : 'мережі немає' }
  } else if (!badge && data.gridUp === true) {
    badge = { tone: 'up', text: 'мережа є' }
  }
  const gridDown = data.gridUp === false
  const b = data.battery
  const temp = data.batteryTemp !== null ? `${comma(data.batteryTemp, 0)} °C` : ''
  const state =
    b === null ? '' : Math.abs(b) < FLOW_MIN_W ? 'батарея в очікуванні' : b > 0 ? `розряд ${wattText(b)}` : `заряд ${wattText(b)}`
  return {
    badge,
    pv: data.pv !== null ? wattText(data.pv) : null,
    grid: gridDown ? 'немає' : data.grid !== null ? wattText(data.grid) : null,
    gridDown,
    load: data.load !== null ? wattText(data.load) : null,
    soc: data.soc,
    flows: {
      pv: dir(data.pv, true),
      grid: gridDown ? null : dir(data.grid, true),
      load: dir(data.load, false),
      battery: dir(b, true),
    },
    runtime: gridDown && data.runtimeS !== null ? `вистачить приблизно на ${spanText(data.runtimeS)}` : '',
    battery: [state, temp].filter(Boolean).join(' · '),
  }
}
