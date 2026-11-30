import { useEventListener } from '@vueuse/core'
import { ref, toValue, type MaybeRefOrGetter } from 'vue'
import { GRID_ROWS } from '../domain/tiles'
import type { Tile } from '../types/tiles'
import { CELL_H, CELL_W, GAP } from './useTileGrid'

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

export function useTileDrag(options: {
  tiles: MaybeRefOrGetter<readonly Tile[]>
  enabled: MaybeRefOrGetter<boolean>
  columns: MaybeRefOrGetter<number>
  rows: MaybeRefOrGetter<number>
  tap(tile: Tile): void
  move(tile: Tile, col: number, row: number): void
}) {
  const drag = ref<Drag | null>(null)
  const gridEl = ref<HTMLElement | null>(null)

  function cellAt(clientX: number, clientY: number) {
    const rect = gridEl.value?.getBoundingClientRect()
    if (!rect) return null
    const col = Math.floor((clientX - rect.left + GAP / 2) / (CELL_W + GAP))
    const row = Math.floor((clientY - rect.top + GAP / 2) / (CELL_H + GAP))
    return {
      col: Math.max(0, Math.min(toValue(options.columns) - 1, col)),
      row: Math.max(0, Math.min(GRID_ROWS - 1, toValue(options.rows) - 1, row)),
    }
  }

  function onPointerDown(event: PointerEvent, tile: Tile) {
    if (!toValue(options.enabled) || event.button !== 0) return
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
    const tile = toValue(options.tiles).find((t) => t.id === d.id)
    if (!tile) return
    if (!d.moved) {
      options.tap(tile)
      return
    }
    if (d.target && (d.target.col !== tile.col || d.target.row !== tile.row)) {
      options.move(tile, d.target.col, d.target.row)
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

  return { drag, gridEl, onPointerDown, dragStyle }
}
