<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, onUnmounted, provide, reactive, ref, shallowRef, watch, watchEffect } from 'vue'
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
import { STREAM_LOST_REPEAT_MS } from './config'
import { useHomeLive } from './composables/useHomeLive'
import { usePageRoute } from './composables/usePageRoute'
import { useReachability, type Reach } from './composables/useReachability'
import { useLab } from './composables/useLab'
import { useSourceStatuses } from './composables/useSourceStatuses'
import { useTiles } from './composables/useTiles'
import { useTrueNas } from './composables/useTrueNas'
import { useWifi } from './composables/useWifi'
import { useZigbee } from './composables/useZigbee'
import { countViews, type ArpPresenceIndex } from './domain/arp'
import type { Machine } from './domain/model'
import { hostLinksKey, statusPhaseKey, topologyDevicesKey } from './injection'
import type { LabState } from './labState'
import { fetchSite, NO_SITE, type SiteLinks } from './site'
import { t } from './i18n'

/** The Topology page and elkjs come in their own chunk, loaded on the first visit. */
const TopologyPage = defineAsyncComponent({
  loader: () => import('./components/TopologyPage.vue'),
  loadingComponent: LoadingSpinner,
  delay: 150,
})

/**
 * `embedded`: this app is the lab's part of the one page (src/public/PublicApp.vue), which
 * mounts it while home answers and takes it away when home is lost. The one page keeps its own
 * header, panels and grid of tiles and only feeds them from here (`state`, see src/labState.ts):
 * embedded, this app draws just the lab's other pages (Hosts, Topology, ARP). The automatic exit
 * is the public page's (it is told when the stream is lost, `lost`). `links`: the stack's addresses (site.json), read
 * by the public page before it mounts this app, so that no request to the home backend starts
 * beside the opening event stream (in Firefox such a request broke the stream's connection).
 */
const props = defineProps<{ embedded?: boolean; links?: SiteLinks }>()
const emit = defineEmits<{ public: []; lost: []; state: [state: LabState | null] }>()

/*
 * Embedded, the event stream is also the sensor of the home network: when it is lost, and every
 * few seconds while it stays lost, the public page is told (`lost`) and decides whether to
 * take the lab view away.
 */
if (props.embedded) {
  const { disconnectedAt } = useEventStream()
  let lostTimer: ReturnType<typeof setInterval> | null = null
  const stopLost = () => {
    if (lostTimer !== null) clearInterval(lostTimer)
    lostTimer = null
  }
  watch(
    disconnectedAt,
    (since) => {
      stopLost()
      if (!since) return
      emit('lost')
      lostTimer = setInterval(() => emit('lost'), STREAM_LOST_REPEAT_MS)
    },
    { immediate: true },
  )
  onUnmounted(stopLost)
}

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

const { page, editRequested, appRoot, restoreScroll, onPageEntered } = usePageRoute()
const arpDisconnected = computed(() => countViews(arp.rows.value.values()).disconnected)

const outerTitle = typeof document === 'undefined' ? '' : document.title
watchEffect(() => {
  if (typeof document !== 'undefined') document.title = t().app.title(t().header.pages[page.value])
})
onUnmounted(() => {
  if (props.embedded) document.title = outerTitle
})

const machinesById = computed(
  () => new Map<string, Machine>((lab.tree?.machines ?? []).map((m) => [m.id, m])),
)
/** No topology and the inventory status explains why (none is on its way). */
/** No ARP presence is current while the stream is down: the topology shows none. */
const NO_PRESENCE: ArpPresenceIndex = new Map()
const topologyPresence = computed(() => (lab.offlineSince ? NO_PRESENCE : arp.presence.value))
const topologyUnavailable = computed(() => (lab.topology ? null : lab.inventoryError ?? lab.topologyError))

const { tileLive, panels } = useHomeLive({ lab: labState, sources, wifi, zigbee, truenas })

/*
 * Embedded: the Home page is the one page's own; it is shown again only once the page that was
 * on screen has left (the page transition is out-in).
 */
const homeShown = ref(page.value === 'home')
watch(page, (to) => {
  if (to !== 'home') homeShown.value = false
})
function onPageLeft() {
  homeShown.value = page.value === 'home'
}
if (props.embedded) {
  emit('state', {
    page,
    homeShown,
    offline: computed(() => !!labState.offlineSince.value),
    tiles,
    tileLive,
    panels,
    editRequested,
    header: computed(() => ({
      counts: labState.counts.value,
      refreshing: labState.isRefreshing.value,
      updatedAt: labState.updatedAt.value,
      statuses: sources.statuses.value,
      streamState: sources.streamState.value,
      arpPhase: arp.phase.value,
      arpDisconnected: arpDisconnected.value,
    })),
    refresh: labState.refresh,
  })
  onBeforeUnmount(() => emit('state', null))
}

const sourceWarnings = computed(() =>
  [
    { key: 'status', phase: lab.statusPhase, hasData: lab.hasStatusData, error: lab.statusError, stale: t().app.statusStale, none: t().app.statusNone },
    {
      key: 'containers',
      phase: lab.containerStatusPhase,
      hasData: lab.hasContainerStatusData,
      error: lab.containerStatusError,
      stale: t().app.containersStale,
      none: t().app.containersNone,
    },
    { key: 'proxmox', phase: lab.proxmoxPhase, hasData: lab.hasProxmoxData, error: lab.proxmoxError, stale: t().app.proxmoxStale, none: t().app.proxmoxNone },
  ]
    .filter((source) => source.phase === 'failed')
    .map((source) => ({ key: source.key, text: source.hasData ? source.stale : source.none, error: source.error })),
)

/*
 * Switching views: the view switch, and the automatic exit to the public page when
 * this page loses the home network (see useReachability). While the connection is lost the
 * links to lab services lead nowhere: they are drawn inactive and do not open (by pointer or
 * keyboard). The page's own pages (#/...) and the view switch stay usable.
 */
const site = shallowRef<SiteLinks>(props.links ?? NO_SITE)
onMounted(async () => {
  if (!props.links) site.value = await fetchSite()
})
provide(
  hostLinksKey,
  computed(() => ({ proxmoxWebUrl: site.value.proxmoxUrl, domainUrls: site.value.hostUrls })),
)
const { reach, linksOff } = props.embedded
  ? { reach: ref<Reach>('ok'), linksOff: ref(false) }
  : useReachability({ disconnectedAt: useEventStream().disconnectedAt, site })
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
  <component
    :is="embedded ? 'div' : 'main'"
    ref="appRoot"
    class="homelab-app"
    :class="[embedded ? 'lab-parts' : 'page-frame', { 'is-home': !embedded && page === 'home', 'is-offline': !!lab.offlineSince, 'links-off': linksOff }]"
    @click.capture="blockDeadLinks"
    @auxclick.capture="blockDeadLinks"
  >
    <AppHeader
      v-if="!embedded"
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

    <Transition name="page" mode="out-in" @enter="restoreScroll" @after-enter="onPageEntered" @after-leave="onPageLeft">
      <!-- Embedded, the Home page is the one page's own grid: only its place in the transition is kept. -->
      <span v-if="page === 'home' && embedded" key="home-place" hidden></span>
      <TilesPage
        v-else-if="page === 'home'"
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
            <NoticeBanner v-for="warning in sourceWarnings" :key="warning.key">
              {{ warning.text }} {{ warning.error }}
            </NoticeBanner>
          </template>

          <p v-if="lab.view === 'empty'" class="empty-state">
            {{ t().app.emptyInventory }}
          </p>
          <LabTree v-else-if="lab.tree" :tree="lab.tree" />
        </template>
      </div>
    </Transition>
  </component>
</template>

<style>
/* No connection: links to lab services are inactive (see blockDeadLinks). */
.links-off a[href]:not([href^='#']):not([data-keep-link]) {
  pointer-events: none;
  cursor: default;
  opacity: 0.45;
  filter: grayscale(1);
}

.homelab-app {
  gap: var(--space-lg);
}
/* Embedded: its pages stand in the one page's own column. */
.lab-parts {
  display: contents;
}

.hosts-page {
  display: flex;
  flex-direction: column;
  gap: var(--space-lg);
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

/* Stream down: the last metrics stay readable but visibly not live. */
.is-offline .host-metrics,
.is-offline .line-load {
  opacity: 0.4;
  filter: grayscale(1);
}

.empty-state {
  font-family: var(--font-mono);
  font-size: var(--text-md);
  color: var(--color-text-dim);
  padding: var(--space-3xl);
  text-align: center;
  background: var(--color-bg-tile);
  border: 1px dashed var(--color-border-dashed);
  border-radius: var(--radius-lg);
}
</style>
