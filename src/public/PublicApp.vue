<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import InfoPanels from '../components/InfoPanels.vue'
import TileCard from '../components/TileCard.vue'
import { powerView, proxmoxView, truenasView, wanView } from '../presentation/panels'
import { resolveIcon } from '../presentation/tileIcons'
import type { TileView } from '../presentation/tileLive'
import type { PublicDocument, PublicService } from '../types/public'
import { countsLine, fetchPublic, hostLabel, PUBLIC_PERIOD_MS } from './api'

/**
 * The public page: the services marked public in NetBox with their state, and totals without
 * names. It reads only GET /api/public, once a minute while the tab is visible.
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

const health = computed(() => {
  const s = doc.value?.counts.services
  if (!s || s.total === 0) return null
  return `служби працюють: ${s.up} з ${s.total}`
})

const updated = computed(() => {
  const at = doc.value?.updatedAt
  if (!at) return null
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })
})

const STATE_TEXT = { up: 'доступна', down: 'недоступна', unknown: 'стан невідомий' } as const

function view(service: PublicService): TileView {
  return {
    dot: service.state,
    down: service.state === 'down',
    text: hostLabel(service.url),
    spark: null,
    title: `${service.name}: ${STATE_TEXT[service.state]}`,
  }
}

const tiles = computed(() =>
  (doc.value?.services ?? []).map((service) => ({
    service,
    icon: resolveIcon({ name: service.name, url: service.url, icon: null }),
    view: view(service),
  })),
)
</script>

<template>
  <main class="public-app">
    <header class="public-header">
      <div class="header-left">
        <span class="homelab-title">homelab</span>
        <span v-if="summary" class="homelab-counts">{{ summary }}</span>
      </div>
      <div class="header-right">
        <span v-if="health" class="health">{{ health }}</span>
        <span v-if="updated" class="updated">оновлено {{ updated }}</span>
      </div>
    </header>

    <InfoPanels v-bind="panels" />

    <p v-if="failed && !doc" class="notice">Дані тимчасово недоступні.</p>
    <p v-else-if="doc && tiles.length === 0" class="notice">Публічних служб немає.</p>

    <ul v-if="tiles.length" class="public-grid" aria-label="Публічні служби">
      <li v-for="t in tiles" :key="t.service.url">
        <a class="tile" :href="t.service.url" target="_blank" rel="noopener noreferrer" :aria-label="t.view.title" :title="t.view.title">
          <TileCard :name="t.service.name" :icon="t.icon" :view="t.view" />
        </a>
      </li>
    </ul>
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
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 16px;
  min-height: var(--header-control-height);
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--color-text-dim);
}
.header-left,
.header-right {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 14px;
  min-width: 0;
}
.homelab-title {
  font-family: var(--font-sans);
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--color-text-title);
}
.homelab-counts,
.updated {
  color: var(--color-text-muted);
  font-size: 12px;
}
.health {
  color: var(--color-text-secondary);
  font-size: 12px;
}

.notice {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--color-text-muted);
}

.public-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(212px, 228px));
  grid-auto-rows: 88px;
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.public-grid li {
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
  .public-grid {
    grid-template-columns: 1fr;
  }
}
</style>
