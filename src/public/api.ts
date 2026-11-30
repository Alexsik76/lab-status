import type { DatacenterSummary } from '../presentation/panels'
import type { PowerData, WanData } from '../types/panels'
import type { PublicCounts, PublicDocument, PublicPanels, PublicPool, PublicTile } from '../types/public'

export const PUBLIC_URL = '/api/public'
/** Refresh period of the public page (the backend's own data is at most this old plus its periods). */
export const PUBLIC_PERIOD_MS = 60_000

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

const GRID_LIMIT = 200

function cell(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < GRID_LIMIT ? value : null
}

/** An icon the page may show: a bundled icon's slug or an inline image (no address of any kind). */
function safeIcon(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null
  if (/^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(value)) return value
  if (/^[a-z0-9][a-z0-9-]{0,63}$/.test(value)) return value
  return null
}

/** The document, checked field by field; anything unexpected is dropped, never shown raw. */
export function parsePublic(body: unknown): PublicDocument {
  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const tiles: PublicTile[] = []
  const cells = new Set<string>()
  for (const entry of Array.isArray(raw.tiles) ? raw.tiles : []) {
    if (!entry || typeof entry !== 'object') continue
    const e = entry as Record<string, unknown>
    const col = cell(e.col)
    const row = cell(e.row)
    if (typeof e.name !== 'string' || !e.name.trim() || col === null || row === null) continue
    if (cells.has(`${col},${row}`)) continue
    cells.add(`${col},${row}`)
    const s = e.status && typeof e.status === 'object' ? (e.status as Record<string, unknown>) : null
    tiles.push({
      id: typeof e.id === 'string' ? e.id : `${col}-${row}`,
      name: e.name.trim(),
      icon: safeIcon(e.icon),
      col,
      row,
      check: e.check === true,
      status: s
        ? { up: s.up === true, ms: count(s.ms), since: typeof s.since === 'string' ? s.since : null }
        : null,
    })
  }
  const c = (raw.counts && typeof raw.counts === 'object' ? raw.counts : {}) as Record<string, unknown>
  const counts: PublicCounts = { machines: count(c.machines), guests: count(c.guests), containers: count(c.containers) }
  return { tiles, counts, updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null, panels: parsePanels(raw.panels) }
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
