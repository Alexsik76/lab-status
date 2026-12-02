import { describe, expect, it, vi } from 'vitest'
import { fetchLabTiles, labCards, parseLabTiles, tilesUrl } from './lab'

describe('lab view data', () => {
  it('builds the tile list address', () => {
    expect(tilesUrl('https://full.example.org')).toBe('https://full.example.org/api/tiles')
    expect(tilesUrl('https://full.example.org/')).toBe('https://full.example.org/api/tiles')
  })

  it('keeps valid tiles with http(s) addresses; drops icons at addresses and unsafe links', () => {
    const tiles = parseLabTiles({
      tiles: [
        { id: 'a', name: 'A', url: 'https://a.example.org/', icon: 'grafana', col: 0, row: 0, check: true, clicks: 3 },
        { id: 'b', name: 'B', url: 'javascript:alert(1)', icon: null, col: 1, row: 0, check: false },
        { id: 'c', name: 'C', url: 'http://c.example.org', icon: 'https://c.example.org/x.png', col: 2, row: 0 },
        { id: 'd', name: '', url: 'https://d.example.org', col: 3, row: 0 },
        { id: 'e', name: 'E', url: 'https://e.example.org', icon: 'data:image/png;base64,AAAA', col: -1, row: 0 },
        { id: 'f', name: 'F', url: 'https://f.example.org', icon: 'data:image/png;base64,AAAA', col: 0, row: 2 },
      ],
    })
    expect(tiles).toEqual([
      { id: 'a', name: 'A', url: 'https://a.example.org/', icon: 'grafana', col: 0, row: 0, check: true },
      { id: 'c', name: 'C', url: 'http://c.example.org/', icon: null, col: 2, row: 0, check: false },
      { id: 'f', name: 'F', url: 'https://f.example.org/', icon: 'data:image/png;base64,AAAA', col: 0, row: 2, check: false },
    ])
    expect(() => parseLabTiles({})).toThrow()
  })

  it('takes each tile\'s state from the answer\'s checks, for its current address only', () => {
    const tiles = parseLabTiles({
      tiles: [
        { id: 'a', name: 'A', url: 'https://a.example.org/', col: 0, row: 0, check: true },
        { id: 'b', name: 'B', url: 'https://b.example.org/', col: 1, row: 0, check: true },
        { id: 'c', name: 'C', url: 'https://c.example.org/', col: 2, row: 0, check: false },
      ],
      checks: {
        a: { url: 'https://a.example.org/', up: false, ms: null, since: '2026-01-02T09:00:00Z' },
        b: { url: 'https://old.example.org/', up: true, ms: 3, since: null },
        c: { url: 'https://c.example.org/', up: true, ms: 3, since: null },
      },
    })
    expect(tiles.map((t) => t.status)).toEqual([{ up: false, ms: null, since: '2026-01-02T09:00:00Z' }, null, null])
    // Home's own state wins over the public document's.
    const cards = labCards(tiles, [{ id: 'a', name: 'A', icon: null, col: 0, row: 0, check: true, publicUrl: null, status: { up: true, ms: 1, since: null } }])
    expect(cards[0].status?.up).toBe(false)
  })

  it('merges the public status by id; tiles that are not public have none', () => {
    const cards = labCards(
      [
        { id: 'a', name: 'A', url: 'https://a.example.org/', icon: null, col: 0, row: 0, check: true },
        { id: 'b', name: 'B', url: 'https://b.example.org/', icon: null, col: 1, row: 0, check: true },
      ],
      [{ id: 'a', name: 'A', icon: null, col: 0, row: 0, check: true, publicUrl: null, status: { up: true, ms: 9, since: null } }],
    )
    expect(cards.map((c) => [c.id, c.status?.up ?? null])).toEqual([['a', true], ['b', null]])
  })

  it('reads without cookies or referrer, and fails on an error answer or a timeout', async () => {
    const ok = vi.fn(async () => ({ ok: true, json: async () => ({ tiles: [] }) }) as unknown as Response)
    expect(await fetchLabTiles('https://full.example.org/', ok)).toEqual([])
    const init = (ok.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect(init).toMatchObject({ credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error' })
    const bad = vi.fn(async () => ({ ok: false, status: 503 }) as unknown as Response)
    await expect(fetchLabTiles('https://full.example.org/', bad)).rejects.toThrow()
    vi.useFakeTimers()
    const hanging = vi.fn(
      (_u: unknown, i?: RequestInit) =>
        new Promise<Response>((_r, reject) => i?.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
    )
    const pending = expect(fetchLabTiles('https://full.example.org/', hanging as unknown as typeof fetch, 100)).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(100)
    await pending
    vi.useRealTimers()
  })
})
