import { t } from '../i18n'
import type { ZigbeeData } from '../types/zigbee'
import type { EventStream } from './useEventStream'
import { usePolledSource, whenValid } from './usePolledSource'

const isZigbeeData = (data: unknown): data is ZigbeeData => {
  if (!data || typeof data !== 'object') return false
  const d = data as Partial<ZigbeeData>
  return Array.isArray(d.devices) && !!d.coordinator && typeof d.coordinator === 'object'
}

/**
 * The Zigbee2MQTT network from Home Assistant (`zigbee` events of the shared stream; the
 * backend polls Home Assistant read-only). A failed read arrives as an empty snapshot and a
 * status error.
 */
export function useZigbee(stream?: EventStream) {
  const { data, phase, errorMessage } = usePolledSource('zigbee', whenValid(isZigbeeData), {
    stream,
    failure: () => t().sources.zigbee,
  })
  return { data, phase, errorMessage }
}
