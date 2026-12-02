import { describe, expect, it, vi } from 'vitest'
import { reachHome, tilesUrl } from './lab'

describe('lab view data', () => {
  it('builds the tile list address', () => {
    expect(tilesUrl('https://full.example.org')).toBe('https://full.example.org/api/tiles')
    expect(tilesUrl('https://full.example.org/')).toBe('https://full.example.org/api/tiles')
  })

  it('reads without cookies or referrer, and fails on an error answer or a timeout', async () => {
    const ok = vi.fn(async () => ({ ok: true, json: async () => ({ tiles: [] }) }) as unknown as Response)
    await expect(reachHome('https://full.example.org/', ok)).resolves.toBeUndefined()
    const init = (ok.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect(init).toMatchObject({ credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error' })
    const bad = vi.fn(async () => ({ ok: false, status: 503 }) as unknown as Response)
    await expect(reachHome('https://full.example.org/', bad)).rejects.toThrow()
    const other = vi.fn(async () => ({ ok: true, json: async () => ({ error: 'x' }) }) as unknown as Response)
    await expect(reachHome('https://full.example.org/', other)).rejects.toThrow()
    vi.useFakeTimers()
    const hanging = vi.fn(
      (_u: unknown, i?: RequestInit) =>
        new Promise<Response>((_r, reject) => i?.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
    )
    const pending = expect(reachHome('https://full.example.org/', hanging as unknown as typeof fetch, 100)).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(100)
    await pending
    vi.useRealTimers()
  })
})
