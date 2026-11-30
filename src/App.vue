<script setup lang="ts">
import { useEventListener, useIntervalFn } from '@vueuse/core'
import { computed, defineAsyncComponent, onMounted, provide, reactive, ref, shallowRef, watch, watchEffect } from 'vue'
import AppHeader from './components/AppHeader.vue'
import ArpPage from './components/ArpPage.vue'
import ErrorPage from './components/ErrorPage.vue'
import InventorySkeleton from './components/InventorySkeleton.vue'
import LabTree from './components/LabTree.vue'
import LoadingSpinner from './components/LoadingSpinner.vue'
import NoticeBanner from './components/NoticeBanner.vue'
import OfflineBanner from './components/OfflineBanner.vue'
import InfoPanels from './components/InfoPanels.vue'
import TilesPage from './components/TilesPage.vue'
import { useArp } from './composables/useArp'
import { useEventStream } from './composables/useEventStream'
import { useReachability } from './composables/useReachability'
import { usePolledSource } from './composables/usePolledSource'
import { useFocusTarget } from './composables/useFocusTarget'
import { useLab } from './composables/useLab'
import { useSourceStatuses } from './composables/useSourceStatuses'
import { useTiles } from './composables/useTiles'
import { useTrueNas } from './composables/useTrueNas'
import { useWifi } from './composables/useWifi'
import { useZigbee } from './composables/useZigbee'
import { countViews, type ArpPresenceIndex } from './domain/arp'
import type { Machine } from './domain/model'
import { buildSparkline } from './domain/proxmox'
import { statusPhaseKey, topologyDevicesKey } from './injection'
import { parseHandoff, parseRoute, routeHash, withoutHandoff, type Page } from './presentation/route'
import { nasStorage, proxmoxSummary, truenasFill, type TileLiveContext } from './presentation/tileLive'
import { datacenterSummary, isPowerData, isWanData, powerView, proxmoxView, truenasView, wanView } from './presentation/panels'
import type { SourceStatus } from './types/stream'
import { fetchSite, NO_SITE, type SiteLinks } from './site'
import { setLang, t } from './i18n'

/** The Topology page and elkjs come in their own chunk, loaded on the first visit. */
const TopologyPage = defineAsyncComponent({
  loader: () => import('./components/TopologyPage.vue'),
  loadingComponent: LoadingSpinner,
  delay: 150,
})

const arp = useArp()
const sources = useSourceStatuses()
const wifi = useWifi()
const zigbee = useZigbee()
const labState = useLab(arp.presence)
const lab = reactive(labState)
/* Subscribed from the start (the stream sends each source's state once, on connect). */
const tiles = useTiles()
const truenas = useTrueNas()
provide(statusPhaseKey, labState.livePhase)
provide(topologyDevicesKey, labState.topologyDevices)

const hash = ref(typeof window === 'undefined' ? '' : window.location.hash)
useEventListener('hashchange', () => {
  hash.value = window.location.hash
})
const route = computed(() => parseRoute(hash.value))
/** A link from the public page's lab view: its language, and "Edit" opens the tiles in edit mode. */
const editRequested = ref(false)
watch(
  hash,
  (value) => {
    const handoff = parseHandoff(value)
    if (!handoff.lang && !handoff.edit) return
    if (handoff.lang) setLang(handoff.lang)
    if (handoff.edit) editRequested.value = true
    // Acted on once: a reload or a copied address does not repeat it.
    const clean = withoutHandoff(value)
    window.history.replaceState(null, '', clean || window.location.pathname)
    hash.value = clean
  },
  { immediate: true },
)
const page = computed<Page>(() => route.value.page)
// The request holds for the Home page it opened, not for a later return to it.
watch(page, () => {
  editRequested.value = false
})
const arpDisconnected = computed(() => countViews(arp.rows.value.values()).disconnected)

watchEffect(() => {
  if (typeof document !== 'undefined') document.title = t().app.title(t().header.pages[page.value])
})

const machinesById = computed(
  () => new Map<string, Machine>((lab.tree?.machines ?? []).map((m) => [m.id, m])),
)
/** No topology and the inventory status explains why (none is on its way). */
/** No ARP presence is current while the stream is down: the topology shows none. */
const NO_PRESENCE: ArpPresenceIndex = new Map()
const topologyPresence = computed(() => (lab.offlineSince ? NO_PRESENCE : arp.presence.value))
const topologyUnavailable = computed(() => (lab.topology ? null : lab.inventoryError ?? lab.topologyError))

/** Live data the tiles can show, from the sources the dashboard already reads. */
const tileLive = computed<TileLiveContext>(() => {
  const containers = labState.containers.value
  const proxmox = labState.proxmoxData.value
  const counts = lab.counts
  const statuses = Object.values(sources.statuses.value)
  return {
    online: !lab.offlineSince && sources.streamState.value === 'open',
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
const wan = usePolledSource('wan', isWanData)
const power = usePolledSource('power', isPowerData)
const panelNow = shallowRef(new Date())
useIntervalFn(() => {
  panelNow.value = new Date()
}, 10_000)
const panels = computed(() => {
  const now = panelNow.value
  const online = tileLive.value.online
  const proxmox = labState.proxmoxData.value
  const proxmoxStatus: SourceStatus | null =
    lab.proxmoxPhase === 'failed' && lab.proxmoxError
      ? { type: 'status', state: 'error', error: lab.proxmoxError, updatedAt: null, periodS: 0 }
      : null
  return {
    wan: wan.present.value ? wanView(wan.data.value, wan.status.value, online, now) : null,
    proxmox: proxmoxView(proxmox ? datacenterSummary(proxmox.resources, proxmox.rrdByNode) : null, proxmoxStatus, online),
    truenas: truenasView(truenas.pools.value, truenas.status.value, online, now),
    power: power.present.value ? powerView(power.data.value, power.status.value, online, now) : null,
  }
})

/* Each page keeps its own scroll position; restored when the page enters again. */
if (typeof window !== 'undefined' && 'scrollRestoration' in history) history.scrollRestoration = 'manual'
const scrollPositions: Partial<Record<Page, number>> = {}
watch(page, (_to, from) => {
  scrollPositions[from] = window.scrollY
})

/*
 * `?focus=<deviceId>`: once the page has entered, its target is scrolled into view and
 * highlighted, then the parameter is dropped (replaceState) so reload and Back do not replay
 * it. The focus wins over the restored scroll position.
 */
const appRoot = ref<HTMLElement | null>(null)
const focus = useFocusTarget({
  root: () => appRoot.value ?? document,
  clear: (id) => {
    if (route.value.focus !== id) return
    const next = routeHash(page.value)
    history.replaceState(history.state, '', next)
    hash.value = next
  },
})
function restoreScroll() {
  if (!route.value.focus) window.scrollTo(0, scrollPositions[page.value] ?? 0)
}
function onPageEntered() {
  if (route.value.focus) focus.show(route.value.focus)
}
/* A new focus on the page already shown (no transition), and a focus in the opening URL. */
watch(
  () => route.value,
  (to, from) => {
    if (to.focus && from && to.page === from.page && to.focus !== from.focus) focus.show(to.focus)
  },
)
onMounted(() => {
  if (route.value.focus) focus.show(route.value.focus)
})

/*
 * Switching views: the view switch, and the automatic exit to the public page when
 * this page loses the home network (see useReachability). While the connection is lost the
 * links to lab services lead nowhere: they are drawn inactive and do not open (by pointer or
 * keyboard). The page's own pages (#/...) and the view switch stay usable.
 */
const site = shallowRef<SiteLinks>(NO_SITE)
onMounted(async () => {
  site.value = await fetchSite()
})
const { reach, linksOff } = useReachability({ disconnectedAt: useEventStream().disconnectedAt, site })
const reachText = computed(() =>
  reach.value === 'checking'
    ? t().app.reachChecking
    : site.value.publicUrl
      ? t().app.reachPublic
      : t().app.reachPlain,
)
function blockDeadLinks(event: MouseEvent) {
  if (!linksOff.value) return
  const link = (event.target as Element | null)?.closest?.('a[href]')
  if (!link || link.hasAttribute('data-keep-link') || (link.getAttribute('href') ?? '').startsWith('#')) return
  event.preventDefault()
  event.stopPropagation()
}
</script>

<template>
  <main
    ref="appRoot"
    class="homelab-app"
    :class="{ 'is-offline': !!lab.offlineSince, 'links-off': linksOff }"
    @click.capture="blockDeadLinks"
    @auxclick.capture="blockDeadLinks"
  >
    <AppHeader
      :page="page"
      :counts="lab.counts"
      :refreshing="lab.isRefreshing"
      :updated-at="lab.updatedAt"
      :statuses="sources.statuses.value"
      :stream-state="sources.streamState.value"
      :arp-phase="arp.phase.value"
      :arp-disconnected="arpDisconnected"
      :public-url="site.publicUrl"
      @refresh="labState.refresh"
    />

    <NoticeBanner v-if="linksOff" kind="error" class="reach-banner">
      <strong>{{ t().app.reachTitle }}</strong> {{ reachText }}
    </NoticeBanner>

    <Transition name="page" mode="out-in" @enter="restoreScroll" @after-enter="onPageEntered">
      <TilesPage
        v-if="page === 'home'"
        key="home"
        :tiles="tiles.tiles.value"
        :checks="tiles.checks.value"
        :live="tileLive"
        :loaded="tiles.loaded.value"
        :writable="tiles.writable.value"
        :storage-message="tiles.storageMessage.value"
        :save-error="tiles.saveError.value"
        :start-editing="editRequested"
        @save="tiles.save"
        @open="tiles.countClick"
        @dismiss-error="tiles.dismissError"
      >
        <template #panels>
          <InfoPanels v-bind="panels" />
        </template>
      </TilesPage>

      <ArpPage
        v-else-if="page === 'arp'"
        key="arp"
        :rows="arp.rows.value"
        :phase="arp.phase.value"
        :error-message="arp.errorMessage.value"
      />

      <div v-else-if="page === 'topology'" key="topology" class="hosts-page">
        <ErrorPage
          v-if="lab.view === 'fatal'"
          :message="lab.fatalError ?? t().common.unknownError"
          :retrying="lab.isRefreshing"
          @retry="labState.refresh"
        />
        <template v-else>
          <OfflineBanner v-if="lab.offlineSince" :since="lab.offlineSince" />
          <NoticeBanner v-if="lab.refreshError && lab.topology">
            {{ t().app.topologyInventoryStale(lab.inventoryTimeText) }} {{ lab.refreshError }}
          </NoticeBanner>
          <NoticeBanner v-else-if="lab.topologyError && lab.topology">
            {{ t().app.topologyStale }} {{ lab.topologyError }}
          </NoticeBanner>
          <TopologyPage
            :topology="lab.topology"
            :machines="machinesById"
            :presence="topologyPresence"
            :unavailable="topologyUnavailable"
            :wifi="wifi.data.value"
            :wifi-error="wifi.errorMessage.value"
            :zigbee="zigbee.data.value"
          />
        </template>
      </div>

      <div v-else key="hosts" class="hosts-page">
        <ErrorPage
          v-if="lab.view === 'fatal'"
          :message="lab.fatalError ?? t().common.unknownError"
          :retrying="lab.isRefreshing"
          @retry="labState.refresh"
        />

        <InventorySkeleton v-else-if="lab.view === 'loading'" />

        <template v-else>
          <NoticeBanner v-if="lab.refreshError">
            {{ t().app.inventoryStale(lab.inventoryTimeText) }} {{ lab.refreshError }}
          </NoticeBanner>
          <OfflineBanner v-if="lab.offlineSince" :since="lab.offlineSince" />
          <template v-else>
            <NoticeBanner v-if="lab.statusPhase === 'failed'">
              <template v-if="lab.hasStatusData">
                {{ t().app.statusStale }} {{ lab.statusError }}
              </template>
              <template v-else>
                {{ t().app.statusNone }} {{ lab.statusError }}
              </template>
            </NoticeBanner>
            <NoticeBanner v-if="lab.containerStatusPhase === 'failed'">
              <template v-if="lab.hasContainerStatusData">
                {{ t().app.containersStale }} {{ lab.containerStatusError }}
              </template>
              <template v-else>
                {{ t().app.containersNone }} {{ lab.containerStatusError }}
              </template>
            </NoticeBanner>
            <NoticeBanner v-if="lab.proxmoxPhase === 'failed'">
              <template v-if="lab.hasProxmoxData">
                {{ t().app.proxmoxStale }} {{ lab.proxmoxError }}
              </template>
              <template v-else>
                {{ t().app.proxmoxNone }} {{ lab.proxmoxError }}
              </template>
            </NoticeBanner>
          </template>

          <p v-if="lab.view === 'empty'" class="empty-state">
            {{ t().app.emptyInventory }}
          </p>
          <LabTree v-else-if="lab.tree" :tree="lab.tree" />
        </template>
      </div>
    </Transition>
  </main>
</template>

<style>
*, *::before, *::after {
  box-sizing: border-box;
}

/* No connection: links to lab services are inactive (see blockDeadLinks). */
.links-off a[href]:not([href^='#']):not([data-keep-link]) {
  pointer-events: none;
  cursor: default;
  opacity: 0.45;
  filter: grayscale(1);
}

body {
  margin: 0;
  padding: 0;
  background: var(--color-bg-page);
  font-family: var(--font-sans);
  color: var(--color-text-primary);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

a {
  color: inherit;
  text-decoration: none;
}
a:hover {
  color: inherit;
}

.homelab-app {
  width: 100%;
  min-height: 100vh;
  box-sizing: border-box;
  background: var(--color-bg-page);
  padding: 18px 28px 24px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.hosts-page {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* Page change: a short, barely visible fade with a 4px drift. */
.page-enter-active,
.page-leave-active {
  transition: opacity 0.14s ease, transform 0.14s ease;
}
.page-enter-from {
  opacity: 0;
  transform: translateY(4px);
}
.page-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .page-enter-active,
  .page-leave-active {
    transition: none;
  }
}

/* The target of a `?focus=` jump: a short accent pulse (a static outline with reduced motion). */
[data-focus-flash] {
  outline: 2px solid var(--color-text-accent);
  outline-offset: 3px;
  animation: focus-pulse 0.8s ease-out 2;
}
@keyframes focus-pulse {
  0% {
    box-shadow: 0 0 0 0 color-mix(in oklch, var(--color-text-accent) 55%, transparent);
  }
  100% {
    box-shadow: 0 0 0 14px transparent;
  }
}
@media (prefers-reduced-motion: reduce) {
  [data-focus-flash] {
    animation: none;
  }
}

/* Stream down: the last metrics stay readable but visibly not live. */
.is-offline .host-metrics,
.is-offline .line-load {
  opacity: 0.4;
  filter: grayscale(1);
}

.empty-state {
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--color-text-dim);
  padding: 24px;
  text-align: center;
  background: var(--color-bg-tile);
  border: 1px dashed var(--color-border-dashed);
  border-radius: var(--radius-lg);
}
</style>
