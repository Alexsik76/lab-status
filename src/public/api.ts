import type { DatacenterSummary } from '../presentation/panels'
import type { PowerData, WanData } from '../types/panels'
import type { PublicCounts, PublicDocument, PublicPanels, PublicPool, PublicTile } from '../types/public'
import { t } from '../i18n'
import { isInternetUrl } from '../domain/tiles'
import { bool, count, gridCell, num, nums, obj, safeIcon, str, type Obj } from '../api/validate'

export const PUBLIC_URL = '/api/public'

const GRID_LIMIT = 200
const cell = (value: unknown) => gridCell(value, GRID_LIMIT)

/** The document, checked field by field; anything unexpected is dropped, never shown raw. */
export function parsePublic(body: unknown): PublicDocument {
  const raw = obj(body) ?? {}
  const tiles: PublicTile[] = []
  const cells = new Set<string>()
  for (const entry of Array.isArray(raw.tiles) ? raw.tiles : []) {
    const e = obj(entry)
    if (!e) continue
    const col = cell(e.col)
    const row = cell(e.row)
    if (typeof e.name !== 'string' || !e.name.trim() || col === null || row === null) continue
    if (cells.has(`${col},${row}`)) continue
    cells.add(`${col},${row}`)
    const s = obj(e.status)
    tiles.push({
      id: typeof e.id === 'string' ? e.id : `${col}-${row}`,
      name: e.name.trim(),
      icon: safeIcon(e.icon),
      col,
      row,
      check: e.check === true,
      publicUrl: typeof e.publicUrl === 'string' && isInternetUrl(e.publicUrl) ? e.publicUrl.trim() : null,
      status: s
        ? { up: s.up === true, ms: count(s.ms), since: str(s.since) }
        : null,
    })
  }
  const c = obj(raw.counts) ?? {}
  const counts: PublicCounts = {
    machines: count(c.machines),
    guests: count(c.guests),
    stoppedGuests: count(c.stoppedGuests),
    containers: count(c.containers),
  }
  return { tiles, counts, updatedAt: str(raw.updatedAt), panels: parsePanels(raw.panels) }
}

const short = (value: unknown) => str(value, 64)

/** The panels, field by field like the rest of the document; a malformed panel is dropped. */
export function parsePanels(value: unknown): PublicPanels {
  const p = obj(value) ?? {}
  const w = obj(p.wan)
  const wan: WanData | null = w
    ? {
        running: bool(w.running),
        rxBps: num(w.rxBps),
        txBps: num(w.txBps),
        upSince: short(w.upSince),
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
              status: short(q.status),
              healthy: bool(q.healthy),
              size: num(q.size),
              allocated: num(q.allocated),
              disks: num(q.disks),
              scrubAt: short(q.scrubAt),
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
        gridChangedAt: short(e.gridChangedAt),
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

/** The line under the title: "5 machines · 8 guests (1 stopped) · 22 containers", as in the lab view. */
export function countsLine(counts: PublicCounts): string {
  return t().publicPage.counts(counts.machines, counts.guests, counts.stoppedGuests, counts.containers)
}
