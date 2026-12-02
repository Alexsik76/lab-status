<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useTileDrag } from '../composables/useTileDrag'
import { useTileClock, useTileGrid } from '../composables/useTileGrid'
import { useTileTransfer } from '../composables/useTileTransfer'
import { cellKey, firstFreeCell, flowOrder, GRID_ROWS, moveTile, newTileId, removeTile, upsertTile } from '../domain/tiles'
import { t } from '../i18n'
import { resolveIcon, tileWidget } from '../presentation/tileIcons'
import { tileView, type TileLiveContext } from '../presentation/tileLive'
import type { Tile, TileChecks } from '../types/tiles'
import NoticeBanner from './NoticeBanner.vue'
import { targetCheck, targetDomain, tileGlobe, tileTarget } from '../presentation/tileTarget'
import TileCard from './TileCard.vue'
import TileEditor from './TileEditor.vue'

const props = defineProps<{
  tiles: readonly Tile[]
  checks: TileChecks
  live: TileLiveContext
  loaded: boolean
  writable: boolean
  storageMessage: string | null
  saveError: string | null
  /** Open in edit mode (the public page's "Edit" link). */
  startEditing?: boolean
  /**
   * The public view of the one page: nothing can be changed or exported (the toolbar keeps its
   * place, empty), and a tile without an address lies flat and is not a link.
   */
  readonly?: boolean
  /** Changes with every round of checks: the published services' globes glow once. */
  pulse?: string | null
  /** Said instead of the lab's own texts while there is no list, or an empty one. */
  loadingText?: string
  emptyText?: string
}>()
const emit = defineEmits<{ save: [tiles: Tile[]]; open: [id: string]; dismissError: [] }>()

const editing = ref(props.startEditing === true && !props.readonly)
watch(
  () => props.startEditing,
  (on) => {
    if (on && !props.readonly) editing.value = true
  },
)
// Back in the public view, an edit in progress is closed: nothing can be saved from there.
watch(
  () => props.readonly,
  (on) => {
    if (!on) return
    editing.value = false
    editorTile.value = null
  },
)
const canArrange = computed(() => editing.value && placed.value && props.writable)
const { gridWrap, fitColumns, placed, rows, gridStyle, cellStyle } = useTileGrid(
  () => props.tiles,
  () => (canArrange.value ? 1 : 0),
)

const now = useTileClock()

/** A published service is shown only by its internet address (src/presentation/tileTarget.ts). */
const cards = computed(() =>
  (placed.value ? props.tiles : flowOrder(props.tiles)).map((tile) => {
    const href = tileTarget(tile)
    const globe = tileGlobe(tile)
    const view = tileView({ ...tile, url: href }, targetCheck(tile, props.checks[tile.id]), tileWidget(tile), props.live, now.value)
    const text = globe && !view.down && !view.text ? targetDomain(href) : view.text
    // A tile without an address (the public view of an internal service) is not a link: its state is said in words.
    const states = t().publicPage.tileState
    const state = view.dot === null ? '' : view.dot === 'up' ? states.up : view.dot === 'down' ? states.down : states.unknown
    return {
      tile,
      href: href || null,
      globe,
      icon: resolveIcon({ ...tile, url: tile.url || href }),
      view: { ...view, text, title: href ? view.title : '' },
      label: `${tile.name}${state}`,
    }
  }),
)

const emptyCells = computed(() => {
  if (!canArrange.value) return []
  const taken = new Set(props.tiles.map((t) => cellKey(t.col, t.row)))
  const cells: { col: number; row: number }[] = []
  for (let row = 0; row < rows.value; row++) {
    for (let col = 0; col < fitColumns.value; col++) {
      if (!taken.has(cellKey(col, row))) cells.push({ col, row })
    }
  }
  return cells
})

// ---- editing ----

const editorTile = ref<Tile | null>(null)
const editorIsNew = ref(false)

function addAt(cell?: { col: number; row: number }) {
  const at = cell ?? firstFreeCell(props.tiles, fitColumns.value)
  editorIsNew.value = true
  editorTile.value = {
    id: newTileId(props.tiles.map((t) => t.id)),
    name: '',
    url: 'https://',
    icon: null,
    ...at,
    clicks: 0,
    pinned: false,
    check: true,
    public: true,
    widget: null,
  }
}

function edit(tile: Tile) {
  editorIsNew.value = false
  editorTile.value = { ...tile }
}

function onEditorSave(tile: Tile) {
  editorTile.value = null
  emit('save', upsertTile(props.tiles, tile))
}

function onEditorRemove(id: string) {
  editorTile.value = null
  emit('save', removeTile(props.tiles, id))
}

// ---- dragging (edit mode, saved layout on screen) ----

const { drag, gridEl, onPointerDown, dragStyle } = useTileDrag({
  tiles: () => props.tiles,
  enabled: canArrange,
  columns: fitColumns,
  rows,
  tap: edit,
  move: (tile, col, row) => emit('save', moveTile(props.tiles, tile.id, col, row)),
})

/** Arrow keys move the focused tile by one cell (edit mode); Enter opens it for editing. */
function onTileKey(event: KeyboardEvent, tile: Tile) {
  if (!editing.value) return
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    edit(tile)
    return
  }
  if (!canArrange.value) return
  const delta: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  }
  const step = delta[event.key]
  if (!step) return
  event.preventDefault()
  const col = Math.max(0, Math.min(fitColumns.value - 1, tile.col + step[0]))
  const row = Math.max(0, Math.min(GRID_ROWS - 1, tile.row + step[1]))
  if (col !== tile.col || row !== tile.row) emit('save', moveTile(props.tiles, tile.id, col, row))
}

// ---- opening ----

function onOpen(event: MouseEvent, tile: Tile) {
  if (editing.value) {
    event.preventDefault()
    return
  }
  if (!props.readonly) emit('open', tile.id)
}

function onAuxOpen(event: MouseEvent, tile: Tile) {
  if (!editing.value && !props.readonly && event.button === 1) emit('open', tile.id)
}

// ---- import / export ----

const { exportTiles, importInput, importPlan, importError, onImportFile, applyImport } = useTileTransfer({
  tiles: () => props.tiles,
  columns: fitColumns,
  save: (tiles) => emit('save', tiles),
})
</script>

<template>
  <section class="tiles-page" :class="{ 'is-editing': editing }">
    <slot name="panels"></slot>
    <div class="tiles-toolbar">
      <span v-if="editing" class="toolbar-hint">
        <template v-if="canArrange">{{ t().tiles.hintArrange }}</template>
        <template v-else-if="!placed">{{ t().tiles.hintTooNarrow }}</template>
      </span>
      <span class="spacer"></span>
      <template v-if="!readonly">
        <template v-if="writable">
          <button v-if="editing" type="button" class="tb-btn" @click="addAt()">{{ t().tiles.add }}</button>
          <button type="button" class="tb-btn" :class="{ 'is-active': editing }" @click="editing = !editing">
            {{ editing ? t().tiles.done : t().tiles.edit }}
          </button>
        </template>
        <button type="button" class="tb-btn" :disabled="!tiles.length" @click="exportTiles">{{ t().tiles.export }}</button>
        <button v-if="writable" type="button" class="tb-btn" @click="importInput?.click()">{{ t().tiles.import }}</button>
        <input ref="importInput" type="file" accept="application/json,.json" class="sr-only" @change="onImportFile" />
      </template>
    </div>

    <NoticeBanner v-if="storageMessage && loaded && !readonly">{{ storageMessage }}</NoticeBanner>
    <NoticeBanner v-if="saveError" kind="error">
      {{ saveError }}
      <button type="button" class="link-btn" @click="emit('dismissError')">{{ t().common.close }}</button>
    </NoticeBanner>
    <NoticeBanner v-if="importError" kind="error">
      {{ importError }}
      <button type="button" class="link-btn" @click="importError = null">{{ t().common.close }}</button>
    </NoticeBanner>
    <NoticeBanner v-if="importPlan">
      {{ t().tiles.importSummary(importPlan.file, importPlan.tiles.length) }}<template v-if="importPlan.skipped">{{ t().tiles.importSkipped(importPlan.skipped) }}</template>.
      {{ t().tiles.importReplace(tiles.length) }}
      <button type="button" class="link-btn" @click="applyImport">{{ t().tiles.replace }}</button>
      <button type="button" class="link-btn" @click="importPlan = null">{{ t().common.cancel }}</button>
    </NoticeBanner>

    <div ref="gridWrap" class="tiles-wrap">
      <p v-if="!loaded" class="tiles-empty">{{ loadingText ?? t().tiles.loading }}</p>
      <div v-else-if="!tiles.length && !editing" class="tiles-empty">
        {{ emptyText ?? t().tiles.empty }}
        <template v-if="writable && !readonly">
          <button type="button" class="link-btn" @click="editing = true; addAt()">{{ t().tiles.addFirst }}</button>
          {{ t().tiles.orImport }}
        </template>
      </div>
      <div v-else ref="gridEl" class="tiles-grid" :class="{ 'is-placed': placed }" :style="gridStyle">
        <button
          v-for="cell in emptyCells"
          :key="`empty-${cell.col}-${cell.row}`"
          type="button"
          class="tile-slot"
          :class="{ 'is-target': drag?.moved && drag.target?.col === cell.col && drag.target?.row === cell.row }"
          :style="cellStyle(cell.col, cell.row)"
          :aria-label="t().tiles.addAt(cell.col + 1, cell.row + 1)"
          @click="addAt(cell)"
        >+</button>

        <!-- Always the same element, link or not, so a tile and its icon stay in place when the view or the edit mode changes. -->
        <a
          v-for="card in cards"
          :key="card.tile.id"
          class="tile"
          :class="{
            'tile-raised': !editing && !!card.href && !card.view.down,
            'tile-down': !editing && card.view.down,
            'is-dragging': drag?.moved && drag.id === card.tile.id,
            'is-target': drag?.moved && drag.id !== card.tile.id && drag.target?.col === card.tile.col && drag.target?.row === card.tile.row,
          }"
          :style="[cellStyle(card.tile.col, card.tile.row), dragStyle(card.tile.id)]"
          :href="editing ? undefined : card.href ?? undefined"
          :title="editing ? undefined : card.view.title || undefined"
          :tabindex="editing ? 0 : undefined"
          :role="editing ? 'button' : card.href ? undefined : 'group'"
          :aria-label="editing ? t().tiles.editTile(card.tile.name) : card.href ? undefined : card.label"
          :target="editing || !card.href ? undefined : '_blank'"
          :rel="readonly ? 'noopener noreferrer' : 'noopener'"
          draggable="false"
          @click="onOpen($event, card.tile)"
          @auxclick="onAuxOpen($event, card.tile)"
          @pointerdown="onPointerDown($event, card.tile)"
          @keydown="onTileKey($event, card.tile)"
        >
          <TileCard :name="card.tile.name" :icon="card.icon" :view="card.view" :globe="card.globe" :pulse="pulse" />
          <span v-if="editing && card.tile.pinned" :title="t().tiles.pinned" class="tile-pin">⌖</span>
        </a>
      </div>
    </div>

    <TileEditor
      v-if="editorTile"
      :key="editorTile.id"
      :tile="editorTile"
      :is-new="editorIsNew"
      @save="onEditorSave"
      @remove="onEditorRemove"
      @close="editorTile = null"
    />
  </section>
</template>

<style scoped>
.tiles-page {
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.tiles-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-xs);
  min-height: 26px;
}
.toolbar-hint {
  color: var(--color-text-dim);
}
.spacer {
  flex: 1;
}

.link-btn {
  background: none;
  border: none;
  padding: 0 0 0 var(--space-sm);
  color: inherit;
  font: inherit;
  text-decoration: underline;
  cursor: pointer;
}

.tiles-wrap {
  min-width: 0;
}

.tiles-grid {
  display: grid;
  gap: var(--space-lg);
}

.tile {
  position: relative;
  display: block;
  min-width: 0;
  border-radius: var(--radius-tile);
  touch-action: auto;
  -webkit-user-drag: none;
  transition: transform 0.12s ease;
}
/* A tile that is a link is raised (styles/raised.css); in edit mode it lies flush and lights up under the pointer. */
.is-editing .tile:hover :deep(.tile-body) {
  border-color: var(--color-border-btn-hover);
  background: var(--color-bg-control-hover);
}
.is-editing .tile:hover :deep(.tile-body.is-down) {
  background: oklch(0.24 0.05 27);
}
.is-editing .tile {
  cursor: grab;
  touch-action: none;
  user-select: none;
}
.is-editing .tile :deep(.tile-body) {
  border-style: dashed;
  border-color: var(--color-border-dashed);
}
.tile.is-dragging {
  z-index: 10;
  cursor: grabbing;
  transition: none;
  box-shadow: 0 12px 32px var(--color-drag-shadow);
  opacity: 0.92;
}
.tile.is-target :deep(.tile-body) {
  border-color: var(--color-text-accent);
  border-style: solid;
}

.tile-pin {
  position: absolute;
  left: 6px;
  top: 3px;
  font-size: var(--text-xs);
  color: var(--color-text-dim);
}

.tile-slot {
  border: 1px dashed var(--color-border-slot-line);
  border-radius: var(--radius-tile);
  background: transparent;
  color: var(--color-text-empty);
  font: inherit;
  font-size: var(--text-3xl);
  cursor: pointer;
  opacity: 0.6;
  transition: opacity 0.15s ease, border-color 0.15s ease, background-color 0.15s ease;
}
.tile-slot:hover,
.tile-slot.is-target {
  opacity: 1;
  border-color: var(--color-border-btn-hover);
  background: var(--color-bg-slot);
}
.tile-slot.is-target {
  border-color: var(--color-text-accent);
}

.tiles-empty {
  margin: 0;
  padding: var(--space-3xl);
  text-align: center;
  color: var(--color-text-dim);
  background: var(--color-bg-tile);
  border: 1px dashed var(--color-border-dashed);
  border-radius: var(--radius-lg);
}
</style>
