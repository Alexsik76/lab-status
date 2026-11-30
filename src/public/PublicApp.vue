<script setup lang="ts">
import HeaderTitle from '../components/HeaderTitle.vue'
import LangSwitch from '../components/LangSwitch.vue'
import PageSwitch from '../components/PageSwitch.vue'
import ViewSwitch from '../components/ViewSwitch.vue'
import { lang, t } from '../i18n'
import { handoffQuery } from '../presentation/route'
import { useIntervalFn } from '@vueuse/core'
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import TileCard from '../components/TileCard.vue'
import { useTileClock, useTileGrid } from '../composables/useTileGrid'
import { flowOrder } from '../domain/tiles'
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
/** The full page's address for a page of it (`#/hosts`, ...), with this page's language handed over. */
const fullBase = computed(() => (SITE.fullUrl ? (SITE.fullUrl.endsWith('/') ? SITE.fullUrl : `${SITE.fullUrl}/`) : ''))
/** The lab view's page switch, as on the full page: Home is this page, the others open there. */
const labPages = computed(() => ({
  hosts: `${fullBase.value}#/hosts${handoffQuery(lang.value)}`,
  topology: `${fullBase.value}#/topology${handoffQuery(lang.value)}`,
  arp: `${fullBase.value}#/arp${handoffQuery(lang.value)}`,
}))

function leaveLab(): void {
  mode.value = 'public'
  labTiles.value = null
}

/** The switch was moved, but the full page's backend did not answer: said in a notice with a direct link. */
const labFailed = ref(false)
/** A switch moved by hand waits longer than the silent check on load (a phone just joined Wi-Fi). */
const LAB_MANUAL_TIMEOUT_MS = 8_000

let labRound = 0
async function enterLab(): Promise<void> {
  if (!SITE.fullUrl) return
  const mine = ++labRound
  labFailed.value = false
  try {
    const tiles = await fetchLabTiles(SITE.fullUrl, fetch, LAB_MANUAL_TIMEOUT_MS)
    if (mine !== labRound) return
    labTiles.value = tiles
    mode.value = 'lab'
    reachedDirectly.value = true
    rememberLab()
  } catch {
    if (mine !== labRound) return
    reachedDirectly.value = false
    labFailed.value = true
    switchKey.value++
  }
}

function toggleView(): void {
  labFailed.value = false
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

const tiles = computed<(PublicTile | LabCard)[]>(() =>
  lab.value ? labCards(labTiles.value!, doc.value?.tiles ?? []) : doc.value?.tiles ?? [],
)
/** The Home page's grid: the same cell and gap, the saved layout when it fits, else reading order. */
const { gridWrap, placed, gridStyle, cellStyle } = useTileGrid(tiles)

const now = useTileClock()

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
  <main class="page-frame public-app">
    <header class="public-header">
      <HeaderTitle :summary="summary || null">
        <ViewSwitch v-if="available" :key="switchKey" :current="lab ? 'lab' : 'public'" :href="SITE.fullUrl ?? ''" @go="toggleView" />
      </HeaderTitle>
      <Transition name="lab-fade">
        <PageSwitch v-if="lab" class="lab-pages" current="home" :hrefs="labPages" :aria-label="t().publicPage.lab.label" />
      </Transition>
      <LangSwitch class="public-lang" />
    </header>

    <p v-if="labFailed" class="notice home-lost lab-failed" role="status">
      {{ t().publicPage.lab.failed }}
      <a :href="fullBase" target="_blank" rel="noopener noreferrer">{{ t().publicPage.lab.openFull }}</a>
    </p>
    <p v-if="homeLost" class="notice home-lost" role="status">
      {{ t().publicPage.homeLost(lostSince || null) }}
    </p>

    <InfoPanels v-bind="panels" />

    <div ref="gridWrap" class="tiles-wrap">
      <!-- Always in place, so the grid does not move when the lab view comes or goes. -->
      <div class="lab-toolbar">
        <a v-if="lab" class="tb-btn lab-edit" :href="`${fullBase}#/${handoffQuery(lang, true)}`" :title="t().publicPage.lab.edit">{{ t().tiles.edit }}</a>
      </div>
      <p v-if="failed && !doc" class="notice">{{ t().publicPage.unavailable }}</p>
      <p v-else-if="doc && cards.length === 0" class="notice">{{ t().publicPage.noTiles }}</p>
      <ul v-if="cards.length" class="tiles-grid" :style="gridStyle" :aria-label="t().publicPage.services">
        <li v-for="card in cards" :key="card.tile.id" :style="cellStyle(card.tile.col, card.tile.row)">
          <a v-if="card.url" class="tile is-link tile-raised" :href="card.url" :title="card.view.title" target="_blank" rel="noopener noreferrer">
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

<style scoped>
.public-app {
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

.lab-failed a {
  color: inherit;
  text-decoration: underline;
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
/* The lab view: tiles are links, raised as on the full page's Home (styles/raised.css). */
.tile.is-link:focus-visible {
  outline: 1px solid var(--color-text-accent);
  outline-offset: 2px;
}

/* The lab view: the full page's page switch (Home is this page), at the right before the language switch. */
.lab-pages {
  margin-left: auto;
}
.lab-pages + .public-lang {
  margin-left: 0;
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
@media (max-width: 1100px) {
  .lab-pages + .public-lang {
    margin-left: auto;
  }
  .lab-pages {
    order: 10;
    width: 100%;
  }
  .lab-pages :deep(.switch-item) {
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
