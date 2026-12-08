import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reloadForStaleChunk, RETRY_MS, STALE_RELOAD_KEY } from './staleChunk'

describe('reload after a chunk of an earlier build is gone', () => {
  beforeEach(() => sessionStorage.clear())

  it('reloads when the site answers', async () => {
    const reload = vi.fn()
    const done = await reloadForStaleChunk({ now: () => 1000, siteAnswers: async () => true, reload })
    expect(done).toBe(true)
    expect(reload).toHaveBeenCalledOnce()
    expect(sessionStorage.getItem(STALE_RELOAD_KEY)).toBe('1000')
  })

  it('does not reload when the site does not answer', async () => {
    const reload = vi.fn()
    const done = await reloadForStaleChunk({ siteAnswers: async () => false, reload })
    expect(done).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads at most once within the retry window', async () => {
    const reload = vi.fn()
    const siteAnswers = async () => true
    await reloadForStaleChunk({ now: () => 1000, siteAnswers, reload })
    await reloadForStaleChunk({ now: () => 1000 + RETRY_MS - 1, siteAnswers, reload })
    expect(reload).toHaveBeenCalledOnce()
    await reloadForStaleChunk({ now: () => 1000 + RETRY_MS, siteAnswers, reload })
    expect(reload).toHaveBeenCalledTimes(2)
  })
})
