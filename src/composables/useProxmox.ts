import { computed } from 'vue'
import { t } from '../i18n'
import type { ProxmoxData, ProxmoxResourceItem, ProxmoxRrdPoint } from '../types/proxmox'
import type { EventStream } from './useEventStream'
import { usePolledSource } from './usePolledSource'

/**
 * Live Proxmox cluster resources (`proxmox` events) and node load graphs (`metrics` events)
 * from the app's shared stream; the backend polls Proxmox. The last data stays on screen
 * while the stream is down or paused, or while the backend reports a failed poll.
 */
export function useProxmox(stream?: EventStream) {
  const resources = usePolledSource(
    'proxmox',
    (data) => (Array.isArray(data) ? (data as ProxmoxResourceItem[]) : undefined),
    { stream, failure: () => t().sources.proxmox },
  )
  const metrics = usePolledSource(
    'metrics',
    (data) => (data && typeof data === 'object' ? (data as Record<string, ProxmoxRrdPoint[]>) : undefined),
    { stream },
  )

  const data = computed<ProxmoxData | null>(() =>
    resources.data.value ? { resources: resources.data.value, rrdByNode: metrics.data.value ?? {} } : null,
  )

  return {
    phase: resources.phase,
    data,
    errorMessage: resources.errorMessage,
    /** Backend status of the two sources, for the freshness indicator of a later stage. */
    status: resources.status,
    metricsStatus: metrics.status,
  }
}
