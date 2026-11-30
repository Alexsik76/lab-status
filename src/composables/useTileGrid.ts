import { useElementSize, useIntervalFn } from '@vueuse/core'
import { computed, ref, shallowRef, toValue, type MaybeRefOrGetter } from 'vue'
import { gridExtent, GRID_COLUMNS } from '../domain/tiles'

/** One cell: the tile of the approved design (214 x 84) and the gap between cells. */
export const CELL_W = 214
export const CELL_H = 84
export const GAP = 12

/**
 * The Home page's grid, shared by the full and the public page: the saved layout when it fits
 * the width of `gridWrap`, otherwise the tiles flow in reading order.
 */
export function useTileGrid(
  tiles: MaybeRefOrGetter<readonly { col: number; row: number }[]>,
  extraRows: MaybeRefOrGetter<number> = 0,
) {
  const gridWrap = ref<HTMLElement | null>(null)
  const { width } = useElementSize(gridWrap)
  /** Columns that fit the page (at least one). */
  const fitColumns = computed(() => Math.max(1, Math.min(GRID_COLUMNS, Math.floor((width.value + GAP) / (CELL_W + GAP)))))
  const extent = computed(() => gridExtent(toValue(tiles)))
  /** The saved layout fits the screen: tiles stand in their cells; otherwise they flow in reading order. */
  const placed = computed(() => extent.value.cols <= fitColumns.value)
  const rows = computed(() => Math.max(1, extent.value.rows + toValue(extraRows)))

  const gridStyle = computed(() =>
    placed.value
      ? {
          gridTemplateColumns: `repeat(${fitColumns.value}, ${CELL_W}px)`,
          gridTemplateRows: `repeat(${rows.value}, ${CELL_H}px)`,
        }
      : { gridTemplateColumns: `repeat(auto-fill, minmax(min(${CELL_W}px, 100%), 1fr))`, gridAutoRows: `${CELL_H}px` },
  )
  const cellStyle = (col: number, row: number) => (placed.value ? { gridColumn: col + 1, gridRow: row + 1 } : {})

  return { gridWrap, fitColumns, extent, placed, rows, gridStyle, cellStyle }
}

/** The clock of "down for N min" on the tiles, moved twice a minute. */
export function useTileClock() {
  const now = shallowRef(new Date())
  useIntervalFn(() => {
    now.value = new Date()
  }, 30_000)
  return now
}
