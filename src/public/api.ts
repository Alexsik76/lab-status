import type { DatacenterSummary } from '../presentation/panels'
import type { PowerData, WanData } from '../types/panels'
import type { PublicCounts, PublicDocument, PublicPanels, PublicPool, PublicService, PublicState } from '../types/public'

export const PUBLIC_URL = '/api/public'
/** Refresh period of the public page (the backend's own data is at most this old plus its periods). */
export const PUBLIC_PERIOD_MS = 60_000

const STATES: readonly PublicState[] = ['up', 'down', 'unknown']

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function safeUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href.replace(/\/$/, '') : null
  } catch {
    return null
  }
}

/** The document, checked field by field; anything unexpected is dropped, never shown raw. */
export function parsePublic(body: unknown): PublicDocument {
  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const services: PublicService[] = []
  for (const entry of Array.isArray(raw.services) ? raw.services : []) {
    if (!entry || typeof entry !== 'object') continue
    const e = entry as Record<string, unknown>
    const url = safeUrl(e.url)
    if (!url || typeof e.name !== 'string' || !e.name.trim()) continue
    const state = STATES.includes(e.state as PublicState) ? (e.state as PublicState) : 'unknown'
    services.push({ name: e.name.trim(), url, state })
  }
  const c = (raw.counts && typeof raw.counts === 'object' ? raw.counts : {}) as Record<string, unknown>
  const s = (c.services && typeof c.services === 'object' ? c.services : {}) as Record<string, unknown>
  const counts: PublicCounts = {
    machines: count(c.machines),
    guests: count(c.guests),
    containers: count(c.containers),
    services: { up: count(s.up) ?? 0, total: count(s.total) ?? 0 },
  }
  return {
    services,
    counts,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
    panels: parsePanels(raw.panels),
  }
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v.length <= 64 ? v : null)
const nums = (v: unknown): number[] => (Array.isArray(v) ? v.map(num).filter((n): n is number => n !== null) : [])

/** The panels, field by field like the rest of the document; a malformed panel is dropped. */
export function parsePanels(value: unknown): PublicPanels {
  const p = obj(value) ?? {}
  const w = obj(p.wan)
  const wan: WanData | null = w
    ? {
        running: bool(w.running),
        rxBps: num(w.rxBps),
        txBps: num(w.txBps),
        upSince: str(w.upSince),
        rttMs: num(w.rttMs),
        loss: num(w.loss),
        history: (Array.isArray(w.history) ? w.history : [])
          .map(nums)
          .filter((pt) => pt.length === 3) as [number, number, number][],
      }
    : null
  const x = obj(p.proxmox)
  const proxmox: DatacenterSummary | null = x
    ? {
        nodes: num(x.nodes) ?? 0,
        nodesOnline: num(x.nodesOnline) ?? 0,
        guests: num(x.guests) ?? 0,
        guestsRunning: num(x.guestsRunning) ?? 0,
        cpu: num(x.cpu) ?? 0,
        cores: num(x.cores) ?? 0,
        mem: num(x.mem) ?? 0,
        maxmem: num(x.maxmem) ?? 0,
        disk: num(x.disk) ?? 0,
        maxdisk: num(x.maxdisk) ?? 0,
        cpuHistory: nums(x.cpuHistory),
        memHistory: nums(x.memHistory),
      }
    : null
  const t = obj(p.truenas)
  const truenas = t && Array.isArray(t.pools)
    ? {
        pools: t.pools
          .map(obj)
          .filter((q): q is Obj => !!q && typeof q.name === 'string')
          .map(
            (q): PublicPool => ({
              name: String(q.name),
              status: str(q.status),
              healthy: bool(q.healthy),
              size: num(q.size),
              allocated: num(q.allocated),
              disks: num(q.disks),
              scrubAt: str(q.scrubAt),
            }),
          ),
      }
    : null
  const e = obj(p.power)
  const power: PowerData | null = e
    ? {
        pv: num(e.pv),
        grid: num(e.grid),
        load: num(e.load),
        battery: num(e.battery),
        soc: num(e.soc),
        batteryTemp: num(e.batteryTemp),
        gridUp: bool(e.gridUp),
        gridChangedAt: str(e.gridChangedAt),
        runtimeS: num(e.runtimeS),
      }
    : null
  return { wan, proxmox, truenas, power }
}

export async function fetchPublic(signal?: AbortSignal): Promise<PublicDocument> {
  const response = await fetch(PUBLIC_URL, { headers: { Accept: 'application/json' }, signal })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return parsePublic(await response.json())
}

/** The line under the title: "5 machines · 8 guests · 22 containers". */
export function countsLine(counts: PublicCounts): string {
  const parts: string[] = []
  if (counts.machines !== null) parts.push(`${counts.machines} machines`)
  if (counts.guests !== null) parts.push(`${counts.guests} guests`)
  if (counts.containers !== null) parts.push(`${counts.containers} containers`)
  return parts.join(' · ')
}

/** The host part of a URL, shown under a service's name. */
export function hostLabel(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}
