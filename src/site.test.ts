import { describe, expect, it, vi } from 'vitest'
import { httpsUrl } from './api/validate'
import { answers, fetchSite, NO_SITE, parseSite, publicDataUrl } from './site'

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
      ...NO_SITE,
      publicUrl: 'https://public.example.org/',
    })
    expect(parseSite('nonsense')).toEqual(NO_SITE)
  })

  it('reads the server header links', () => {
    const site = parseSite({
      proxmoxUrl: 'https://pve.example.org',
      hostUrls: 'storage=https://storage.example.org, printer=http://printer.example.org,=https://x.example.org,broken',
    })
    expect(site.proxmoxUrl).toBe('https://pve.example.org/')
    expect(site.hostUrls).toEqual({ storage: 'https://storage.example.org/' })
    expect(parseSite({ proxmoxUrl: '', hostUrls: '' })).toEqual(NO_SITE)
  })

  it('turns everything off when the settings cannot be read', async () => {
    const failing = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    }) as unknown as typeof fetch
    expect(await fetchSite(failing)).toEqual(NO_SITE)
    const notFound = vi.fn(async () => new Response('', { status: 404 })) as unknown as typeof fetch
    expect(await fetchSite(notFound)).toEqual(NO_SITE)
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
