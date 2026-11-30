import { effectScope, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SiteLinks } from '../site'
import { useReachability } from './useReachability'

const SITE: SiteLinks = {
  publicUrl: 'https://public.example.org/',
  fullUrl: 'https://status.example.net/',
  probeUrl: 'https://probe.example.net/',
  proxmoxUrl: null,
  hostUrls: {},
}

/** Which addresses answer; the rest fail like an unreachable network. */
let up: Set<string>
const calls: string[] = []
const fetcher = vi.fn(async (input: RequestInfo | URL) => {
  const url = String(input)
  calls.push(url)
  if (!up.has(url)) throw new TypeError('Failed to fetch')
  return new Response('{}', { status: 200 })
}) as unknown as typeof fetch

const OWN = '/site.json'
const PUBLIC = 'https://public.example.org/api/public'

function setup(site: SiteLinks = SITE) {
  const disconnectedAt = ref<Date | null>(null)
  const leave = vi.fn()
  const win = new EventTarget() as unknown as Window
  const scope = effectScope()
  const r = scope.run(() =>
    useReachability({ disconnectedAt, site: ref(site), fetcher, leave, win, timeoutMs: 1_000, retryMs: 10_000 }),
  )!
  scopes.push(scope)
  return { ...r, disconnectedAt, leave, win }
}

const scopes: ReturnType<typeof effectScope>[] = []
const settle = async () => {
  for (let i = 0; i < 5; i++) await nextTick()
}

beforeEach(() => {
  vi.useFakeTimers()
  up = new Set()
  calls.length = 0
})
afterEach(() => {
  scopes.splice(0).forEach((s) => s.stop())
  vi.useRealTimers()
})

describe('useReachability', () => {
  it('turns the links off at once when the stream is lost', async () => {
    const r = setup()
    expect(r.linksOff.value).toBe(false)
    r.disconnectedAt.value = new Date()
    await nextTick()
    expect(r.reach.value).toBe('checking')
    expect(r.linksOff.value).toBe(true)
  })

  it('leaves for the public page when only the public entrance answers', async () => {
    up = new Set([PUBLIC])
    const r = setup()
    r.disconnectedAt.value = new Date()
    await settle()
    expect(calls.sort()).toEqual([OWN, PUBLIC].sort())
    expect(r.leave).toHaveBeenCalledWith('https://public.example.org/')
  })

  it('stays when its own origin still answers (the backend restarts), links back on', async () => {
    up = new Set([OWN, PUBLIC])
    const r = setup()
    r.disconnectedAt.value = new Date()
    await settle()
    expect(r.leave).not.toHaveBeenCalled()
    expect(r.reach.value).toBe('ok')
    expect(r.linksOff.value).toBe(false)
  })

  it('stays without connection when nothing answers, and checks again', async () => {
    const r = setup()
    r.disconnectedAt.value = new Date()
    await settle()
    expect(r.reach.value).toBe('lost')
    expect(r.leave).not.toHaveBeenCalled()
    up = new Set([PUBLIC])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(r.leave).toHaveBeenCalledTimes(1)
  })

  it('re-checks at once when the network comes back', async () => {
    const r = setup()
    r.disconnectedAt.value = new Date()
    await settle()
    up = new Set([PUBLIC])
    r.win.dispatchEvent(new Event('online'))
    await settle()
    expect(r.leave).toHaveBeenCalledTimes(1)
  })

  it('never leaves without a configured public address', async () => {
    const r = setup({ ...SITE, publicUrl: null })
    r.disconnectedAt.value = new Date()
    await settle()
    expect(calls).toEqual([OWN])
    expect(r.reach.value).toBe('lost')
    expect(r.leave).not.toHaveBeenCalled()
  })

  it('turns the links back on when the stream returns, and stops checking', async () => {
    const r = setup()
    r.disconnectedAt.value = new Date()
    await settle()
    r.disconnectedAt.value = null
    await nextTick()
    expect(r.linksOff.value).toBe(false)
    calls.length = 0
    await vi.advanceTimersByTimeAsync(60_000)
    expect(calls).toEqual([])
  })

  it('ignores a check that ends after the stream returned', async () => {
    up = new Set([PUBLIC])
    const r = setup()
    r.disconnectedAt.value = new Date()
    await nextTick()
    r.disconnectedAt.value = null
    await settle()
    expect(r.leave).not.toHaveBeenCalled()
  })
})
