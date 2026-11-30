import type { TrueNasPool } from '../types/truenas'
import type { EventStream } from './useEventStream'
import { usePolledSource } from './usePolledSource'

const readPools = (data: unknown) => {
  const pools = (data as { pools?: unknown } | null)?.pools
  return Array.isArray(pools) ? (pools as TrueNasPool[]) : undefined
}

/** TrueNAS pools (`truenas` events of the shared stream), for the TrueNAS tile. */
export function useTrueNas(stream?: EventStream) {
  const { data, status } = usePolledSource('truenas', readPools, { stream })
  return { pools: data, status }
}
