import type { DatacenterSummary } from '../presentation/panels'
import type { PowerData, WanData } from './panels'

/** `GET /api/public`: the public view's data (backend/app/public.py). */
export type PublicState = 'up' | 'down' | 'unknown'

export interface PublicService {
  name: string
  url: string
  state: PublicState
}

export interface PublicCounts {
  machines: number | null
  guests: number | null
  containers: number | null
  services: { up: number; total: number }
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

/** The information panels (backend/app/panels.py); a panel is null when its source has no data. */
export interface PublicPanels {
  wan: WanData | null
  proxmox: DatacenterSummary | null
  truenas: { pools: PublicPool[] } | null
  power: PowerData | null
}

export interface PublicDocument {
  services: PublicService[]
  counts: PublicCounts
  updatedAt: string | null
  panels: PublicPanels
}
