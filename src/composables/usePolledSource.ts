import { computed, onScopeDispose, shallowRef } from 'vue'
import { errorMessage } from '../api/errors'
import { t } from '../i18n'
import type { LivePhase, PolledEvent, SourceStatus } from '../types/stream'
import { useEventStream, type EventStream } from './useEventStream'

/**
 * Turns the `data` of a source's event into the value kept on the page: `undefined` ignores the
 * event (the last value stays), a thrown error is shown as the source's error until the next
 * good event.
 */
export type SourceReader<T> = (data: unknown) => T | undefined

/** A reader that keeps the data as it came when it passes the check. */
export const whenValid =
  <T>(isData: (data: unknown) => data is T): SourceReader<T> =>
  (data) =>
    isData(data) ? data : undefined

export interface PolledSourceOptions<T> {
  stream?: EventStream
  /** The value shown before the first data (e.g. one kept in local storage). */
  initial?: T | null
  /** The message for a backend error that came without text. */
  failure?: () => string
  /** A lost stream is not an error while there is data to show. */
  keepDataOffline?: boolean
}

/**
 * The latest data and status of one polling source of the shared stream. A source the backend
 * does not run (not configured) never sends a status: `present` stays false. The last data stays
 * on screen while the stream is down or paused, or while the backend reports a failed poll.
 */
export function usePolledSource<T>(name: string, read: SourceReader<T>, options: PolledSourceOptions<T> = {}) {
  const stream = options.stream ?? useEventStream()
  const data = shallowRef<T | null>(options.initial ?? null)
  const status = shallowRef<SourceStatus | null>(null)
  const readError = shallowRef<string | null>(null)

  onScopeDispose(
    stream.on<PolledEvent<unknown>>(name, (event) => {
      if (event.type === 'status') {
        status.value = event
        return
      }
      try {
        const value = read(event.data)
        if (value === undefined) return
        data.value = value
        readError.value = null
      } catch (err) {
        readError.value = errorMessage(err)
      }
    }),
  )

  const message = computed(() => {
    if (readError.value) return readError.value
    if (status.value?.state === 'error') return status.value.error ?? options.failure?.() ?? t().sources.failed
    if (stream.state.value === 'error' && !(options.keepDataOffline && data.value)) return t().sources.streamDown
    return null
  })

  const phase = computed<LivePhase>(() => {
    if (message.value) return 'failed'
    return data.value ? 'ready' : 'loading'
  })

  return {
    data: computed<T | null>(() => data.value),
    status: computed(() => status.value),
    present: computed(() => status.value !== null || data.value !== null),
    phase,
    errorMessage: message,
  }
}
