import { t } from '../i18n'
import type { WifiData } from '../types/wifi'
import type { EventStream } from './useEventStream'
import { usePolledSource, whenValid } from './usePolledSource'

const isWifiData = (data: unknown): data is WifiData => {
  if (!data || typeof data !== 'object') return false
  const d = data as Partial<WifiData>
  return [d.networks, d.aps, d.radios, d.clients].every(Array.isArray)
}

/**
 * Wireless networks from the router's CAPsMAN (`wifi` events of the shared stream; the
 * backend polls the router). A failed read arrives as an empty snapshot and a status error.
 */
export function useWifi(stream?: EventStream) {
  const { data, phase, errorMessage } = usePolledSource('wifi', whenValid(isWifiData), {
    stream,
    failure: () => t().sources.wifi,
  })
  return { data, phase, errorMessage }
}
