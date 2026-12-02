import { effectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeEventSource } from '../__fixtures__/fakeEventSource'
import type { Tile, TilesDocument } from '../types/tiles'
import { createEventStream, type EventStream } from './useEventStream'
import { messagesOf } from '../i18n'
import { useTiles } from './useTiles'
import { lang } from '../i18n'

// The texts checked here are the Ukrainian ones.
beforeEach(() => {
  lang.value = 'uk'
})

const STORAGE_MESSAGES = messagesOf('uk').tiles.storage

const tile = (id: string, col: number): Tile => ({
  id, name: id, url: `https://${id}.example.test`, icon: null, col, row: 0, clicks: 0, pinned: false, check: true, public: true, widget: null,
})
const doc = (revision: number, tiles: Tile[], writable = true): TilesDocument => ({
  version: 1, revision, updatedAt: null, tiles, storage: { writable, reason: writable ? null : 'not_network' },
})

let stream: EventStream
beforeEach(() => {
  FakeEventSource.instances = []
  stream = createEventStream({ url: '/api/stream', eventSource: FakeEventSource as unknown as typeof EventSource, lostGraceMs: 0 })
})
afterEach(() => {
  stream.close()
  vi.unstubAllGlobals()
})

const mountTiles = () => effectScope().run(() => useTiles(stream))!
const answer = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))

describe('useTiles', () => {
  it('reads the list, the checks and the storage state from the stream', () => {
    const tiles = mountTiles()
    const es = FakeEventSource.latest()
    expect(tiles.loaded.value).toBe(false)
    es.emit('tiles', { type: 'data', data: doc(3, [tile('a', 0)], false) })
    es.emit('tiles', { type: 'checks', checks: { a: { url: 'https://a.example.test', up: true, code: 200, ms: 5, error: '', since: '' } } })
    expect(tiles.tiles.value.map((t) => t.id)).toEqual(['a'])
    expect(tiles.checks.value.a.up).toBe(true)
    expect(tiles.writable.value).toBe(false)
    expect(tiles.storageMessage.value).toBe(STORAGE_MESSAGES.not_network)
  })

  it('saves optimistically from the latest revision', async () => {
    const fetchMock = vi.fn((_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      return answer(200, doc(body.revision + 1, body.tiles))
    })
    vi.stubGlobal('fetch', fetchMock)
    const tiles = mountTiles()
    FakeEventSource.latest().emit('tiles', { type: 'data', data: doc(1, [tile('a', 0)]) })
    const first = tiles.save([tile('a', 1)])
    const second = tiles.save([tile('a', 2)])
    expect(tiles.tiles.value[0].col).toBe(2)
    await first
    await second
    expect(fetchMock.mock.calls.map((c) => JSON.parse(String(c[1].body)).revision)).toEqual([1, 2])
    expect(tiles.document.value?.revision).toBe(3)
    expect(tiles.tiles.value[0].col).toBe(2)
  })

  it('shows the server list and says so after a conflict', async () => {
    vi.stubGlobal('fetch', vi.fn(() => answer(409, { detail: 'conflict', current: doc(5, [tile('z', 4)]) })))
    const tiles = mountTiles()
    FakeEventSource.latest().emit('tiles', { type: 'data', data: doc(1, [tile('a', 0)]) })
    await tiles.save([])
    expect(tiles.tiles.value.map((t) => t.id)).toEqual(['z'])
    expect(tiles.saveError.value).toContain('іншого пристрою')
  })

  it('brings back the server list when storage refuses the write', async () => {
    vi.stubGlobal('fetch', vi.fn(() => answer(503, { detail: 'write_failed' })))
    const tiles = mountTiles()
    FakeEventSource.latest().emit('tiles', { type: 'data', data: doc(1, [tile('a', 0)]) })
    await tiles.save([])
    expect(tiles.tiles.value.map((t) => t.id)).toEqual(['a'])
    expect(tiles.saveError.value).toBe(STORAGE_MESSAGES.write_failed)
  })
})
