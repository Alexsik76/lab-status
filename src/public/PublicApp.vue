<script setup lang="ts">
import AppHeader from '../components/AppHeader.vue'
import InfoPanels from '../components/InfoPanels.vue'
import TilesPage from '../components/TilesPage.vue'
import { t } from '../i18n'
import { computed, shallowRef, watch, type Component } from 'vue'
import type { LabState, PanelViews } from '../labState'
import { powerView, proxmoxView, truenasView, wanView } from '../presentation/panels'
import type { TileLiveContext } from '../presentation/tileLive'
import type { Tile, TileChecks } from '../types/tiles'
import { countsLine } from './api'
import { fetchSite, type SiteLinks } from '../site'
import { useLabView } from './useLabView'
import { usePublicFeed } from './usePublicFeed'

/**
 * The one page: one header, one row of panels and one grid of tiles, in two views.
 *
 * Its public view: the Home page's tiles for viewing only. A published service (a tile with an
 * internet address) links there; the others lie flat and carry no address (the data has none).
 * No editing, import or export, no other pages; totals without names in the header. The data
 * comes live from this site's own service (`/live`, a WebSocket relayed from home); GET
 * /api/public only when the feed cannot open.
 *
 * Its lab view, inside the home network only: the same header, panels and tiles, now fed from
 * the home backend (see useLabView and `apiUrl`): the tiles get their addresses and live
 * details, the toolbar its buttons (the editor works on the same grid), the header its page
 * switch and refresh block. Nothing is rebuilt on the switch: a tile keeps its element and its
 * icon. The lab's part (src/App.vue, embedded: the home backend's data and the pages Hosts,
 * Topology, ARP) is a chunk of its own, fetched when the view switch first becomes available,
 * so a visitor from outside never downloads it.
 */
const { doc, failed, homeLost, atHome, clock } = usePublicFeed({
  away: () => void labView.tryFallback(),
})
const labView = useLabView(atHome)
const { fullUrl, available, lab, switchKey, labFailed, toggleView, forceCheck, checkHome, toast } = labView

/**
 * The lab's part, once its chunk has arrived, and the stack's addresses it needs, read from
 * home each time the lab view comes on and before the part is mounted: once it holds the event
 * stream, no other request to home is started beside it. The public view stays until both are
 * there.
 */
const LabApp = shallowRef<Component | null>(null)
const labLinks = shallowRef<SiteLinks | null>(null)
let labAppAsked = false
watch(
  available,
  (yes) => {
    if (!yes || labAppAsked) return
    labAppAsked = true
    import('../App.vue').then(
      (module) => {
        LabApp.value = module.default
      },
      () => {
        // Not fetched (the network changed meanwhile): asked again when the switch next appears.
        labAppAsked = false
      },
    )
  },
  { immediate: true },
)
watch(
  lab,
  async (on) => {
    labLinks.value = null
    if (!on) return
    const links = await fetchSite()
    if (lab.value) labLinks.value = links
  },
  { immediate: true },
)
const showLab = computed(() => lab.value && LabApp.value !== null && labLinks.value !== null)

/** What the lab's part hands over while it is mounted (src/labState.ts). */
const labState = shallowRef<LabState | null>(null)
const labOn = computed(() => (showLab.value ? labState.value : null))
/** The tiles come from home once its list has arrived; until then the public ones stay. */
const labHome = computed(() => (labOn.value?.tiles.loaded.value ? labOn.value : null))

/*
 * The information panels: the public document's, each replaced by home's own once that has its
 * data (a panel that is still waiting, or whose stream is still opening, would show empty or
 * "unknown" for a moment: that blink is avoided). Back to public, the document's again.
 */
const publicPanels = computed<PanelViews>(() => {
  const p = doc.value?.panels
  const now = new Date(clock.value)
  return {
    wan: p?.wan ? wanView(p.wan, null, true, now) : null,
    proxmox: p?.proxmox ? proxmoxView(p.proxmox, null, true) : null,
    truenas: p?.truenas ? truenasView(p.truenas.pools, null, true, now) : null,
    power: p?.power ? powerView(p.power, null, true, now) : null,
  }
})
const panels = computed<PanelViews>(() => {
  const pub = publicPanels.value
  const state = labOn.value
  if (!state) return pub
  const own = state.panels.value
  const ready = state.panelsReady.value
  // A panel the public document does not have is home's own from the start (its waiting state included).
  const pick = <K extends keyof PanelViews>(key: K): PanelViews[K] => (ready[key] || !pub[key] ? own[key] ?? pub[key] : pub[key])
  return { wan: pick('wan'), proxmox: pick('proxmox'), truenas: pick('truenas'), power: pick('power') }
})

const summary = computed(() => (doc.value ? countsLine(doc.value.counts) : ''))

/*
 * The public document's tiles in the grid's own terms: no address of their own (the data has
 * none), only the internet address of a published service. The state is none while home is
 * not connected (the document is the last one home sent, so its states are not current).
 */
const publicTiles = computed<Tile[]>(() =>
  (doc.value?.tiles ?? []).map((tile) => ({
    id: tile.id,
    name: tile.name,
    url: '',
    icon: tile.icon,
    col: tile.col,
    row: tile.row,
    clicks: 0,
    pinned: false,
    check: tile.check,
    public: true,
    widget: 'none',
    publicUrl: tile.publicUrl,
  })),
)
const publicChecks = computed<TileChecks>(() => {
  const checks: TileChecks = {}
  if (homeLost.value) return checks
  for (const tile of doc.value?.tiles ?? []) {
    const status = tile.status
    if (!status) continue
    const result = { up: status.up, code: 0, ms: status.ms, error: '', since: status.since ?? '' }
    checks[tile.id] = { url: '', ...result, ...(tile.publicUrl ? { public: { url: tile.publicUrl, ...result } } : {}) }
  }
  return checks
})

/** No live widgets in the public view: only the reachability of each address. */
const LIVE: TileLiveContext = {
  online: true,
  containers: null,
  proxmox: null,
  zigbee: null,
  wifi: null,
  lab: null,
  sources: null,
  nas: null,
}

/** Changes with every round of home's checks: the published services' globes glow once. */
const pulse = computed(() => (homeLost.value ? null : doc.value?.updatedAt ?? null))

const header = computed(() => labOn.value?.header.value ?? null)
</script>

<template>
  <main class="page-frame home-app" :class="{ 'is-lab': !!labOn, 'is-offline': !!labOn?.offline.value }">
    <AppHeader
      embedded
      :page="labOn?.page.value ?? 'home'"
      :counts="header?.counts ?? null"
      :summary-text="header ? undefined : summary || null"
      :refreshing="header?.refreshing ?? false"
      :updated-at="header?.updatedAt ?? null"
      :statuses="header?.statuses"
      :stream-state="header?.streamState"
      :arp-phase="header?.arpPhase ?? 'loading'"
      :arp-disconnected="header?.arpDisconnected ?? 0"
      :view="lab ? 'lab' : 'public'"
      :switch-shown="available"
      :switch-key="switchKey"
      :holdable="!!fullUrl"
      :idle="!labOn"
      :no-pages="!fullUrl"
      @toggle="toggleView"
      @hold="forceCheck"
      @refresh="labOn?.refresh()"
    />

    <p v-if="labFailed" class="notice home-lost lab-failed" role="status">{{ t().publicPage.lab.failed }}</p>

    <!-- The lab's part: the home backend's data for what is above and below, and the lab's other pages. -->
    <component :is="LabApp" v-if="showLab && labLinks" embedded :links="labLinks" @lost="checkHome" @state="labState = $event" />

    <TilesPage
      v-show="!labOn || labOn.homeShown.value"
      :tiles="labHome ? labHome.tiles.tiles.value : publicTiles"
      :checks="labHome ? labHome.tiles.checks.value : publicChecks"
      :live="labHome ? labHome.tileLive.value : LIVE"
      :loaded="!!labHome || !!doc"
      :writable="!!labHome && labHome.tiles.writable.value"
      :storage-message="labHome ? labHome.tiles.storageMessage.value : null"
      :save-error="labHome ? labHome.tiles.saveError.value : null"
      :start-editing="!!labHome && labHome.editRequested.value"
      :readonly="!labHome"
      :pulse="labHome ? null : pulse"
      :loading-text="failed ? t().publicPage.unavailable : undefined"
      :empty-text="labHome ? undefined : t().publicPage.noTiles"
      @save="labHome?.tiles.save($event)"
      @open="labHome?.tiles.countClick($event)"
      @dismiss-error="labHome?.tiles.dismissError()"
    >
      <template #panels>
        <InfoPanels v-bind="panels" />
      </template>
    </TilesPage>
    <Transition name="lab-fade">
      <p v-if="toast" class="lab-toast" :class="{ 'is-warn': toast === 'unreachable' }" role="status">{{ t().publicPage.lab.toast[toast] }}</p>
    </Transition>
  </main>
</template>

<style scoped>
.home-app {
  gap: var(--space-lg);
}

.notice {
  margin: 0;
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  color: var(--color-text-muted);
}

.home-lost {
  padding: var(--space-sm) var(--space-lg);
  border-left: 3px solid var(--color-notice-warn-border);
  border-radius: var(--radius-sm);
  background: var(--color-notice-warn-bg);
  color: var(--color-notice-warn-text);
}

/* The long press's message: at the bottom of the window, over the page, for a few seconds. */
.lab-toast {
  position: fixed;
  left: 50%;
  bottom: var(--space-3xl);
  z-index: 20;
  max-width: calc(100vw - 2 * var(--space-lg));
  margin: 0;
  padding: var(--space-sm) var(--space-lg);
  transform: translateX(-50%);
  border: 1px solid var(--color-border-dashed);
  border-radius: var(--radius-sm);
  background: var(--color-bg-tile);
  color: var(--color-text-primary);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  box-shadow: 0 4px 16px rgb(0 0 0 / 0.35);
}

.lab-toast.is-warn {
  border-color: var(--color-notice-warn-border);
  background: var(--color-notice-warn-bg);
  color: var(--color-notice-warn-text);
}

.lab-fade-enter-active,
.lab-fade-leave-active {
  transition: opacity 0.2s ease;
}
.lab-fade-enter-from,
.lab-fade-leave-to {
  opacity: 0;
}

@media (max-width: 560px) {
  .home-app {
    padding: var(--space-xl) var(--space-xl) var(--space-2xl);
  }
}
</style>
