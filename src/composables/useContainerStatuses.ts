import { parseContainerStatusResponse } from '../api/containerStatus'
import { t } from '../i18n'
import type { LivePhase } from '../types/stream'
import type { EventStream } from './useEventStream'
import { usePolledSource } from './usePolledSource'

export type ContainerStatusPhase = LivePhase

/**
 * Live Docker container states: the `containers` events of the shared stream (the backend
 * follows Portainer's Docker events). The last list stays on screen while the stream is down
 * or paused, or while the backend reports an error. An environment that fails while another
 * stays live is reported by the backend as `live` with an `error`; that is not a failure here.
 */
export function useContainerStatuses(stream?: EventStream) {
  const { data, status, phase, errorMessage } = usePolledSource('containers', parseContainerStatusResponse, {
    stream,
    failure: () => t().sources.containers,
  })
  return { phase, data, errorMessage, status }
}
