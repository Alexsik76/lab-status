import { t } from '../i18n'
import { TILE_WIDGETS, type Tile, type TileWidget } from '../types/tiles'

/** Limits of the backend (backend/app/tiles/). */
export const GRID_COLUMNS = 64
export const GRID_ROWS = 200

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/
const HTTP_RE = /^https?:\/\/[^\s/?#]+/i

export const cellKey = (col: number, row: number) => `${col},${row}`

export function isHttpUrl(value: string): boolean {
  return HTTP_RE.test(value.trim())
}

/** Name endings that never resolve on the internet (as the backend's `LOCAL_SUFFIXES`). */
const LOCAL_SUFFIXES = ['.local', '.lan', '.home', '.internal', '.intranet', '.corp', '.localdomain', '.home.arpa', '.localhost', '.test', '.invalid']

function isPrivateIpv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!m) return false
  const [a, b] = [Number(m[1]), Number(m[2])]
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
}

/**
 * An address the public page may show: https, no user name or password, and a host that is a
 * public name or address. The backend checks it too (and more strictly for IP addresses).
 */
export function isInternetUrl(value: string): boolean {
  const text = value.trim()
  if (!/^https:\/\//i.test(text) || /\s/.test(text)) return false
  let parsed: URL
  try {
    parsed = new URL(text)
  } catch {
    return false
  }
  if (parsed.username || parsed.password) return false
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '')
  if (host.startsWith('[')) return !/^\[(::1?|f[cd]|fe[89ab])/.test(host)
  if (isPrivateIpv4(host)) return false
  return host.includes('.') && host !== 'localhost' && !LOCAL_SUFFIXES.some((s) => host.endsWith(s))
}

/** Host of a tile's address (without `www.`), or the address itself when it does not parse. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '')
  } catch {
    return url
  }
}

export function newTileId(taken: Iterable<string> = []): string {
  const used = new Set(taken)
  for (;;) {
    const id = Math.random().toString(36).slice(2, 10)
    if (id.length >= 4 && !used.has(id)) return id
  }
}

/** Columns and rows the tiles span (0 x 0 for none). */
export function gridExtent(tiles: readonly Pick<Tile, 'col' | 'row'>[]): { cols: number; rows: number } {
  let cols = 0
  let rows = 0
  for (const t of tiles) {
    cols = Math.max(cols, t.col + 1)
    rows = Math.max(rows, t.row + 1)
  }
  return { cols, rows }
}

/** Reading order: row by row, left to right (the layout of narrow screens). */
export function flowOrder<T extends Pick<Tile, 'col' | 'row'>>(tiles: readonly T[]): T[] {
  return [...tiles].sort((a, b) => a.row - b.row || a.col - b.col)
}

/** The first empty cell in reading order within `cols` columns. */
export function firstFreeCell(tiles: readonly Tile[], cols: number): { col: number; row: number } {
  const width = Math.max(1, Math.min(cols, GRID_COLUMNS))
  const taken = new Set(tiles.map((t) => cellKey(t.col, t.row)))
  for (let row = 0; row < GRID_ROWS; row++) {
    for (let col = 0; col < width; col++) {
      if (!taken.has(cellKey(col, row))) return { col, row }
    }
  }
  return { col: 0, row: GRID_ROWS - 1 }
}

/** The tile moved to a cell; a tile already there takes the moved tile's old cell. */
export function moveTile(tiles: readonly Tile[], id: string, col: number, row: number): Tile[] {
  const moving = tiles.find((t) => t.id === id)
  if (!moving || (moving.col === col && moving.row === row)) return [...tiles]
  return tiles.map((t) => {
    if (t.id === id) return { ...t, col, row }
    if (t.col === col && t.row === row) return { ...t, col: moving.col, row: moving.row }
    return t
  })
}

export function upsertTile(tiles: readonly Tile[], tile: Tile): Tile[] {
  const index = tiles.findIndex((t) => t.id === tile.id)
  if (index === -1) return [...tiles, tile]
  const next = [...tiles]
  next[index] = tile
  return next
}

export function removeTile(tiles: readonly Tile[], id: string): Tile[] {
  return tiles.filter((t) => t.id !== id)
}

// ---- import / export ----

export const EXPORT_FORMAT = 'lab-status-tiles'

export function exportDocument(tiles: readonly Tile[], now = new Date()) {
  return { format: EXPORT_FORMAT, version: 1, exportedAt: now.toISOString(), tiles: flowOrder(tiles) }
}

export function exportFileName(now = new Date()): string {
  return `lab-status-tiles-${now.toISOString().slice(0, 10)}.json`
}

export interface ImportResult {
  tiles: Tile[]
  /** Entries left out: no name, or no http(s) address. */
  skipped: number
}

export class ImportError extends Error {}

const isCell = (value: unknown, limit: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < limit

/**
 * A list read from a file: an export of this page (`{tiles: [...]}`) or a bare array. Each
 * entry needs a name and an http(s) address; the rest is optional. Missing or clashing ids get
 * new ones; entries without a valid, free cell are placed in the first free cells.
 */
export function parseImport(text: string, cols = 7): ImportResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new ImportError(t().tiles.importNotJson)
  }
  const items = Array.isArray(raw) ? raw : (raw as { tiles?: unknown } | null)?.tiles
  if (!Array.isArray(items)) throw new ImportError(t().tiles.importNoList)

  const tiles: Tile[] = []
  const unplaced: Tile[] = []
  const ids = new Set<string>()
  const cells = new Set<string>()
  let skipped = 0
  for (const item of items) {
    const entry = (item ?? {}) as Record<string, unknown>
    const name = typeof entry.name === 'string' ? entry.name.trim().slice(0, 80) : ''
    const url = typeof entry.url === 'string' ? entry.url.trim() : ''
    if (!name || !isHttpUrl(url) || url.length > 2000) {
      skipped++
      continue
    }
    let id = typeof entry.id === 'string' && ID_RE.test(entry.id) ? entry.id : ''
    if (!id || ids.has(id)) id = newTileId(ids)
    ids.add(id)
    const widget = TILE_WIDGETS.includes(entry.widget as TileWidget) ? (entry.widget as TileWidget) : null
    const tile: Tile = {
      id,
      name,
      url,
      icon: typeof entry.icon === 'string' && entry.icon ? entry.icon : null,
      col: 0,
      row: 0,
      clicks: typeof entry.clicks === 'number' && Number.isInteger(entry.clicks) && entry.clicks > 0 ? entry.clicks : 0,
      pinned: entry.pinned === true,
      check: entry.check !== false,
      public: entry.public !== false,
      widget,
      publicUrl: typeof entry.publicUrl === 'string' && isInternetUrl(entry.publicUrl) ? entry.publicUrl.trim() : null,
    }
    if (isCell(entry.col, GRID_COLUMNS) && isCell(entry.row, GRID_ROWS) && !cells.has(cellKey(entry.col, entry.row))) {
      tile.col = entry.col
      tile.row = entry.row
      cells.add(cellKey(tile.col, tile.row))
      tiles.push(tile)
    } else {
      unplaced.push(tile)
    }
  }
  for (const tile of unplaced) {
    const cell = firstFreeCell(tiles, cols)
    tiles.push({ ...tile, ...cell })
  }
  return { tiles, skipped }
}
