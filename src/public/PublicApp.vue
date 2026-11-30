<script setup lang="ts">
import LangSwitch from '../components/LangSwitch.vue'
import ViewSwitch from '../components/ViewSwitch.vue'
import { t } from '../i18n'
import { useElementSize, useIntervalFn } from '@vueuse/core'
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import TileCard from '../components/TileCard.vue'
import { flowOrder, gridExtent } from '../domain/tiles'
import InfoPanels from '../components/InfoPanels.vue'
import { powerView, proxmoxView, truenasView, wanView } from '../presentation/panels'
import { resolveIcon } from '../presentation/tileIcons'
import { tileView, type TileLiveContext } from '../presentation/tileLive'
import type { TileCheck } from '../types/tiles'
import type { PublicDocument, PublicTile } from '../types/public'
import { countsLine, fetchPublic } from './api'
import { createLiveFeed, liveUrl, LIVE_STALE_MS } from './live'
import { fetchLabTiles, labCards, labSeen, rememberLab, type LabCard, type LabTile } from './lab'

/**
 * The public page: the Home page's tiles marked public, for viewing only: not links, and no
 * address anywhere (the data carries none); no editing, import or export, no other pages.
 * Totals without names in the header. The data comes live from this site's own service
 * (`/live`, a WebSocket relayed from home); GET /api/public only when the feed cannot open.
 */
const doc = ref<PublicDocument | null>(null)
const failed = ref(false)

/* Home's state as the service reports it, and the time of home's last message. */
const homeOnline = ref<boolean | null>(null)
const offlineSince = ref<Date | null>(null)
const lastFromHome = ref<Date | null>(null)
const lastHeardAt = ref<number | null>(null)
const clock = ref(Date.now())
useIntervalFn(() => {
  clock.value = Date.now()
}, 5_000)

/** "Дім не на зв'язку з HH:MM": the service says so, or home has been silent too long. */
const homeLost = computed(() => {
  if (homeOnline.value === false) return true
  return homeOnline.value === true && lastHeardAt.value !== null && clock.value - lastHeardAt.value > LIVE_STALE_MS
})
const lostSince = computed(() => {
  const since = homeOnline.value === false ? offlineSince.value : null
  const at = since ?? lastFromHome.value
  if (!at) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  const sameDay = at.toDateString() === new Date(clock.value).toDateString()
  const hm = `${pad(at.getHours())}:${pad(at.getMinutes())}`
  return sameDay ? hm : `${pad(at.getDate())}.${pad(at.getMonth() + 1)} ${hm}`
})

let feed: { close(): void } | null = null
let fallback: AbortController | null = null

async function loadOnce(): Promise<void> {
  fallback?.abort()
  fallback = new AbortController()
  try {
    doc.value = await fetchPublic(fallback.signal)
    failed.value = false
  } catch (exc) {
    if ((exc as Error).name !== 'AbortError' && !doc.value) failed.value = true
  }
}

/*
 * The view switch "public · lab". The lab view stays on this page: it reads the tile list with
 * addresses from the full page's backend (src/public/lab.ts) and shows every tile as a link,
 * with links to the full page's other pages in the header. Back to "public", the addresses are
 * dropped. Nothing is reloaded either way.
 *
 * The switch is shown while
 * - the service says this browser is at home (its public address is home's own; see
 *   cloudflare/src/network.ts): no request to home is needed for that, so away from home
 *   nothing fails and nothing is logged; or
 * - the tile list was read directly in this page (a VPN that routes only the home subnets).
 *   A browser that once opened the lab view tries that once on load, when the service says it
 *   is not at home; there are no periodic checks.
 * A failed read hides the switch (and leaves the lab view); so do `offline` and losing both.
 */
const SITE = typeof __PUBLIC_SITE__ === 'undefined' ? { fullUrl: null } : __PUBLIC_SITE__
const atHome = ref(false)
const reachedDirectly = ref(false)
const mode = ref<'public' | 'lab'>('public')
const labTiles = shallowRef<LabTile[] | null>(null)
/** Re-created after a failed switch, so its thumb returns to "public". */
const switchKey = ref(0)
const available = computed(() => !!SITE.fullUrl && (atHome.value || reachedDirectly.value))
const lab = computed(() => mode.value === 'lab' && labTiles.value !== null)
const labLinks = computed(() => {
  if (!SITE.fullUrl) return []
  const base = SITE.fullUrl.endsWith('/') ? SITE.fullUrl : `${SITE.fullUrl}/`
  const pages = t().header.pages
  return [
    { href: `${base}#/hosts`, text: pages.hosts },
    { href: `${base}#/topology`, text: pages.topology },
    { href: `${base}#/arp`, text: pages.arp },
    { href: `${base}#/`, text: t().publicPage.lab.edit },
  ]
})

function leaveLab(): void {
  mode.value = 'public'
  labTiles.value = null
}

let labRound = 0
async function enterLab(): Promise<void> {
  if (!SITE.fullUrl) return
  const mine = ++labRound
  try {
    const tiles = await fetchLabTiles(SITE.fullUrl)
    if (mine !== labRound) return
    labTiles.value = tiles
    mode.value = 'lab'
    reachedDirectly.value = true
    rememberLab()
  } catch {
    if (mine !== labRound) return
    reachedDirectly.value = false
    switchKey.value++
  }
}

function toggleView(): void {
  if (mode.value === 'lab') {
    labRound++
    leaveLab()
  } else void enterLab()
}

/** The fallback for a browser that once opened the lab view: one read on load, data dropped. */
let fallbackTried = false
async function tryFallback(): Promise<void> {
  if (fallbackTried || !SITE.fullUrl || !labSeen()) return
  fallbackTried = true
  try {
    await fetchLabTiles(SITE.fullUrl)
    reachedDirectly.value = true
  } catch {
    // Not reachable from here: no switch.
  }
}

watch(available, (yes) => {
  if (!yes) leaveLab()
})

function onOffline(): void {
  atHome.value = false
  reachedDirectly.value = false
}

onMounted(() => {
  let opened = false
  feed = createLiveFeed({
    url: liveUrl(),
    handlers: {
      doc(next) {
        doc.value = next
        failed.value = false
      },
      home(online, since) {
        homeOnline.value = online
        offlineSince.value = since
        if (online) lastHeardAt.value = Date.now()
      },
      here(home) {
        atHome.value = home
        if (!home) void tryFallback()
      },
      alive(sentAt) {
        lastHeardAt.value = Date.now()
        if (sentAt) lastFromHome.value = sentAt
      },
      connected(open) {
        if (open) opened = true
        else {
          homeOnline.value = null
          atHome.value = false
        }
      },
    },
  })
  // The feed did not open soon: show what the service last had, once.
  setTimeout(() => {
    if (!opened && !doc.value) void loadOnce()
    if (!opened) void tryFallback()
  }, 3_000)
  window.addEventListener('offline', onOffline)
})
onUnmounted(() => {
  feed?.close()
  fallback?.abort()
  window.removeEventListener('offline', onOffline)
})

/* The information panels, read-only. */
const panels = computed(() => {
  const p = doc.value?.panels
  const now = new Date(clock.value)
  return {
    wan: p?.wan ? wanView(p.wan, null, true, now) : null,
    proxmox: p?.proxmox ? proxmoxView(p.proxmox, null, true) : null,
    truenas: p?.truenas ? truenasView(p.truenas.pools, null, true, now) : null,
    power: p?.power ? powerView(p.power, null, true, now) : null,
  }
})

const summary = computed(() => (doc.value ? countsLine(doc.value.counts) : ''))

/** The Home page's grid: the same cell and gap, the saved layout when it fits, else reading order. */
const CELL_W = 214
const CELL_H = 84
const GAP = 12

const gridWrap = ref<HTMLElement | null>(null)
const { width } = useElementSize(gridWrap)
const tiles = computed<(PublicTile | LabCard)[]>(() =>
  lab.value ? labCards(labTiles.value!, doc.value?.tiles ?? []) : doc.value?.tiles ?? [],
)
const fitColumns = computed(() => Math.max(1, Math.floor((width.value + GAP) / (CELL_W + GAP))))
const extent = computed(() => gridExtent(tiles.value))
const placed = computed(() => extent.value.cols <= fitColumns.value)

const gridStyle = computed(() =>
  placed.value
    ? {
        gridTemplateColumns: `repeat(${fitColumns.value}, ${CELL_W}px)`,
        gridTemplateRows: `repeat(${Math.max(1, extent.value.rows)}, ${CELL_H}px)`,
      }
    : { gridTemplateColumns: `repeat(auto-fill, minmax(min(${CELL_W}px, 100%), 1fr))`, gridAutoRows: `${CELL_H}px` },
)
const cellStyle = (tile: PublicTile) => (placed.value ? { gridColumn: tile.col + 1, gridRow: tile.row + 1 } : {})

/** The clock of "down for N min", moved twice a minute. */
const now = shallowRef(new Date())
useIntervalFn(() => {
  now.value = new Date()
}, 30_000)

/** No live widgets on the public page: only the reachability of each address. */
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

function check(tile: PublicTile | LabCard): TileCheck | undefined {
  if (!tile.status) return undefined
  return { url: (tile as Partial<LabCard>).url ?? '', up: tile.status.up, code: 0, ms: tile.status.ms, error: '', since: tile.status.since ?? '' }
}

const cards = computed(() =>
  (placed.value ? tiles.value : flowOrder(tiles.value)).map((tile) => {
    const url = (tile as Partial<LabCard>).url ?? ''
    // In the public view the tile's address is not known: the view is computed for an empty one.
    const view = tileView({ url, check: tile.check }, check(tile), null, LIVE, now.value)
    const states = t().publicPage.tileState
    const state = !tile.check ? '' : !tile.status ? states.unknown : tile.status.up ? states.up : states.down
    return {
      tile,
      url: url || null,
      icon: resolveIcon({ name: tile.name, url, icon: tile.icon }),
      view: { ...view, title: url },
      label: `${tile.name}${state}`,
    }
  }),
)
</script>

<template>
  <main class="public-app">
    <header class="public-header">
      <span class="homelab-title">homelab</span>
      <!-- A fixed slot: the counts after it stay put when the switch appears or hides. -->
      <span class="view-slot">
        <ViewSwitch v-if="available" :key="switchKey" :current="lab ? 'lab' : 'public'" :href="SITE.fullUrl ?? ''" @go="toggleView" />
      </span>
      <span v-if="summary" class="homelab-counts">{{ summary }}</span>
      <nav v-if="lab" class="lab-links" :aria-label="t().publicPage.lab.label">
        <a v-for="link in labLinks" :key="link.href" :href="link.href">{{ link.text }}</a>
      </nav>
      <LangSwitch class="public-lang" />
    </header>

    <p v-if="homeLost" class="notice home-lost" role="status">
      {{ t().publicPage.homeLost(lostSince || null) }}
    </p>

    <InfoPanels v-bind="panels" />

    <div ref="gridWrap" class="tiles-wrap">
      <p v-if="failed && !doc" class="notice">{{ t().publicPage.unavailable }}</p>
      <p v-else-if="doc && cards.length === 0" class="notice">{{ t().publicPage.noTiles }}</p>
      <ul v-if="cards.length" class="tiles-grid" :style="gridStyle" :aria-label="t().publicPage.services">
        <li v-for="card in cards" :key="card.tile.id" :style="cellStyle(card.tile)">
          <a v-if="card.url" class="tile is-link" :href="card.url" :title="card.view.title" target="_blank" rel="noopener noreferrer">
            <TileCard :name="card.tile.name" :icon="card.icon" :view="card.view" />
          </a>
          <div v-else class="tile" role="group" :aria-label="card.label">
            <TileCard :name="card.tile.name" :icon="card.icon" :view="card.view" />
          </div>
        </li>
      </ul>
    </div>
  </main>
</template>

<style>
*, *::before, *::after {
  box-sizing: border-box;
}
body {
  margin: 0;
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
</style>

<style scoped>
.public-app {
  min-height: 100vh;
  padding: 18px 28px 24px;
  display: flex;
  flex-direction: column;
  gap: 22px;
}

/* The language buttons at the right end of the header. */
.public-lang {
  margin-left: auto;
}

.public-header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 14px;
  min-height: var(--header-control-height);
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--color-text-dim);
}
.homelab-title {
  font-family: var(--font-sans);
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--color-text-title);
}
/* Holds the view switch, or keeps its place when the switch is not shown. */
.view-slot {
  display: inline-flex;
  flex: none;
  align-self: center;
  width: 160px;
  height: 24px;
}

.homelab-counts {
  color: var(--color-text-muted);
  font-size: 12px;
}

.tiles-wrap {
  min-width: 0;
}
.notice {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--color-text-muted);
}

.home-lost {
  padding: 8px 12px;
  border-left: 3px solid var(--color-notice-warn-border);
  border-radius: var(--radius-sm);
  background: var(--color-notice-warn-bg);
  color: var(--color-notice-warn-text);
}

.tiles-grid {
  display: grid;
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.tiles-grid li {
  min-width: 0;
}
.tile {
  display: block;
  height: 100%;
  border-radius: var(--radius-lg);
}
/* The lab view: tiles are links (as on the full page's Home). */
.tile.is-link:hover :deep(.tile-body) {
  border-color: var(--color-border-btn-hover);
  background: var(--color-bg-control-hover);
}
.tile.is-link:hover :deep(.tile-body.is-down) {
  background: oklch(0.24 0.05 27);
}
.tile.is-link:focus-visible {
  outline: 1px solid var(--color-text-accent);
  outline-offset: 2px;
}

/* The lab view: the full page's other pages, after the counts. */
.lab-links {
  display: flex;
  gap: 14px;
  font-family: var(--font-mono);
  font-size: 12px;
}
.lab-links a {
  color: var(--color-text-secondary);
}
.lab-links a:hover,
.lab-links a:focus-visible {
  color: var(--color-text-title);
}

@media (max-width: 560px) {
  .public-app {
    padding: 14px 16px 20px;
  }
}
</style>
