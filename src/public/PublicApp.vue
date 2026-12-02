<script setup lang="ts">
import HeaderTitle from '../components/HeaderTitle.vue'
import LangSwitch from '../components/LangSwitch.vue'
import PageSwitch from '../components/PageSwitch.vue'
import ViewSwitch from '../components/ViewSwitch.vue'
import { t } from '../i18n'
import { computed, shallowRef, watch, type Component } from 'vue'
import TileCard from '../components/TileCard.vue'
import { useTileClock, useTileGrid } from '../composables/useTileGrid'
import { flowOrder } from '../domain/tiles'
import { targetDomain, tileGlobe } from '../presentation/tileTarget'
import InfoPanels from '../components/InfoPanels.vue'
import { powerView, proxmoxView, truenasView, wanView } from '../presentation/panels'
import { resolveIcon } from '../presentation/tileIcons'
import { tileView, type TileLiveContext } from '../presentation/tileLive'
import type { TileCheck } from '../types/tiles'
import type { PublicTile } from '../types/public'
import { countsLine } from './api'
import { fetchSite, type SiteLinks } from '../site'
import { useLabView } from './useLabView'
import { usePublicFeed } from './usePublicFeed'

/**
 * The one page. Its public view: the Home page's tiles marked public, for viewing only: not
 * links, and no address anywhere (the data carries none); no editing, import or export, no
 * other pages. Totals without names in the header. The data comes live from this site's own
 * service (`/live`, a WebSocket relayed from home); GET /api/public only when the feed cannot
 * open.
 *
 * Its lab view, inside the home network only: the lab's own pages (src/App.vue: Home with
 * every tile and its editor, Hosts, Topology, ARP), which read their data straight from the
 * home backend (see useLabView and `apiUrl`). Their code is a chunk of its own, fetched when
 * the view switch first becomes available, so a visitor from outside never downloads it.
 */
const { doc, failed, homeLost, atHome, clock } = usePublicFeed({
  away: () => void labView.tryFallback(),
})
const labView = useLabView(atHome)
const { fullUrl, available, lab, switchKey, labFailed, toggleView, forceCheck, checkHome, toast } = labView

/**
 * The lab's pages, once their chunk has arrived, and the stack's addresses they need, read from
 * home each time the lab view comes on and before the pages are mounted: once they hold the
 * event stream, no other request to home is started beside it. The public view stays until both
 * are there.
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

const tiles = computed<PublicTile[]>(() => doc.value?.tiles ?? [])
/** The Home page's grid: the same cell and gap, the saved layout when it fits, else reading order. */
const { gridWrap, placed, gridStyle, cellStyle } = useTileGrid(tiles)

const now = useTileClock()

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

/**
 * The status shown: none while home is not connected (the document is the last one home sent,
 * so its states are not current; the tiles stay as they are).
 */
function statusOf(tile: PublicTile) {
  return homeLost.value ? null : tile.status
}

function check(tile: PublicTile, url: string): TileCheck | undefined {
  const status = statusOf(tile)
  if (!status) return undefined
  return { url, up: status.up, code: 0, ms: status.ms, error: '', since: status.since ?? '' }
}

/*
 * A raised tile is a link. A published service (a tile with an internet address) is shown only
 * by that address: it links there, its state is that address's, and it is marked by a globe in
 * the dot's place and the domain under its name; it stays a link while home is not connected.
 * The other tiles lie flat here (in the lab view they link to their own addresses). A checked
 * tile that does not answer lies flat and dim, link or not.
 */
const cards = computed(() =>
  (placed.value ? tiles.value : flowOrder(tiles.value)).map((tile) => {
    const url = tile.publicUrl || ''
    const view = tileView({ url, check: tile.check }, check(tile, url), null, LIVE, now.value)
    const status = statusOf(tile)
    const states = t().publicPage.tileState
    const state = !tile.check ? '' : !status ? states.unknown : status.up ? states.up : states.down
    const globe = tileGlobe(tile)
    // A published service's domain under its name, unless the line already says it does not answer.
    const text = globe && !view.down && !view.text ? targetDomain(url) : view.text
    return {
      tile,
      url: url || null,
      globe,
      icon: resolveIcon({ name: tile.name, url, icon: tile.icon }),
      view: { ...view, text, title: url },
      label: `${tile.name}${state}`,
    }
  }),
)

/** Changes with every round of home's checks: the published services' globes glow once. */
const pulse = computed(() => (homeLost.value ? null : doc.value?.updatedAt ?? null))
</script>

<template>
  <component :is="LabApp" v-if="showLab && labLinks" embedded :links="labLinks" @public="toggleView" @lost="checkHome" />
  <main v-else class="page-frame public-app">
    <header class="header-bar">
      <div class="header-bar-left">
        <HeaderTitle :summary="summary || null" :holdable="!!fullUrl" @hold="forceCheck">
          <ViewSwitch v-if="available" :key="switchKey" :current="lab ? 'lab' : 'public'" :href="fullUrl ?? ''" @go="toggleView" />
        </HeaderTitle>
      </div>
      <!-- The place of the lab view's page switch, kept (hidden, without addresses), so the header does not move when the lab view comes or goes. -->
      <PageSwitch
        v-if="fullUrl"
        class="header-bar-pages lab-pages is-idle"
        current="home"
        :hrefs="{}"
        :aria-label="t().publicPage.lab.label"
        aria-hidden="true"
        inert
      />
      <div class="header-bar-right">
        <LangSwitch />
      </div>
    </header>

    <p v-if="labFailed" class="notice home-lost lab-failed" role="status">{{ t().publicPage.lab.failed }}</p>

    <InfoPanels v-bind="panels" />

    <div ref="gridWrap" class="tiles-wrap">
      <!-- The place of the lab view's toolbar, kept, so the grid does not move when the lab view comes or goes. -->
      <div class="lab-toolbar"></div>
      <p v-if="failed && !doc" class="notice">{{ t().publicPage.unavailable }}</p>
      <p v-else-if="doc && cards.length === 0" class="notice">{{ t().publicPage.noTiles }}</p>
      <ul v-if="cards.length" class="tiles-grid" :style="gridStyle" :aria-label="t().publicPage.services">
        <li v-for="card in cards" :key="card.tile.id" :style="cellStyle(card.tile.col, card.tile.row)">
          <a
            v-if="card.url"
            class="tile is-link"
            :class="card.view.down ? 'tile-down' : 'tile-raised'"
            :href="card.url"
            :title="card.view.title"
            target="_blank"
            rel="noopener noreferrer"
          >
            <TileCard :name="card.tile.name" :icon="card.icon" :view="card.view" :globe="card.globe" :pulse="pulse" />
          </a>
          <div v-else class="tile" :class="{ 'tile-down': card.view.down }" role="group" :aria-label="card.label">
            <TileCard :name="card.tile.name" :icon="card.icon" :view="card.view" />
          </div>
        </li>
      </ul>
    </div>
    <Transition name="lab-fade">
      <p v-if="toast" class="lab-toast" :class="{ 'is-warn': toast === 'unreachable' }" role="status">{{ t().publicPage.lab.toast[toast] }}</p>
    </Transition>
  </main>
</template>

<style scoped>

.public-app {
  gap: var(--space-3xl);
}

.tiles-wrap {
  min-width: 0;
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

.tiles-grid {
  display: grid;
  gap: var(--space-lg);
  margin: 0;
  padding: 0;
  list-style: none;
}
.tiles-grid li {
  min-width: 0;
}
.tile {
  position: relative;
  display: block;
  height: 100%;
  border-radius: var(--radius-lg);
}
.lab-fade-enter-active,
.lab-fade-leave-active {
  transition: opacity 0.2s ease;
}
.lab-fade-enter-from,
.lab-fade-leave-to {
  opacity: 0;
}

/* The place of the lab view's page switch; on a narrow screen it has a row of its own, given back. */
.lab-pages.is-idle {
  visibility: hidden;
}
@media (max-width: 900px) {
  .lab-pages.is-idle {
    display: none;
  }
}

/* The place of the lab view's toolbar ("Edit") above the grid. */
.lab-toolbar {
  display: flex;
  justify-content: flex-end;
  min-height: 26px;
  margin-bottom: var(--space-md);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
}
@media (max-width: 560px) {
  .public-app {
    padding: var(--space-xl) var(--space-xl) var(--space-2xl);
  }
}
</style>
