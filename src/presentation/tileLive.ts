import type { SparklineData } from '../domain/model'
import type { Tile, TileCheck, TileWidget } from '../types/tiles'

/**
 * The live line of a tile. Two levels: every checked tile shows the backend's reachability
 * check (reachable and its response time, or since when it does not answer); a few tiles show
 * special data instead while they are reachable, taken from sources the dashboard already
 * reads (Portainer containers, Proxmox load, Zigbee and Wi-Fi, the NetBox inventory, the
 * dashboard's own sources).
 */
export interface NasFill {
  used: number
  total: number
  /** Pool state when it is not healthy (`DEGRADED`, ...), else null. */
  problem?: string | null
}

export interface TileLiveContext {
  /** The status stream is connected: what the backend sends is current. */
  online: boolean
  containers: { running: number; total: number; nodes: number; stacks: number } | null
  proxmox: { cpuPct: number; spark: SparklineData | null } | null
  zigbee: number | null
  wifi: number | null
  lab: { machines: number; guests: number; containers: number } | null
  sources: { live: number; total: number } | null
  /** The NAS fill, bytes: the largest TrueNAS pool, else the largest NFS / SMB storage Proxmox reports. */
  nas: NasFill | null
}

export type TileDot = 'up' | 'down' | 'unknown'

export interface TileView {
  /** null: the address is not checked. */
  dot: TileDot | null
  down: boolean
  text: string
  spark: SparklineData | null
  /** A second line of special data, when it has one. */
  extra?: string | null
  /** Tooltip: the address and the details of the check. */
  title: string
}

/** Ukrainian plural: `forms` for 1, 2-4, 5+ (21 -> 1, 12 -> 5+). */
export function plural(n: number, forms: readonly [string, string, string]): string {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return forms[0]
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1]
  return forms[2]
}

const count = (n: number, forms: readonly [string, string, string]) => `${n} ${plural(n, forms)}`

/** How long ago, short: `<1 хв`, `14 хв`, `3 год`, `2 дн`. */
export function agoText(since: string | null | undefined, now: Date): string {
  const at = since ? Date.parse(since) : NaN
  if (!Number.isFinite(at)) return ''
  const minutes = Math.floor(Math.max(0, now.getTime() - at) / 60_000)
  if (minutes < 1) return '<1 хв'
  if (minutes < 60) return `${minutes} хв`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours} год`
  return `${Math.floor(hours / 24)} дн`
}

const ERRORS: Record<string, string> = {
  'timed out': 'час очікування вичерпано',
  'connection failed': "з'єднання не встановлено",
  'invalid HTTP response': 'хибна відповідь HTTP',
  'network error': 'помилка мережі',
}

function failureText(check: TileCheck): string {
  if (check.code >= 500) return `HTTP ${check.code}`
  return ERRORS[check.error] ?? (check.error || 'немає відповіді')
}

/** The special data line, or null when its source has nothing yet. */
export function widgetText(
  widget: Exclude<TileWidget, 'none'> | null,
  ctx: TileLiveContext,
): { text: string; spark: SparklineData | null; extra?: string } | null {
  switch (widget) {
    case 'portainer': {
      const c = ctx.containers
      if (!c) return null
      const forms = ['контейнер', 'контейнери', 'контейнерів'] as const
      const containers = c.running === c.total ? count(c.total, forms) : `${c.running} із ${count(c.total, forms)}`
      const nodes = count(c.nodes, ['нода', 'ноди', 'нод'])
      const stacks = count(c.stacks, ['стек', 'стеки', 'стеків'])
      return { text: `${nodes} · ${stacks}`, extra: containers, spark: null }
    }
    case 'proxmox':
      return ctx.proxmox ? { text: `CPU ${ctx.proxmox.cpuPct}%`, spark: ctx.proxmox.spark } : null
    case 'homeassistant': {
      const parts = [
        ctx.zigbee !== null ? `Zigbee ${ctx.zigbee}` : null,
        ctx.wifi !== null ? `Wi-Fi ${ctx.wifi}` : null,
      ].filter(Boolean)
      return parts.length ? { text: parts.join(' · '), spark: null } : null
    }
    case 'netbox': {
      const l = ctx.lab
      if (!l) return null
      return {
        text: `${count(l.machines, ['машина', 'машини', 'машин'])} · ${l.guests} ВМ`,
        spark: null,
      }
    }
    case 'labstatus': {
      const s = ctx.sources
      if (!s || !s.total) return null
      const forms = ['джерело', 'джерела', 'джерел'] as const
      return { text: s.live === s.total ? count(s.total, forms) : `${s.live} із ${count(s.total, forms)}`, spark: null }
    }
    case 'truenas': {
      const n = ctx.nas
      if (!n || n.total <= 0) return null
      const pct = Math.round((n.used / n.total) * 100)
      const fill = `${pct}% з ${sizeText(n.total)}`
      return { text: n.problem ? `${n.problem} · ${pct}%` : fill, spark: null }
    }
    default:
      return null
  }
}

/** Binary size, one decimal with a comma: `6,5 ТБ`, `512 ГБ`. */
export function sizeText(bytes: number): string {
  const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ', 'ПБ']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  const digits = value >= 100 || unit === 0 ? 0 : 1
  return `${value.toFixed(digits).replace('.', ',')} ${units[unit]}`
}

/**
 * The NAS share as Proxmox sees it: the largest NFS / SMB (CIFS) storage of the cluster
 * resources (a shared storage is listed once per node; the largest entry is kept).
 */
export function nasStorage(resources: readonly { type: string }[]): { used: number; total: number } | null {
  let best: { used: number; total: number } | null = null
  for (const r of resources) {
    const s = r as { type: string; plugintype?: unknown; disk?: unknown; maxdisk?: unknown; status?: unknown }
    if (s.type !== 'storage' || (s.plugintype !== 'nfs' && s.plugintype !== 'cifs')) continue
    if (s.status !== undefined && s.status !== 'available') continue
    if (typeof s.disk !== 'number' || typeof s.maxdisk !== 'number' || s.maxdisk <= 0) continue
    if (!best || s.maxdisk > best.total) best = { used: s.disk, total: s.maxdisk }
  }
  return best
}

export function tileView(
  tile: Pick<Tile, 'url' | 'check'>,
  check: TileCheck | undefined,
  widget: Exclude<TileWidget, 'none'> | null,
  ctx: TileLiveContext,
  now: Date,
): TileView {
  const special = widgetText(widget, ctx)
  if (!tile.check) {
    return { dot: null, down: false, text: special?.text ?? '', extra: special?.extra ?? null, spark: special?.spark ?? null, title: tile.url }
  }
  if (!ctx.online) {
    return { dot: 'unknown', down: false, text: 'стан невідомий', spark: null, title: `${tile.url}\nНемає зв'язку із сервером дашборда.` }
  }
  // A check of an earlier address does not describe this one.
  if (!check || check.url !== tile.url) {
    return { dot: 'unknown', down: false, text: special?.text ?? '', extra: special?.extra ?? null, spark: special?.spark ?? null, title: tile.url }
  }
  if (!check.up) {
    const ago = agoText(check.since, now)
    return {
      dot: 'down',
      down: true,
      text: ago ? `недоступна · ${ago}` : 'недоступна',
      spark: null,
      title: `${tile.url}\nНе відповідає: ${failureText(check)}`,
    }
  }
  const timing = check.ms !== null ? `${check.ms} мс` : ''
  const title = `${tile.url}\nДоступна: HTTP ${check.code}${timing ? `, ${timing}` : ''}`
  if (special) return { dot: 'up', down: false, text: special.text, extra: special.extra ?? null, spark: special.spark, title }
  return { dot: 'up', down: false, text: '', spark: null, title }
}

/**
 * Cluster CPU for the Proxmox tile: the load of the online nodes weighted by their CPU count,
 * and a sparkline of the nodes' average over the last hour (points matched by position).
 */
export function proxmoxSummary(
  resources: readonly { type: string }[],
  rrdByNode: Record<string, readonly { cpu?: number | null }[]>,
  buildSpark: (vals: readonly number[], width: number, height: number) => SparklineData | null,
): { cpuPct: number; spark: SparklineData | null } | null {
  const nodes = resources.filter(
    (r) => {
      const n = r as { type: string; status?: unknown; cpu?: unknown }
      return n.type === 'node' && n.status === 'online' && typeof n.cpu === 'number'
    },
  ) as unknown as { node: string; cpu: number; maxcpu?: number }[]
  if (!nodes.length) return null
  let weighted = 0
  let cores = 0
  for (const n of nodes) {
    const w = typeof n.maxcpu === 'number' && n.maxcpu > 0 ? n.maxcpu : 1
    weighted += Math.max(0, Math.min(1, n.cpu)) * w
    cores += w
  }
  const series = nodes.map((n) => rrdByNode[n.node] ?? []).filter((points) => points.length > 1)
  const length = series.length ? Math.min(...series.map((s) => s.length)) : 0
  const vals: number[] = []
  for (let i = 0; i < length; i++) {
    let sum = 0
    for (const s of series) {
      const v = s[s.length - length + i]?.cpu
      sum += typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0
    }
    vals.push(sum / series.length)
  }
  // The line uses the sparkline's full height: scaled to the hour's peak (at least 10 %).
  const peak = Math.max(0.1, ...vals)
  return { cpuPct: Math.round((weighted / cores) * 100), spark: buildSpark(vals.map((v) => v / peak), 54, 16) }
}

/** The largest TrueNAS pool with known sizes; an unhealthy pool names its state. */
export function truenasFill(
  pools: readonly { status: string | null; healthy: boolean | null; size: number | null; allocated: number | null }[],
): NasFill | null {
  let best: NasFill | null = null
  for (const p of pools) {
    if (typeof p.size !== 'number' || p.size <= 0 || typeof p.allocated !== 'number') continue
    if (!best || p.size > best.total) {
      best = { used: p.allocated, total: p.size, problem: p.healthy === false ? p.status ?? 'помилка' : null }
    }
  }
  return best
}
