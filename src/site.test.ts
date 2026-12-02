import { describe, expect, it, vi } from 'vitest'
import { httpsUrl } from './api/validate'
import { apiUrl } from './config'
import { answers, fetchSite, leaveForPublic, NO_SITE, parseSite, publicDataUrl } from './site'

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

  it('addresses the backend at its own origin, or at the home address in the public build', () => {
    expect(apiUrl('/api/stream')).toBe('/api/stream')
    const g = globalThis as Record<string, unknown>
    try {
      g.__PUBLIC_SITE__ = { fullUrl: 'https://lab.example.net/' }
      expect(apiUrl('/api/stream')).toBe('https://lab.example.net/api/stream')
      g.__PUBLIC_SITE__ = { fullUrl: null }
      expect(apiUrl('/api/stream')).toBe('/api/stream')
    } finally {
      delete g.__PUBLIC_SITE__
    }
  })
})

describe('the full page opened at its own address', () => {
  const PUBLIC = 'https://public.example.org'
  const fetcher = (site: unknown, publicUp: boolean) =>
    vi.fn(async (url: RequestInfo | URL) => {
      if (url === '/site.json') return new Response(JSON.stringify(site), { status: 200 })
      if (publicUp && String(url) === `${PUBLIC}/api/public`) return new Response('{}', { status: 200 })
      throw new TypeError('Failed to fetch')
    }) as unknown as typeof fetch
  const loc = (search = '', hash = '') => ({ search, hash, replace: vi.fn() })

  it('goes to the public page when it answers, keeping the page asked for', async () => {
    const l = loc('', '#/topology?focus=sw-1')
    expect(await leaveForPublic({ fetcher: fetcher({ publicUrl: PUBLIC }, true), loc: l })).toBe(true)
    expect(l.replace).toHaveBeenCalledWith('https://public.example.org/#/topology?focus=sw-1')
  })

  it('opens itself when the public page does not answer, or none is configured', async () => {
    const l = loc()
    expect(await leaveForPublic({ fetcher: fetcher({ publicUrl: PUBLIC }, false), loc: l })).toBe(false)
    expect(await leaveForPublic({ fetcher: fetcher({}, true), loc: l })).toBe(false)
    expect(l.replace).not.toHaveBeenCalled()
  })

  it('stays with ?local, without asking anything', async () => {
    const l = loc('?local')
    const f = fetcher({ publicUrl: PUBLIC }, true)
    expect(await leaveForPublic({ fetcher: f, loc: l })).toBe(false)
    expect(f).not.toHaveBeenCalled()
    expect(l.replace).not.toHaveBeenCalled()
  })
})
