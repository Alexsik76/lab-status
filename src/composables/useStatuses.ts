import { computed } from 'vue'
import { parseStatusResponse } from '../api/status'
import { indexStatuses } from '../domain/statuses'
import { t } from '../i18n'
import type { StatusEntry } from '../types/status'
import type { LivePhase } from '../types/stream'
import type { EventStream } from './useEventStream'
import { usePolledSource } from './usePolledSource'

export type StatusPhase = LivePhase

/**
 * Live service checks: the `services` events of the shared stream (the backend checks on its
 * own schedule and on ARP / container events). The last statuses stay on screen while the
 * stream is down or paused, or while the backend reports an error.
 */
export function useStatuses(stream?: EventStream) {
  const { data, status, phase, errorMessage } = usePolledSource('services', parseStatusResponse, {
    stream,
    failure: () => t().sources.services,
  })
  return {
    phase,
    data,
    index: computed(() => (data.value ? indexStatuses(data.value) : new Map<string, StatusEntry>())),
    errorMessage,
    status,
  }
}
