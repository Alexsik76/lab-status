import { effectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeEventSource } from '../__fixtures__/fakeEventSource'
import { ApiError } from '../api/errors'
import { setLang } from '../i18n'
import { createEventStream, type EventStream } from './useEventStream'
import { usePolledSource, whenValid, type PolledSourceOptions, type SourceReader } from './usePolledSource'

interface Sample {
  items: string[]
}

const isSample = (data: unknown): data is Sample => Array.isArray((data as Sample | null)?.items)

const status = (state: string, error: string | null = null) => ({
  type: 'status',
  state,
  error,
  updatedAt: '2026-11-16T12:00:00Z',
  periodS: 30,
})

let stream: EventStream

beforeEach(() => {
  FakeEventSource.instances = []
  stream = createEventStream({ url: '/api/stream', eventSource: FakeEventSource as unknown as typeof EventSource, lostGraceMs: 0 })
})

afterEach(() => {
  stream.close()
})

function mount<T>(read: SourceReader<T>, options: PolledSourceOptions<T> = {}) {
  return effectScope().run(() => usePolledSource('sample', read, { stream, ...options }))!
}

describe('usePolledSource', () => {
  it('goes from loading to ready and ignores data that fails the check', () => {
    const source = mount(whenValid(isSample))
    const es = FakeEventSource.latest()
    es.open()
    expect(source.phase.value).toBe('loading')
    expect(source.present.value).toBe(false)

    es.emit('sample', status('live'))
    expect(source.present.value).toBe(true)
    es.emit('sample', { type: 'data', data: { items: ['a'] } })
    es.emit('sample', { type: 'data', data: { other: true } })
    expect(source.phase.value).toBe('ready')
    expect(source.data.value).toEqual({ items: ['a'] })
    expect(source.errorMessage.value).toBeNull()
  })

  it('shows the backend error, or the fallback text when it has none, and keeps the data', () => {
    const source = mount(whenValid(isSample), { failure: () => 'Sample could not be read.' })
    const es = FakeEventSource.latest()
    es.open()
    es.emit('sample', { type: 'data', data: { items: ['a'] } })
    es.emit('sample', status('error', 'HTTP 502'))
    expect(source.phase.value).toBe('failed')
    expect(source.errorMessage.value).toBe('HTTP 502')
    es.emit('sample', status('error'))
    expect(source.errorMessage.value).toBe('Sample could not be read.')
    expect(source.data.value).toEqual({ items: ['a'] })
    es.emit('sample', status('live'))
    expect(source.phase.value).toBe('ready')
  })

  it('reports a payload the reader rejects until the next good one', () => {
    const source = mount((data) => {
      if (!isSample(data)) throw new ApiError('invalid', () => 'Unexpected sample.')
      return data
    })
    const es = FakeEventSource.latest()
    es.open()
    es.emit('sample', { type: 'data', data: 42 })
    expect(source.phase.value).toBe('failed')
    expect(source.errorMessage.value).toBe('Unexpected sample.')
    es.emit('sample', { type: 'data', data: { items: [] } })
    expect(source.phase.value).toBe('ready')
    expect(source.errorMessage.value).toBeNull()
  })

  it('fails on a lost stream unless asked to keep the data offline', () => {
    const plain = mount(whenValid(isSample))
    const kept = mount(whenValid(isSample), { initial: { items: ['stored'] }, keepDataOffline: true })
    const es = FakeEventSource.latest()
    es.open()
    es.emit('sample', { type: 'data', data: { items: ['a'] } })
    es.fail(false)
    expect(plain.phase.value).toBe('failed')
    expect(plain.errorMessage.value).toBe('The status backend stream is unreachable.')
    expect(kept.phase.value).toBe('ready')
    expect(kept.errorMessage.value).toBeNull()
  })

  it('follows the interface language', () => {
    const source = mount(whenValid(isSample))
    const es = FakeEventSource.latest()
    es.open()
    es.emit('sample', status('error'))
    expect(source.errorMessage.value).toBe('The data source could not be read.')
    setLang('uk')
    expect(source.errorMessage.value).toBe('Не вдалося прочитати джерело даних.')
  })
})
