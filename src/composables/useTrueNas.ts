import { computed, onScopeDispose, shallowRef } from 'vue'
import type { PolledEvent, SourceStatus } from '../types/stream'
import { useEventStream, type EventStream } from './useEventStream'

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

/** TrueNAS pools (`truenas` events of the shared stream), for the TrueNAS tile. */
export function useTrueNas(stream: EventStream = useEventStream()) {
  const pools = shallowRef<TrueNasPool[] | null>(null)
  const status = shallowRef<SourceStatus | null>(null)
  onScopeDispose(
    stream.on<PolledEvent<{ pools?: unknown }>>('truenas', (event) => {
      if (event.type === 'status') status.value = event
      else if (Array.isArray(event.data?.pools)) pools.value = event.data.pools as TrueNasPool[]
    }),
  )
  return { pools: computed(() => pools.value), status: computed(() => status.value) }
}
