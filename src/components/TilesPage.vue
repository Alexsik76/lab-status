<script setup lang="ts">
import { useElementSize, useEventListener, useIntervalFn } from '@vueuse/core'
import { computed, ref, shallowRef, watch } from 'vue'
import {
  cellKey,
  exportDocument,
  exportFileName,
  firstFreeCell,
  flowOrder,
  gridExtent,
  ImportError,
  moveTile,
  newTileId,
  parseImport,
  removeTile,
  upsertTile,
  GRID_COLUMNS,
  GRID_ROWS,
} from '../domain/tiles'
import { t } from '../i18n'
import { resolveIcon, tileWidget } from '../presentation/tileIcons'
import { tileView, type TileLiveContext } from '../presentation/tileLive'
import type { Tile, TileChecks } from '../types/tiles'
import NoticeBanner from './NoticeBanner.vue'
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
}>()
const emit = defineEmits<{ save: [tiles: Tile[]]; open: [id: string]; dismissError: [] }>()

/** One cell: the tile of the approved design (214 x 84) and the gap between cells. */
const CELL_W = 214
const CELL_H = 84
const GAP = 12

const gridWrap = ref<HTMLElement | null>(null)
const { width } = useElementSize(gridWrap)
/** Columns that fit the page (at least one). */
const fitColumns = computed(() => Math.max(1, Math.min(GRID_COLUMNS, Math.floor((width.value + GAP) / (CELL_W + GAP)))))
const extent = computed(() => gridExtent(props.tiles))
/** The saved layout fits the screen: tiles stand in their cells; otherwise they flow in reading order. */
const placed = computed(() => extent.value.cols <= fitColumns.value)

const editing = ref(props.startEditing === true)
watch(
  () => props.startEditing,
  (on) => {
    if (on) editing.value = true
  },
)
const canArrange = computed(() => editing.value && placed.value && props.writable)
const rows = computed(() => Math.max(1, extent.value.rows + (canArrange.value ? 1 : 0)))

/** The clock of "down for N min", moved twice a minute. */
const now = shallowRef(new Date())
useIntervalFn(() => {
  now.value = new Date()
}, 30_000)

const cards = computed(() =>
  (placed.value ? props.tiles : flowOrder(props.tiles)).map((tile) => ({
    tile,
    icon: resolveIcon(tile),
    view: tileView(tile, props.checks[tile.id], tileWidget(tile), props.live, now.value),
  })),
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

const gridStyle = computed(() =>
  placed.value
    ? {
        gridTemplateColumns: `repeat(${fitColumns.value}, ${CELL_W}px)`,
        gridTemplateRows: `repeat(${rows.value}, ${CELL_H}px)`,
      }
    : { gridTemplateColumns: `repeat(auto-fill, minmax(min(${CELL_W}px, 100%), 1fr))`, gridAutoRows: `${CELL_H}px` },
)

const cellStyle = (col: number, row: number) => (placed.value ? { gridColumn: col + 1, gridRow: row + 1 } : {})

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

interface Drag {
  id: string
  pointerId: number
  startX: number
  startY: number
  dx: number
  dy: number
  moved: boolean
  target: { col: number; row: number } | null
}
const drag = ref<Drag | null>(null)
const gridEl = ref<HTMLElement | null>(null)

function cellAt(clientX: number, clientY: number) {
  const rect = gridEl.value?.getBoundingClientRect()
  if (!rect) return null
  const col = Math.floor((clientX - rect.left + GAP / 2) / (CELL_W + GAP))
  const row = Math.floor((clientY - rect.top + GAP / 2) / (CELL_H + GAP))
  return {
    col: Math.max(0, Math.min(fitColumns.value - 1, col)),
    row: Math.max(0, Math.min(GRID_ROWS - 1, rows.value - 1, row)),
  }
}

function onPointerDown(event: PointerEvent, tile: Tile) {
  if (!canArrange.value || event.button !== 0) return
  if ((event.target as HTMLElement).closest('button')) return
  drag.value = {
    id: tile.id,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    dx: 0,
    dy: 0,
    moved: false,
    target: null,
  }
}

useEventListener('pointermove', (event: PointerEvent) => {
  const d = drag.value
  if (!d || event.pointerId !== d.pointerId) return
  d.dx = event.clientX - d.startX
  d.dy = event.clientY - d.startY
  if (!d.moved && Math.hypot(d.dx, d.dy) > 5) d.moved = true
  if (d.moved) {
    event.preventDefault()
    d.target = cellAt(event.clientX, event.clientY)
  }
})

useEventListener('pointerup', (event: PointerEvent) => {
  const d = drag.value
  if (!d || event.pointerId !== d.pointerId) return
  drag.value = null
  const tile = props.tiles.find((t) => t.id === d.id)
  if (!tile) return
  if (!d.moved) {
    edit(tile)
    return
  }
  if (d.target && (d.target.col !== tile.col || d.target.row !== tile.row)) {
    emit('save', moveTile(props.tiles, tile.id, d.target.col, d.target.row))
  }
})
useEventListener('pointercancel', () => {
  drag.value = null
})

function dragStyle(id: string) {
  const d = drag.value
  if (!d || d.id !== id || !d.moved) return {}
  return { transform: `translate(${d.dx}px, ${d.dy}px)` }
}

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
  emit('open', tile.id)
}

function onAuxOpen(event: MouseEvent, tile: Tile) {
  if (!editing.value && event.button === 1) emit('open', tile.id)
}

// ---- import / export ----

function exportTiles() {
  const blob = new Blob([JSON.stringify(exportDocument(props.tiles), null, 1)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = exportFileName()
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const importInput = ref<HTMLInputElement | null>(null)
const importPlan = ref<{ tiles: Tile[]; skipped: number; file: string } | null>(null)
const importError = ref<string | null>(null)

async function onImportFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  importError.value = null
  try {
    const result = parseImport(await file.text(), fitColumns.value)
    if (!result.tiles.length) throw new ImportError(t().tiles.importNoTiles)
    importPlan.value = { ...result, file: file.name }
  } catch (err) {
    importError.value = err instanceof ImportError ? err.message : t().tiles.importUnreadable
  }
}

function applyImport() {
  const plan = importPlan.value
  importPlan.value = null
  if (plan) emit('save', plan.tiles)
}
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
      <template v-if="writable">
        <button v-if="editing" type="button" class="tb-btn" @click="addAt()">{{ t().tiles.add }}</button>
        <button type="button" class="tb-btn" :class="{ 'is-active': editing }" @click="editing = !editing">
          {{ editing ? t().tiles.done : t().tiles.edit }}
        </button>
      </template>
      <button type="button" class="tb-btn" :disabled="!tiles.length" @click="exportTiles">{{ t().tiles.export }}</button>
      <button v-if="writable" type="button" class="tb-btn" @click="importInput?.click()">{{ t().tiles.import }}</button>
      <input ref="importInput" type="file" accept="application/json,.json" class="visually-hidden" @change="onImportFile" />
    </div>

    <NoticeBanner v-if="storageMessage && loaded">{{ storageMessage }}</NoticeBanner>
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
      <p v-if="!loaded" class="tiles-empty">{{ t().tiles.loading }}</p>
      <div v-else-if="!tiles.length && !editing" class="tiles-empty">
        {{ t().tiles.empty }}
        <template v-if="writable">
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

        <component
          :is="editing ? 'div' : 'a'"
          v-for="card in cards"
          :key="card.tile.id"
          class="tile"
          :class="{
            'tile-raised': !editing,
            'is-dragging': drag?.moved && drag.id === card.tile.id,
            'is-target': drag?.moved && drag.id !== card.tile.id && drag.target?.col === card.tile.col && drag.target?.row === card.tile.row,
          }"
          :style="[cellStyle(card.tile.col, card.tile.row), dragStyle(card.tile.id)]"
          :href="editing ? undefined : card.tile.url"
          :title="editing ? undefined : card.view.title"
          :tabindex="editing ? 0 : undefined"
          :role="editing ? 'button' : undefined"
          :aria-label="editing ? t().tiles.editTile(card.tile.name) : undefined"
          :target="editing ? undefined : '_blank'"
          rel="noopener"
          draggable="false"
          @click="onOpen($event, card.tile)"
          @auxclick="onAuxOpen($event, card.tile)"
          @pointerdown="onPointerDown($event, card.tile)"
          @keydown="onTileKey($event, card.tile)"
        >
          <TileCard :name="card.tile.name" :icon="card.icon" :view="card.view" />
          <span v-if="editing && card.tile.pinned" :title="t().tiles.pinned" class="tile-pin">⌖</span>
        </component>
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
  gap: 10px;
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--color-text-secondary);
}

.tiles-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-height: 26px;
}
.toolbar-hint {
  color: var(--color-text-dim);
}
.spacer {
  flex: 1;
}

.tb-btn {
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  padding: 4px 10px;
  color: var(--color-text-dim);
  font: inherit;
  cursor: pointer;
  transition: color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;
}
.tb-btn:hover:not(:disabled) {
  color: var(--color-text-secondary);
  background: var(--color-bg-control-hover);
  border-color: var(--color-border-guest);
}
.tb-btn.is-active {
  color: var(--color-text-title);
  background: var(--color-bg-spine);
  border-color: var(--color-border-btn-hover);
}
.tb-btn:disabled {
  opacity: 0.4;
  cursor: default;
}
.tb-btn:focus-visible,
.link-btn:focus-visible,
.tile:focus-visible,
.tile-slot:focus-visible {
  outline: 1px solid var(--color-text-accent);
  outline-offset: 2px;
}

.link-btn {
  background: none;
  border: none;
  padding: 0 0 0 8px;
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
  gap: 12px;
}

.tile {
  position: relative;
  display: block;
  min-width: 0;
  border-radius: var(--radius-lg);
  touch-action: auto;
  -webkit-user-drag: none;
  transition: transform 0.12s ease;
}
/* A tile that is a link is raised (styles/raised.css); in edit mode it lies flat and lights up under the pointer. */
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
  font-size: 11px;
  color: var(--color-text-dim);
}

.tile-slot {
  border: 1px dashed var(--color-border-slot-line);
  border-radius: var(--radius-lg);
  background: transparent;
  color: var(--color-text-empty);
  font: inherit;
  font-size: 18px;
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
  padding: 24px;
  text-align: center;
  color: var(--color-text-dim);
  background: var(--color-bg-tile);
  border: 1px dashed var(--color-border-dashed);
  border-radius: var(--radius-lg);
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

@media (prefers-reduced-motion: reduce) {
  .tile,
  .tb-btn,
  .tile-slot {
    transition: none;
  }
}
</style>
