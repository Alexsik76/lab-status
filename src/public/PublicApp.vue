<script setup lang="ts">
import { useElementSize, useIntervalFn } from '@vueuse/core'
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import TileCard from '../components/TileCard.vue'
import { flowOrder, gridExtent } from '../domain/tiles'
import InfoPanels from '../components/InfoPanels.vue'
import { powerView, proxmoxView, truenasView, wanView } from '../presentation/panels'
import { resolveIcon } from '../presentation/tileIcons'
import { tileView, type TileLiveContext } from '../presentation/tileLive'
import type { TileCheck } from '../types/tiles'
import type { PublicDocument, PublicTile } from '../types/public'
import { countsLine, fetchPublic, PUBLIC_PERIOD_MS } from './api'
import { PROBE_TIMEOUT_MS } from '../config'
import { answers, fetchSite, type SiteLinks } from '../site'

/**
 * The public page: the Home page's tiles marked public, for viewing only: not links, and no
 * address anywhere (the data carries none); no editing, import or export, no other pages.
 * Totals without names in the header. It reads only GET /api/public, once a minute while the
 * tab is visible.
 */
const doc = ref<PublicDocument | null>(null)
const failed = ref(false)
let timer: ReturnType<typeof setInterval> | undefined
let controller: AbortController | null = null

async function load(): Promise<void> {
  controller?.abort()
  controller = new AbortController()
  try {
    doc.value = await fetchPublic(controller.signal)
    loadedAt.value = new Date()
    failed.value = false
  } catch (exc) {
    if ((exc as Error).name !== 'AbortError') failed.value = true
  }
}

/*
 * The "Повна версія" button exists only while this browser reaches the home network: the
 * probe address (stack settings) answers only there, within PROBE_TIMEOUT_MS. Checked on
 * load, when the tab is shown again and when the browser comes online; never a redirect.
 */
const fullUrl = ref<string | null>(null)
let site: SiteLinks | null = null
async function probe(): Promise<void> {
  site ??= await fetchSite()
  if (!site.fullUrl || !site.probeUrl) return
  fullUrl.value = (await answers(site.probeUrl, PROBE_TIMEOUT_MS)) ? site.fullUrl : null
}
function onOnline(): void {
  void probe()
}

function onVisibility(): void {
  if (document.visibilityState !== 'visible') return
  void load()
  void probe()
}

onMounted(() => {
  void load()
  void probe()
  window.addEventListener('online', onOnline)
  timer = setInterval(() => {
    if (document.visibilityState === 'visible') void load()
  }, PUBLIC_PERIOD_MS)
  document.addEventListener('visibilitychange', onVisibility)
})
onUnmounted(() => {
  clearInterval(timer)
  controller?.abort()
  document.removeEventListener('visibilitychange', onVisibility)
  window.removeEventListener('online', onOnline)
})

/* The information panels, read-only; their clock moves with each load. */
const loadedAt = ref(new Date())
const panels = computed(() => {
  const p = doc.value?.panels
  const now = loadedAt.value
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
const tiles = computed(() => doc.value?.tiles ?? [])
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

function check(tile: PublicTile): TileCheck | undefined {
  if (!tile.status) return undefined
  return { url: '', up: tile.status.up, code: 0, ms: tile.status.ms, error: '', since: tile.status.since ?? '' }
}

const cards = computed(() =>
  (placed.value ? tiles.value : flowOrder(tiles.value)).map((tile) => {
    // The tile's address is not known here: the view is computed for an empty one.
    const view = tileView({ url: '', check: tile.check }, check(tile), null, LIVE, now.value)
    const state = !tile.check ? '' : !tile.status ? ': стан невідомий' : tile.status.up ? ': доступна' : ': недоступна'
    return { tile, icon: resolveIcon({ name: tile.name, url: '', icon: tile.icon }), view: { ...view, title: '' }, label: `${tile.name}${state}` }
  }),
)
</script>

<template>
  <main class="public-app">
    <header class="public-header">
      <span class="homelab-title">homelab</span>
      <span v-if="summary" class="homelab-counts">{{ summary }}</span>
      <a v-if="fullUrl" :href="fullUrl" class="full-view" rel="noreferrer">Повна версія</a>
    </header>

    <InfoPanels v-bind="panels" />

    <div ref="gridWrap" class="tiles-wrap">
      <p v-if="failed && !doc" class="notice">Дані тимчасово недоступні.</p>
      <p v-else-if="doc && cards.length === 0" class="notice">Плиток немає.</p>
      <ul v-if="cards.length" class="tiles-grid" :style="gridStyle" aria-label="Служби">
        <li v-for="card in cards" :key="card.tile.id" :style="cellStyle(card.tile)">
          <div class="tile" role="group" :aria-label="card.label">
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
.homelab-counts {
  color: var(--color-text-muted);
  font-size: 12px;
}

.full-view {
  margin-left: auto;
  padding: 2px 8px;
  border: 1px solid var(--color-border-guest);
  border-radius: var(--radius-sm);
  color: var(--color-text-dim);
  text-decoration: none;
  white-space: nowrap;
}

.full-view:hover,
.full-view:focus-visible {
  color: var(--color-text-title);
  border-color: var(--color-text-dim);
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

@media (max-width: 560px) {
  .public-app {
    padding: 14px 16px 20px;
  }
}
</style>
