import type { SparklineData } from '../domain/model'
import { pluralUk, t } from '../i18n'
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

/** Ukrainian plural (kept for callers of this module). */
export const plural = pluralUk

/** How long ago, short: `<1 хв`, `14 хв`, `3 год`, `2 дн`. */
export function agoText(since: string | null | undefined, now: Date): string {
  const at = since ? Date.parse(since) : NaN
  if (!Number.isFinite(at)) return ''
  return t().tileLive.ago(Math.floor(Math.max(0, now.getTime() - at) / 60_000))
}

function failureText(check: TileCheck): string {
  if (check.code >= 500) return `HTTP ${check.code}`
  return t().tileLive.errors[check.error] ?? (check.error || t().tileLive.noAnswer)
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
      return { text: t().tileLive.nodesStacks(c.nodes, c.stacks), extra: t().tileLive.containers(c.running, c.total), spark: null }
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
      return { text: t().tileLive.lab(l.machines, l.guests), spark: null }
    }
    case 'labstatus': {
      const s = ctx.sources
      if (!s || !s.total) return null
      return { text: t().tileLive.sources(s.live, s.total), spark: null }
    }
    case 'truenas': {
      const n = ctx.nas
      if (!n || n.total <= 0) return null
      const pct = Math.round((n.used / n.total) * 100)
      const fill = t().tileLive.fill(pct, sizeText(n.total))
      return { text: n.problem ? `${n.problem} · ${pct}%` : fill, spark: null }
    }
    default:
      return null
  }
}

/** Binary size, one decimal (the language's separator): `6,5 ТБ` / `6.5 TB`, `512 ГБ`. */
export function sizeText(bytes: number): string {
  const units = t().tileLive.sizeUnits
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  const digits = value >= 100 || unit === 0 ? 0 : 1
  return `${t().panels.decimal(value, digits)} ${units[unit]}`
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
    return { dot: 'unknown', down: false, text: t().common.unknownState, spark: null, title: `${tile.url}\n${t().common.noServer}` }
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
      text: ago ? t().tileLive.downAgo(ago) : t().tileLive.down,
      spark: null,
      title: t().tileLive.downTitle(tile.url, failureText(check)),
    }
  }
  const title = t().tileLive.upTitle(tile.url, check.code, check.ms)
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
      best = { used: p.allocated, total: p.size, problem: p.healthy === false ? p.status ?? t().tileLive.poolError : null }
    }
  }
  return best
}
