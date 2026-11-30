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

export interface PublicDocument {
  services: PublicService[]
  counts: PublicCounts
  updatedAt: string | null
}
