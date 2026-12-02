import { useIntervalFn } from '@vueuse/core'
import { computed, shallowRef } from 'vue'
import { buildSparkline } from '../domain/proxmox'
import { datacenterSummary, isPowerData, isWanData, powerView, proxmoxView, truenasView, wanView } from '../presentation/panels'
import { nasStorage, proxmoxSummary, truenasFill, type TileLiveContext } from '../presentation/tileLive'
import type { SourceStatus } from '../types/stream'
import type { useLab } from './useLab'
import { usePolledSource, whenValid } from './usePolledSource'
import type { useSourceStatuses } from './useSourceStatuses'
import type { useTrueNas } from './useTrueNas'
import type { useWifi } from './useWifi'
import type { useZigbee } from './useZigbee'

export function useHomeLive(deps: {
  lab: ReturnType<typeof useLab>
  sources: ReturnType<typeof useSourceStatuses>
  wifi: ReturnType<typeof useWifi>
  zigbee: ReturnType<typeof useZigbee>
  truenas: ReturnType<typeof useTrueNas>
}) {
  const { lab, sources, wifi, zigbee, truenas } = deps

  /** Live data the tiles can show, from the sources the dashboard already reads. */
  const tileLive = computed<TileLiveContext>(() => {
    const containers = lab.containers.value
    const proxmox = lab.proxmoxData.value
    const counts = lab.counts.value
    const statuses = Object.values(sources.statuses.value)
    return {
      online: !lab.offlineSince.value && sources.streamState.value === 'open',
      containers: containers
        ? {
            running: containers.filter((c) => c.state === 'running').length,
            total: containers.length,
            nodes: new Set(containers.map((c) => c.env)).size,
            stacks: new Set(containers.filter((c) => c.stack).map((c) => `${c.env}/${c.stack}`)).size,
          }
        : null,
      proxmox: proxmox ? proxmoxSummary(proxmox.resources, proxmox.rrdByNode, buildSparkline) : null,
      zigbee: zigbee.data.value ? zigbee.data.value.devices.length : null,
      wifi: wifi.data.value ? wifi.data.value.clients.length : null,
      lab: counts ? { machines: counts.machines, guests: counts.guests, containers: counts.containers } : null,
      nas: (truenas.pools.value ? truenasFill(truenas.pools.value) : null) ?? (proxmox ? nasStorage(proxmox.resources) : null),
      sources: statuses.length ? { live: statuses.filter((s) => s?.state === 'live').length, total: statuses.length } : null,
    }
  })

  /* The information panels above the tiles. */
  const wan = usePolledSource('wan', whenValid(isWanData))
  const power = usePolledSource('power', whenValid(isPowerData))
  const panelNow = shallowRef(new Date())
  useIntervalFn(() => {
    panelNow.value = new Date()
  }, 10_000)
  const panels = computed(() => {
    const now = panelNow.value
    const online = tileLive.value.online
    const proxmox = lab.proxmoxData.value
    const proxmoxError = lab.proxmoxError.value
    const proxmoxStatus: SourceStatus | null =
      lab.proxmoxPhase.value === 'failed' && proxmoxError
        ? { type: 'status', state: 'error', error: proxmoxError, updatedAt: null, periodS: 0 }
        : null
    return {
      wan: wan.present.value ? wanView(wan.data.value, wan.status.value, online, now) : null,
      proxmox: proxmoxView(proxmox ? datacenterSummary(proxmox.resources, proxmox.rrdByNode) : null, proxmoxStatus, online),
      truenas: truenasView(truenas.pools.value, truenas.status.value, online, now),
      power: power.present.value ? powerView(power.data.value, power.status.value, online, now) : null,
    }
  })

  /**
   * Which panels already show home's own data (with the Proxmox load graphs too). The one page
   * keeps the public document's panel until then, so a panel does not empty and refill when the
   * lab view comes on (src/public/PublicApp.vue).
   */
  const panelsReady = computed(() => {
    const proxmox = lab.proxmoxData.value
    return {
      wan: !!wan.data.value && tileLive.value.online,
      proxmox: !!proxmox && Object.keys(proxmox.rrdByNode).length > 0 && tileLive.value.online,
      truenas: !!truenas.pools.value && tileLive.value.online,
      power: !!power.data.value && tileLive.value.online,
    }
  })

  return { tileLive, panels, panelsReady }
}
