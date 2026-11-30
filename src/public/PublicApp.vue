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
/** The full page's address for a page of it (`#/hosts`, ...). */
const fullBase = computed(() => (SITE.fullUrl ? (SITE.fullUrl.endsWith('/') ? SITE.fullUrl : `${SITE.fullUrl}/`) : ''))
/** The lab view's page switch, as on the full page: Home is this page, the others open there. */
const labPages = computed(() => {
  const pages = t().header.pages
  return [
    { href: `${fullBase.value}#/hosts`, text: pages.hosts },
    { href: `${fullBase.value}#/topology`, text: pages.topology },
    { href: `${fullBase.value}#/arp`, text: pages.arp },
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
      <Transition name="lab-fade">
        <nav v-if="lab" class="lab-pages" :aria-label="t().publicPage.lab.label">
          <span class="lab-page is-active" aria-current="page">{{ t().header.pages.home }}</span>
          <a v-for="page in labPages" :key="page.href" class="lab-page" :href="page.href">{{ page.text }}</a>
        </nav>
      </Transition>
      <LangSwitch class="public-lang" />
    </header>

    <p v-if="homeLost" class="notice home-lost" role="status">
      {{ t().publicPage.homeLost(lostSince || null) }}
    </p>

    <InfoPanels v-bind="panels" />

    <div ref="gridWrap" class="tiles-wrap" :class="{ 'is-lab': lab }">
      <!-- Always in place, so the grid does not move when the lab view comes or goes. -->
      <div class="lab-toolbar">
        <a v-if="lab" class="tb-btn lab-edit" :href="`${fullBase}#/`" :title="t().publicPage.lab.edit">{{ t().tiles.edit }}</a>
      </div>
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
  position: relative;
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
/*
 * The lab view: tiles are links, drawn as raised acrylic panes. A soft glow comes up behind the
 * grid; the panes, translucent and blurring it, take on a light top edge and a shadow, and lift
 * slightly under the pointer. Only opacity, transform and shadows change: nothing moves in the
 * layout, and the pointer stays as it is.
 */
.tiles-wrap::before {
  content: '';
  position: absolute;
  inset: 20px -40px -40px;
  z-index: 0;
  pointer-events: none;
  background:
    radial-gradient(40% 55% at 18% 35%, oklch(0.6 0.14 230 / 0.34), transparent 70%),
    radial-gradient(35% 50% at 70% 60%, oklch(0.6 0.15 290 / 0.28), transparent 70%),
    radial-gradient(30% 45% at 95% 20%, oklch(0.65 0.12 170 / 0.22), transparent 70%);
  filter: blur(24px);
  opacity: 0;
  transition: opacity 0.6s ease;
}
.tiles-wrap.is-lab::before {
  opacity: 1;
}
.tiles-grid {
  position: relative;
  z-index: 1;
}
.tile.is-link {
  transition: transform 0.18s ease-out;
}
.tile.is-link :deep(.tile-body) {
  background:
    linear-gradient(165deg, oklch(1 0 0 / 0.075), oklch(1 0 0 / 0.012) 42%, oklch(0 0 0 / 0.06)),
    oklch(0.2 0.01 250 / 0.55);
  border-color: oklch(1 0 0 / 0.09);
  -webkit-backdrop-filter: blur(16px) saturate(1.5);
  backdrop-filter: blur(16px) saturate(1.5);
  box-shadow:
    inset 0 1px 0 oklch(1 0 0 / 0.13),
    inset 0 -1px 0 oklch(0 0 0 / 0.25),
    0 1px 1px oklch(0 0 0 / 0.35),
    0 8px 20px -8px oklch(0 0 0 / 0.75);
  transition: box-shadow 0.18s ease-out, border-color 0.18s ease-out, background-color 0.18s ease-out;
  animation: lab-raise 0.45s ease-out both;
}
.tile.is-link :deep(.tile-body.is-down) {
  background:
    linear-gradient(165deg, oklch(1 0 0 / 0.06), oklch(1 0 0 / 0.01) 42%),
    oklch(0.24 0.06 27 / 0.7);
  border-color: oklch(0.55 0.12 27 / 0.45);
}
.tile.is-link:hover,
.tile.is-link:focus-visible {
  transform: translateY(-3px);
}
.tile.is-link:hover :deep(.tile-body),
.tile.is-link:focus-visible :deep(.tile-body) {
  border-color: oklch(1 0 0 / 0.2);
  background-color: oklch(0.23 0.012 250 / 0.6);
  box-shadow:
    inset 0 1px 0 oklch(1 0 0 / 0.24),
    inset 0 -1px 0 oklch(0 0 0 / 0.25),
    0 0 0 1px oklch(0.75 0.08 230 / 0.18),
    0 3px 4px oklch(0 0 0 / 0.4),
    0 18px 34px -10px oklch(0 0 0 / 0.9);
}
@keyframes lab-raise {
  from {
    background-color: var(--color-bg-tile);
    box-shadow:
      inset 0 1px 0 oklch(1 0 0 / 0),
      inset 0 -1px 0 oklch(0 0 0 / 0),
      0 0 0 oklch(0 0 0 / 0),
      0 0 0 -8px oklch(0 0 0 / 0);
  }
}
@media (prefers-reduced-motion: reduce) {
  .tiles-wrap::before,
  .tile.is-link,
  .tile.is-link :deep(.tile-body) {
    transition: none;
    animation: none;
  }
  .tile.is-link:hover,
  .tile.is-link:focus-visible {
    transform: none;
  }
}
.tile.is-link:focus-visible {
  outline: 1px solid var(--color-text-accent);
  outline-offset: 2px;
}

/* The lab view: the full page's page switch (Home is this page), at the right before the language switch. */
.lab-pages {
  margin-left: auto;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 2px;
  height: var(--header-control-height);
  padding: 3px;
  border: 1px solid var(--color-border-guest);
  border-radius: var(--radius-md);
  background: var(--color-bg-slot);
  font-family: var(--font-mono);
}
.lab-page {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 92px;
  padding: 5px 16px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  letter-spacing: 0.03em;
  color: var(--color-text-muted);
  transition: color 0.18s ease, background-color 0.18s ease;
}
.lab-page.is-active {
  color: var(--color-text-host);
  background: var(--color-bg-hover);
  box-shadow: inset 0 0 0 1px var(--color-border-btn-hover);
}
a.lab-page:hover {
  color: var(--color-text-secondary);
  background: var(--color-bg-control-hover);
}
.lab-pages + .public-lang {
  margin-left: 0;
}
a.lab-page:focus-visible {
  outline: 1px solid var(--color-border-btn-hover);
  outline-offset: 1px;
}
.lab-fade-enter-active,
.lab-fade-leave-active {
  transition: opacity 0.2s ease;
}
.lab-fade-enter-from,
.lab-fade-leave-to {
  opacity: 0;
}

/* The lab view: "Edit" above the grid, as on the full page's Home. */
.lab-toolbar {
  display: flex;
  justify-content: flex-end;
  min-height: 26px;
  margin-bottom: 10px;
  font-family: var(--font-mono);
  font-size: 12px;
}
.tb-btn {
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  padding: 4px 10px;
  color: var(--color-text-dim);
  transition: color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;
}
.tb-btn:hover,
.tb-btn:focus-visible {
  color: var(--color-text-secondary);
  background: var(--color-bg-control-hover);
  border-color: var(--color-border-guest);
}

@media (max-width: 1100px) {
  .lab-pages + .public-lang {
    margin-left: auto;
  }
  .lab-pages {
    order: 10;
    width: 100%;
  }
  .lab-page {
    min-width: 0;
    padding: 5px 4px;
  }
}

@media (max-width: 560px) {
  .public-app {
    padding: 14px 16px 20px;
  }
}
</style>
