import { describe, expect, it, vi } from 'vitest'
import { answers, fetchSite, httpsUrl, parseSite, publicDataUrl } from './site'

describe('site settings', () => {
  it('accepts only https addresses without credentials', () => {
    expect(httpsUrl('https://public.example.org')).toBe('https://public.example.org/')
    expect(httpsUrl('http://public.example.org')).toBeNull()
    expect(httpsUrl('javascript:alert(1)')).toBeNull()
    expect(httpsUrl('https://user:pw@public.example.org')).toBeNull()
    expect(httpsUrl('')).toBeNull()
    expect(httpsUrl('${SITE_PUBLIC_URL}')).toBeNull()
    expect(httpsUrl(42)).toBeNull()
  })

  it('parses the document field by field', () => {
    expect(parseSite({ publicUrl: 'https://public.example.org', fullUrl: 'ftp://x', probeUrl: null })).toEqual({
      publicUrl: 'https://public.example.org/',
      fullUrl: null,
      probeUrl: null,
    })
    expect(parseSite('nonsense')).toEqual({ publicUrl: null, fullUrl: null, probeUrl: null })
  })

  it('turns everything off when the settings cannot be read', async () => {
    const failing = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    }) as unknown as typeof fetch
    expect(await fetchSite(failing)).toEqual({ publicUrl: null, fullUrl: null, probeUrl: null })
    const notFound = vi.fn(async () => new Response('', { status: 404 })) as unknown as typeof fetch
    expect(await fetchSite(notFound)).toEqual({ publicUrl: null, fullUrl: null, probeUrl: null })
  })

  it('builds the public data address', () => {
    expect(publicDataUrl('https://public.example.org/')).toBe('https://public.example.org/api/public')
    expect(publicDataUrl('https://public.example.org')).toBe('https://public.example.org/api/public')
  })

  it('times a request out', async () => {
    vi.useFakeTimers()
    const hanging = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        }),
    ) as unknown as typeof fetch
    const result = answers('https://probe.example.net/', 1_500, hanging)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(await result).toBe(false)
    vi.useRealTimers()
  })

  it('counts only a successful answer', async () => {
    const ok = vi.fn(async () => new Response(null, { status: 204 })) as unknown as typeof fetch
    expect(await answers('https://probe.example.net/', 1_500, ok)).toBe(true)
    const bad = vi.fn(async () => new Response('', { status: 502 })) as unknown as typeof fetch
    expect(await answers('https://probe.example.net/', 1_500, bad)).toBe(false)
  })
})
