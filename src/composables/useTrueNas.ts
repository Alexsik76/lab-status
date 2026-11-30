import { computed, onScopeDispose, shallowRef } from 'vue'
import type { PolledEvent } from '../types/stream'
import { useEventStream, type EventStream } from './useEventStream'

/** A storage pool as the `truenas` source sends it (backend/app/truenas.py); sizes in bytes. */
export interface TrueNasPool {
  name: string
  status: string | null
  healthy: boolean | null
  size: number | null
  allocated: number | null
}

/** TrueNAS pools (`truenas` events of the shared stream), for the TrueNAS tile. */
export function useTrueNas(stream: EventStream = useEventStream()) {
  const pools = shallowRef<TrueNasPool[] | null>(null)
  onScopeDispose(
    stream.on<PolledEvent<{ pools?: unknown }>>('truenas', (event) => {
      if (event.type === 'data' && Array.isArray(event.data?.pools)) pools.value = event.data.pools as TrueNasPool[]
    }),
  )
  return { pools: computed(() => pools.value) }
}
