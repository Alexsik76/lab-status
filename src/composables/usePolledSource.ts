import { computed, onScopeDispose, shallowRef } from 'vue'
import type { PolledEvent, SourceStatus } from '../types/stream'
import { useEventStream, type EventStream } from './useEventStream'

/**
 * The latest data and status of one polling source of the shared stream. A source the backend
 * does not run (not configured) never sends a status: `present` stays false.
 */
export function usePolledSource<T>(
  name: string,
  isData: (data: unknown) => data is T,
  stream: EventStream = useEventStream(),
) {
  const data = shallowRef<T | null>(null)
  const status = shallowRef<SourceStatus | null>(null)
  onScopeDispose(
    stream.on<PolledEvent<unknown>>(name, (event) => {
      if (event.type === 'status') status.value = event
      else if (isData(event.data)) data.value = event.data
    }),
  )
  return {
    data: computed(() => data.value),
    status: computed(() => status.value),
    present: computed(() => status.value !== null || data.value !== null),
  }
}
