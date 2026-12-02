import { apiUrl } from '../config'
import type { Tile, TilesDocument, TilesStorageReason } from '../types/tiles'

export const TILES_URL = '/api/tiles'

/** The list changed since the revision that was edited; `current` is the latest list. */
export class TilesConflictError extends Error {
  constructor(readonly current: TilesDocument) {
    super('conflict')
  }
}

/** The list could not be saved; `reason` is the backend's storage reason when it gave one. */
export class TilesSaveError extends Error {
  constructor(readonly reason: TilesStorageReason | 'invalid' | 'network') {
    super(reason)
  }
}

/** Replaces the whole list, edited from `revision`. */
export async function saveTiles(revision: number, tiles: Tile[], fetchImpl: typeof fetch = fetch): Promise<TilesDocument> {
  let response: Response
  try {
    response = await fetchImpl(apiUrl(TILES_URL), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision, tiles }),
    })
  } catch {
    throw new TilesSaveError('network')
  }
  if (response.ok) return (await response.json()) as TilesDocument
  const body = (await response.json().catch(() => null)) as { detail?: unknown; current?: TilesDocument } | null
  if (response.status === 409 && body?.current) throw new TilesConflictError(body.current)
  if (response.status === 422) throw new TilesSaveError('invalid')
  const reason = typeof body?.detail === 'string' ? (body.detail as TilesStorageReason) : 'write_failed'
  throw new TilesSaveError(response.status === 503 ? reason : 'network')
}

/** Counts one opening of a tile; survives the navigation that follows. */
export function sendTileClick(id: string): void {
  const url = `${apiUrl(TILES_URL)}/${encodeURIComponent(id)}/click`
  try {
    if (typeof navigator !== 'undefined' && navigator.sendBeacon?.(url)) return
    void fetch(url, { method: 'POST', keepalive: true }).catch(() => undefined)
  } catch {
    // Counting is best-effort.
  }
}
