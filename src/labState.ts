import type { ComputedRef, Ref } from 'vue'
import type { ArpPhase } from './composables/useArp'
import type { StreamState } from './composables/useEventStream'
import type { SourceStatuses } from './composables/useSourceStatuses'
import type { useTiles } from './composables/useTiles'
import type { TreeCounts } from './domain/model'
import type { PowerView, ProxmoxView, TrueNasView, WanView } from './presentation/panels'
import type { Page } from './presentation/route'
import type { TileLiveContext } from './presentation/tileLive'

export interface PanelViews {
  wan: WanView | null
  proxmox: ProxmoxView | null
  truenas: TrueNasView | null
  power: PowerView | null
}

/**
 * What the lab's part (src/App.vue, embedded) hands to the one page (src/public/PublicApp.vue)
 * while the lab view is on: the page keeps its header, its panels and its grid of tiles, and
 * feeds them from here instead of the public document. Nothing is rebuilt on the switch.
 */
export interface LabState {
  page: Readonly<Ref<Page>>
  /** The Home page is the one on screen (false while another page is shown or still leaving). */
  homeShown: Readonly<Ref<boolean>>
  offline: Readonly<Ref<boolean>>
  tiles: ReturnType<typeof useTiles>
  tileLive: ComputedRef<TileLiveContext>
  panels: ComputedRef<PanelViews>
  /** The panels that already show home's own data; the others keep the public document's. */
  panelsReady: ComputedRef<Record<keyof PanelViews, boolean>>
  editRequested: Readonly<Ref<boolean>>
  header: ComputedRef<{
    counts: TreeCounts | null
    refreshing: boolean
    updatedAt: Date | null
    statuses: SourceStatuses
    streamState: StreamState
    arpPhase: ArpPhase
    arpDisconnected: number
  }>
  refresh: () => void
}
