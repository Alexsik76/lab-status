import type { PublicCounts, PublicDocument, PublicTile } from '../types/public'

export const PUBLIC_URL = '/api/public'
/** Refresh period of the public page (the backend's own data is at most this old plus its periods). */
export const PUBLIC_PERIOD_MS = 60_000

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

const GRID_LIMIT = 200

function cell(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < GRID_LIMIT ? value : null
}

/** An icon the page may show: a bundled icon's slug, an http(s) image URL or an inline image. */
function safeIcon(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null
  if (/^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(value)) return value
  if (/^[a-z0-9][a-z0-9-]{0,63}$/.test(value)) return value
  return safeUrl(value)
}

/** The document, checked field by field; anything unexpected is dropped, never shown raw. */
export function parsePublic(body: unknown): PublicDocument {
  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const tiles: PublicTile[] = []
  const cells = new Set<string>()
  for (const entry of Array.isArray(raw.tiles) ? raw.tiles : []) {
    if (!entry || typeof entry !== 'object') continue
    const e = entry as Record<string, unknown>
    const url = safeUrl(e.url)
    const col = cell(e.col)
    const row = cell(e.row)
    if (!url || typeof e.name !== 'string' || !e.name.trim() || col === null || row === null) continue
    if (cells.has(`${col},${row}`)) continue
    cells.add(`${col},${row}`)
    const s = e.status && typeof e.status === 'object' ? (e.status as Record<string, unknown>) : null
    tiles.push({
      id: typeof e.id === 'string' ? e.id : `${col}-${row}`,
      name: e.name.trim(),
      url,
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
  return { tiles, counts, updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null }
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
