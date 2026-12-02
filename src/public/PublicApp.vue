<script setup lang="ts">
import HeaderTitle from '../components/HeaderTitle.vue'
import LangSwitch from '../components/LangSwitch.vue'
import PageSwitch from '../components/PageSwitch.vue'
import ViewSwitch from '../components/ViewSwitch.vue'
import { lang, t } from '../i18n'
import { handoffQuery } from '../presentation/route'
import { computed } from 'vue'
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
import { labCards, type LabCard } from './lab'
import { useLabView } from './useLabView'
import { usePublicFeed } from './usePublicFeed'

/**
 * The public page: the Home page's tiles marked public, for viewing only: not links, and no
 * address anywhere (the data carries none); no editing, import or export, no other pages.
 * Totals without names in the header. The data comes live from this site's own service
 * (`/live`, a WebSocket relayed from home); GET /api/public only when the feed cannot open.
 */
const { doc, failed, homeLost, atHome, clock } = usePublicFeed({
  away: () => void labView.tryFallback(),
})
const labView = useLabView(atHome)
const { fullUrl, available, lab, labTiles, switchKey, labFailed, fullBase, labPages, toggleView, forceCheck, toast } = labView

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

/**
 * The status shown: none while home is not connected and the view is public (the document is
 * the last one home sent, so its states are not current; the tiles stay as they are).
 */
function statusOf(tile: PublicTile | LabCard) {
  return !lab.value && homeLost.value ? null : tile.status
}

function check(tile: PublicTile | LabCard, url: string): TileCheck | undefined {
  const status = statusOf(tile)
  if (!status) return undefined
  return { url, up: status.up, code: 0, ms: status.ms, error: '', since: status.since ?? '' }
}

/*
 * A raised tile is a link. A published service (a tile with an internet address) is shown only
 * by that address, in both views: it links there, its state is that address's, and it is marked
 * by a globe in the dot's place and the domain under its name; it stays a link while home is not
 * connected. In the lab view the other tiles link to their own addresses; in the public view
 * they lie flat. A checked tile that does not answer lies flat and dim, link or not.
 */
const cards = computed(() =>
  (placed.value ? tiles.value : flowOrder(tiles.value)).map((tile) => {
    const own = (tile as Partial<LabCard>).url ?? ''
    const url = tile.publicUrl || (lab.value ? own : '')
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
      icon: resolveIcon({ name: tile.name, url: own || url, icon: tile.icon }),
      view: { ...view, text, title: url },
      label: `${tile.name}${state}`,
    }
  }),
)

/** Changes with every round of home's checks: the published services' globes glow once. */
const pulse = computed(() => (homeLost.value ? null : doc.value?.updatedAt ?? null))
</script>

<template>
  <main class="page-frame public-app">
    <header class="header-bar">
      <div class="header-bar-left">
        <HeaderTitle :summary="summary || null" :holdable="!!fullUrl" @hold="forceCheck">
          <ViewSwitch v-if="available" :key="switchKey" :current="lab ? 'lab' : 'public'" :href="fullUrl ?? ''" @go="toggleView" />
        </HeaderTitle>
      </div>
      <!-- Always in place (without addresses while public), so the header does not move when the lab view comes or goes. -->
      <PageSwitch
        v-if="fullUrl"
        class="header-bar-pages lab-pages"
        :class="{ 'is-idle': !lab }"
        current="home"
        :hrefs="lab ? labPages : {}"
        :aria-label="t().publicPage.lab.label"
        :aria-hidden="lab ? undefined : 'true'"
        :inert="!lab"
      />
      <div class="header-bar-right">
        <LangSwitch />
      </div>
    </header>

    <p v-if="labFailed" class="notice home-lost lab-failed" role="status">
      {{ t().publicPage.lab.failed }}
      <a :href="fullBase" target="_blank" rel="noopener noreferrer">{{ t().publicPage.lab.openFull }}</a>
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

.lab-failed a {
  color: inherit;
  text-decoration: underline;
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

/* The lab view's page switch keeps its place while the view is off; on a narrow screen it has a row of its own, given back. */
.lab-pages {
  transition: opacity 0.2s ease, visibility 0.2s;
}
.lab-pages.is-idle {
  visibility: hidden;
  opacity: 0;
}
@media (max-width: 900px) {
  .lab-pages.is-idle {
    display: none;
  }
}

/* The lab view: "Edit" above the grid, as on the full page's Home. */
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
