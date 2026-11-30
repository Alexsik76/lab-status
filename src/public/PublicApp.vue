<script setup lang="ts">
import { useElementSize, useIntervalFn } from '@vueuse/core'
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import TileCard from '../components/TileCard.vue'
import { flowOrder, gridExtent } from '../domain/tiles'
import { resolveIcon } from '../presentation/tileIcons'
import { tileView, type TileLiveContext } from '../presentation/tileLive'
import type { TileCheck } from '../types/tiles'
import type { PublicDocument, PublicTile } from '../types/public'
import { countsLine, fetchPublic, PUBLIC_PERIOD_MS } from './api'

/**
 * The public page: the Home page's tiles, read-only (no editing, import or export, no other
 * pages), and totals without names. It reads only GET /api/public, once a minute while the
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
    failed.value = false
  } catch (exc) {
    if ((exc as Error).name !== 'AbortError') failed.value = true
  }
}

function onVisibility(): void {
  if (document.visibilityState === 'visible') void load()
}

onMounted(() => {
  void load()
  timer = setInterval(() => {
    if (document.visibilityState === 'visible') void load()
  }, PUBLIC_PERIOD_MS)
  document.addEventListener('visibilitychange', onVisibility)
})
onUnmounted(() => {
  clearInterval(timer)
  controller?.abort()
  document.removeEventListener('visibilitychange', onVisibility)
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
  return { url: tile.url, up: tile.status.up, code: 0, ms: tile.status.ms, error: '', since: tile.status.since ?? '' }
}

const cards = computed(() =>
  (placed.value ? tiles.value : flowOrder(tiles.value)).map((tile) => {
    const view = tileView(tile, check(tile), null, LIVE, now.value)
    const state = !tile.check ? '' : !tile.status ? ': стан невідомий' : tile.status.up ? ': доступна' : ': недоступна'
    return { tile, icon: resolveIcon(tile), view: { ...view, title: tile.url }, label: `${tile.name}${state}` }
  }),
)
</script>

<template>
  <main class="public-app">
    <header class="public-header">
      <span class="homelab-title">homelab</span>
      <span v-if="summary" class="homelab-counts">{{ summary }}</span>
    </header>

    <div ref="gridWrap" class="tiles-wrap">
      <p v-if="failed && !doc" class="notice">Дані тимчасово недоступні.</p>
      <p v-else-if="doc && cards.length === 0" class="notice">Плиток немає.</p>
      <ul v-if="cards.length" class="tiles-grid" :style="gridStyle" aria-label="Служби">
        <li v-for="card in cards" :key="card.tile.id" :style="cellStyle(card.tile)">
          <a class="tile" :href="card.tile.url" target="_blank" rel="noopener noreferrer" :aria-label="card.label" :title="card.view.title">
            <TileCard :name="card.tile.name" :icon="card.icon" :view="card.view" />
          </a>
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
.tile:hover :deep(.tile-body) {
  border-color: var(--color-border-btn-hover);
  background: var(--color-bg-control-hover);
}
.tile:hover :deep(.tile-body.is-down) {
  background: oklch(0.24 0.05 27);
}
.tile:focus-visible {
  outline: 2px solid var(--color-text-secondary);
  outline-offset: 2px;
}

@media (max-width: 560px) {
  .public-app {
    padding: 14px 16px 20px;
  }
}
</style>
