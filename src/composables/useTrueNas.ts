import type { EventStream } from './useEventStream'
import { usePolledSource } from './usePolledSource'

/** A storage pool as the `truenas` source sends it (backend/app/sources/truenas.py); sizes in bytes. */
export interface TrueNasPool {
  name: string
  status: string | null
  healthy: boolean | null
  size: number | null
  allocated: number | null
  /** Leaf disks of the pool (absent from an older backend). */
  disks?: number | null
  /** End of the last finished scrub, ISO 8601. */
  scrubAt?: string | null
}

const readPools = (data: unknown) => {
  const pools = (data as { pools?: unknown } | null)?.pools
  return Array.isArray(pools) ? (pools as TrueNasPool[]) : undefined
}

/** TrueNAS pools (`truenas` events of the shared stream), for the TrueNAS tile. */
export function useTrueNas(stream?: EventStream) {
  const { data, status } = usePolledSource('truenas', readPools, { stream })
  return { pools: data, status }
}
