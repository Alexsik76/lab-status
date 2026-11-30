import { describe, expect, it } from 'vitest'
import type { Tile } from '../types/tiles'
import {
  exportDocument,
  firstFreeCell,
  flowOrder,
  gridExtent,
  hostOf,
  ImportError,
  moveTile,
  parseImport,
  removeTile,
  upsertTile,
} from './tiles'

const tile = (id: string, col: number, row: number, extra: Partial<Tile> = {}): Tile => ({
  id,
  name: id,
  url: `https://${id}.example.test`,
  icon: null,
  col,
  row,
  clicks: 0,
  pinned: false,
  check: true,
  public: true,
  widget: null,
  ...extra,
})

describe('grid', () => {
  const tiles = [tile('a', 0, 0), tile('b', 2, 0), tile('c', 0, 3)]

  it('measures the extent and reads tiles row by row', () => {
    expect(gridExtent(tiles)).toEqual({ cols: 3, rows: 4 })
    expect(gridExtent([])).toEqual({ cols: 0, rows: 0 })
    expect(flowOrder([tiles[2], tiles[1], tiles[0]]).map((t) => t.id)).toEqual(['a', 'b', 'c'])
  })

  it('finds the first free cell in reading order', () => {
    expect(firstFreeCell(tiles, 3)).toEqual({ col: 1, row: 0 })
    expect(firstFreeCell([tile('a', 0, 0)], 1)).toEqual({ col: 0, row: 1 })
  })

  it('moves a tile to an empty cell, and swaps with a tile already there', () => {
    expect(moveTile(tiles, 'a', 5, 1).find((t) => t.id === 'a')).toMatchObject({ col: 5, row: 1 })
    const swapped = moveTile(tiles, 'a', 2, 0)
    expect(swapped.find((t) => t.id === 'a')).toMatchObject({ col: 2, row: 0 })
    expect(swapped.find((t) => t.id === 'b')).toMatchObject({ col: 0, row: 0 })
  })

  it('adds, replaces and removes tiles', () => {
    expect(upsertTile(tiles, tile('d', 1, 1)).map((t) => t.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(upsertTile(tiles, tile('b', 2, 0, { name: 'B2' }))[1].name).toBe('B2')
    expect(removeTile(tiles, 'b').map((t) => t.id)).toEqual(['a', 'c'])
  })

  it('shows the host of an address', () => {
    expect(hostOf('https://www.example.test/path')).toBe('example.test')
    expect(hostOf('http://192.0.2.10:8080/')).toBe('192.0.2.10:8080')
  })
})

describe('import and export', () => {
  it('round-trips an export', () => {
    const tiles = [tile('b', 1, 0, { clicks: 4, pinned: true, widget: 'proxmox' }), tile('a', 0, 0)]
    const text = JSON.stringify(exportDocument(tiles, new Date('2026-11-29T12:00:00Z')))
    const result = parseImport(text)
    expect(result.skipped).toBe(0)
    expect(result.tiles.map((t) => t.id)).toEqual(['a', 'b'])
    expect(result.tiles[1]).toEqual(tiles[0])
  })

  it('accepts a bare array, fills defaults, skips entries without a name or an http address', () => {
    const result = parseImport(
      JSON.stringify([
        { name: 'Wiki', url: 'https://wiki.example.test' },
        { name: 'Bad', url: 'javascript:alert(1)' },
        { url: 'https://noname.example.test' },
        { name: 'Files', url: 'http://files.example.test', check: false, widget: 'weather' },
      ]),
      2,
    )
    expect(result.skipped).toBe(2)
    expect(result.tiles.map((t) => [t.name, t.col, t.row, t.check, t.widget])).toEqual([
      ['Wiki', 0, 0, true, null],
      ['Files', 1, 0, false, null],
    ])
    expect(new Set(result.tiles.map((t) => t.id)).size).toBe(2)
  })

  it('gives clashing ids new ones and places clashing cells in free ones', () => {
    const result = parseImport(
      JSON.stringify({
        tiles: [
          { id: 'x', name: 'One', url: 'https://one.example.test', col: 0, row: 0 },
          { id: 'x', name: 'Two', url: 'https://two.example.test', col: 0, row: 0 },
        ],
      }),
    )
    expect(result.tiles[0]).toMatchObject({ id: 'x', col: 0, row: 0 })
    expect(result.tiles[1].id).not.toBe('x')
    expect(result.tiles[1]).toMatchObject({ col: 1, row: 0 })
  })

  it('rejects text that is not a list of tiles', () => {
    expect(() => parseImport('not json')).toThrow(ImportError)
    expect(() => parseImport('{"links": []}')).toThrow(ImportError)
  })
})
