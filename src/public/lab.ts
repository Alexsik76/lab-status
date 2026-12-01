import { gridCell, httpUrl, obj, safeIcon } from '../api/validate'
import { readStored, removeStored, STORAGE_KEYS, writeStored } from '../storage'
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
export const LAB_SEEN_KEY = STORAGE_KEYS.labSeen
/** How long the page waits for the tile list. */
export const LAB_TIMEOUT_MS = 4_000

export function tilesUrl(fullUrl: string): string {
  return new URL('api/tiles', fullUrl.endsWith('/') ? fullUrl : `${fullUrl}/`).href
}

const cell = (value: unknown) => gridCell(value, 1000)

/** The tile list of `GET /api/tiles`, validated; anything malformed is dropped. */
export function parseLabTiles(body: unknown): LabTile[] {
  const raw = obj(body)?.tiles
  if (!Array.isArray(raw)) throw new Error('no tile list')
  const out: LabTile[] = []
  for (const item of raw) {
    const t = obj(item)
    if (!t) continue
    const url = httpUrl(t.url)
    const col = cell(t.col)
    const row = cell(t.row)
    if (typeof t.id !== 'string' || !t.id || typeof t.name !== 'string' || !t.name || !url || col === null || row === null) continue
    out.push({ id: t.id, name: t.name, url, icon: safeIcon(t.icon), col, row, check: t.check === true })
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
  return readStored(LAB_SEEN_KEY) === '1'
}

export function rememberLab(): void {
  writeStored(LAB_SEEN_KEY, '1')
}

export function forgetLab(): void {
  removeStored(LAB_SEEN_KEY)
}
