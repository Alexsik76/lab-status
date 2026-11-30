import type { DatacenterSummary } from '../presentation/panels'
import type { PowerData, WanData } from './panels'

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
  /** null: not checked, or no result for the current address yet. */
  status: PublicTileStatus | null
}

export interface PublicCounts {
  machines: number | null
  guests: number | null
  containers: number | null
}

export interface PublicPool {
  name: string
  status: string | null
  healthy: boolean | null
  size: number | null
  allocated: number | null
  disks: number | null
  scrubAt: string | null
}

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
