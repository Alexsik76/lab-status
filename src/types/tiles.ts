/** The `tiles` stream source and `/api/tiles` (backend/app/tiles/): the Home page's links. */
import type { SourceStatus } from './stream'

/** Special live data from a source the dashboard already reads; `none` turns it off. */
export type TileWidget = 'none' | 'portainer' | 'proxmox' | 'homeassistant' | 'netbox' | 'labstatus' | 'truenas'

export const TILE_WIDGETS: readonly TileWidget[] = ['none', 'portainer', 'proxmox', 'homeassistant', 'netbox', 'labstatus', 'truenas']

export interface Tile {
  /** `[A-Za-z0-9_-]{1,40}`, stable across edits (the click counter follows it). */
  id: string
  name: string
  url: string
  /**
   * null: picked by name from the bundled icon set; a slug of that set; an http(s) image URL;
   * or an uploaded image as a `data:image/...` URL.
   */
  icon: string | null
  /** Grid cell, from 0. */
  col: number
  row: number
  /** Openings counted so far (kept for a later ordering by use). */
  clicks: number
  /** Kept in place by a later automatic ordering. */
  pinned: boolean
  /** The backend checks the address (reachability and response time). */
  check: boolean
  /** Shown on the public page (the public port); true for tiles saved before the flag existed. */
  public: boolean
  /** null: chosen from the icon. */
  widget: TileWidget | null
  /**
   * The service's address on the internet (https, a public name), or null; the only address
   * that reaches the public page. Missing in lists saved before the field existed.
   */
  publicUrl?: string | null
}

/** Why the list cannot be saved (null when it can). */
export type TilesStorageReason =
  | 'not_configured'
  | 'not_network'
  | 'unreadable'
  | 'write_failed'
  | 'unreachable'
  | 'auth_failed'

export interface TilesStorage {
  writable: boolean
  reason: TilesStorageReason | null
}

export interface TilesDocument {
  version: number
  revision: number
  updatedAt: string | null
  tiles: Tile[]
  storage: TilesStorage
  /** `GET /api/tiles` only: the latest check results, as in the stream. */
  checks?: TileChecks
}

export interface TileCheck {
  url: string
  up: boolean
  /** HTTP status, 0 when no answer came. */
  code: number
  /** Time to the response headers, null when no answer came. */
  ms: number | null
  /** The kind of failure (`timed out`, `connection failed`, ...), empty when answered. */
  error: string
  /** When `up` last changed (ISO 8601, UTC). */
  since: string
  /** The same for the tile's internet address, when it has one. */
  public?: Omit<TileCheck, 'public'>
}

export type TileChecks = Record<string, TileCheck>

export type TilesEvent =
  | SourceStatus
  | { type: 'data'; data: TilesDocument }
  | { type: 'checks'; checks: TileChecks }
