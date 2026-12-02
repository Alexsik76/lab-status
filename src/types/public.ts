import type { DatacenterSummary } from '../presentation/panels'
import type { PowerData, WanData } from './panels'
import type { TrueNasPool } from './truenas'

/** `GET /api/public`: the public view's data (backend/app/public/document.py). */
export interface PublicTileStatus {
  up: boolean
  /** Time to the response headers, null when no answer came. */
  ms: number | null
  /** When `up` last changed (ISO 8601, UTC). */
  since: string | null
}

export interface PublicTile {
  id: string
  name: string
  /** A bundled icon's slug or an uploaded image (`data:image/...`); never an address. */
  icon: string | null
  col: number
  row: number
  check: boolean
  /** The service's internet address set in the tile editor, or null; the only address here. */
  publicUrl: string | null
  /** null: not checked, or no result for the current address yet (the internet address's when set). */
  status: PublicTileStatus | null
}

export interface PublicCounts {
  machines: number | null
  guests: number | null
  /** Guests not running (Proxmox, NetBox), counted like the lab view's header; null on an older document. */
  stoppedGuests: number | null
  containers: number | null
}

export type PublicPool = Required<TrueNasPool>

/** The information panels (backend/app/public/panels.py); a panel is null when its source has no data. */
export interface PublicPanels {
  wan: WanData | null
  proxmox: DatacenterSummary | null
  truenas: { pools: PublicPool[] } | null
  power: PowerData | null
}

export interface PublicDocument {
  tiles: PublicTile[]
  counts: PublicCounts
  updatedAt: string | null
  panels: PublicPanels
}
