import type { PublicTile } from '../types/public'

/**
 * The "lab" view of the public page: at home, the page reads the tile list with addresses
 * from the full page's backend (`GET <SITE_FULL_URL>/api/tiles`, allowed to this origin by
 * the home nginx) and shows every tile as a link, without leaving the page. The addresses live
 * only in memory while the view is on; nothing of them is stored.
 */

export interface LabTile {
  id: string
  name: string
  /** An http(s) address only (anything else is dropped with the tile). */
  url: string
  /** A bundled icon's slug or an uploaded image; an icon at an address is dropped (the page's policy loads no outside images). */
  icon: string | null
  col: number
  row: number
  check: boolean
}

/** A tile of the lab view: the lab list's tile with the public document's status, when it has one. */
export type LabCard = PublicTile & { url: string }

/** This browser once opened the lab view (the fallback check on load may run). */
export const LAB_SEEN_KEY = 'lab-status.lab'
/** How long the page waits for the tile list. */
export const LAB_TIMEOUT_MS = 4_000

export function tilesUrl(fullUrl: string): string {
  return new URL('api/tiles', fullUrl.endsWith('/') ? fullUrl : `${fullUrl}/`).href
}

function httpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

const cell = (value: unknown) => (Number.isInteger(value) && (value as number) >= 0 && (value as number) < 1000 ? (value as number) : null)

/** The tile list of `GET /api/tiles`, validated; anything malformed is dropped. */
export function parseLabTiles(body: unknown): LabTile[] {
  const raw = body && typeof body === 'object' ? (body as { tiles?: unknown }).tiles : null
  if (!Array.isArray(raw)) throw new Error('no tile list')
  const out: LabTile[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const t = item as Record<string, unknown>
    const url = httpUrl(t.url)
    const col = cell(t.col)
    const row = cell(t.row)
    if (typeof t.id !== 'string' || !t.id || typeof t.name !== 'string' || !t.name || !url || col === null || row === null) continue
    const icon =
      typeof t.icon === 'string' && (t.icon.startsWith('data:image/') || /^[a-z0-9-]{1,40}$/.test(t.icon)) ? t.icon : null
    out.push({ id: t.id, name: t.name, url, icon, col, row, check: t.check === true })
  }
  return out
}

/** Reads the tile list from the full page's backend; throws on any failure or after the timeout. */
export async function fetchLabTiles(fullUrl: string, fetcher: typeof fetch = fetch, timeoutMs = LAB_TIMEOUT_MS): Promise<LabTile[]> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetcher(tilesUrl(fullUrl), {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return parseLabTiles(await response.json())
  } finally {
    clearTimeout(timer)
  }
}

/** Every tile of the lab list, with the public document's status for the public ones. */
export function labCards(lab: readonly LabTile[], publicTiles: readonly PublicTile[]): LabCard[] {
  const status = new Map(publicTiles.map((t) => [t.id, t.status]))
  return lab.map((t) => ({ ...t, status: status.get(t.id) ?? null }))
}

export function labSeen(): boolean {
  try {
    return globalThis.localStorage?.getItem(LAB_SEEN_KEY) === '1'
  } catch {
    return false
  }
}

export function rememberLab(): void {
  try {
    globalThis.localStorage?.setItem(LAB_SEEN_KEY, '1')
  } catch {
    // Storage blocked: the fallback check simply does not run next time.
  }
}
