import { SITE_URL } from './config'

/**
 * Where the other view lives, from the stack's settings (nginx serves them as /site.json; see
 * README, Switching views). Nothing here comes from the page's own URL: a link or a redirect
 * can only lead to an address the stack configured. An unset or invalid address is null and
 * turns off what needs it.
 */
export interface SiteLinks {
  /** The public page (the full page's "Public view" button and its automatic exit). */
  publicUrl: string | null
  /** The full page (the public page's "Повна версія" button). */
  fullUrl: string | null
  /** An address that answers only inside the home network (the public page probes it). */
  probeUrl: string | null
}

export const NO_SITE: SiteLinks = { publicUrl: null, fullUrl: null, probeUrl: null }

/** An https address without credentials, normalised; anything else is null. */
export function httpsUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null
  return url.href
}

export function parseSite(body: unknown): SiteLinks {
  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  return { publicUrl: httpsUrl(raw.publicUrl), fullUrl: httpsUrl(raw.fullUrl), probeUrl: httpsUrl(raw.probeUrl) }
}

export async function fetchSite(fetcher: typeof fetch = fetch): Promise<SiteLinks> {
  try {
    const response = await fetcher(SITE_URL, { cache: 'no-store' })
    if (!response.ok) return NO_SITE
    return parseSite(await response.json())
  } catch {
    return NO_SITE
  }
}

/**
 * Whether `url` answers within `timeoutMs` (any HTTP answer the page may read counts; a network
 * error, a CORS refusal or the timeout does not). Never cached.
 */
export async function answers(url: string, timeoutMs: number, fetcher: typeof fetch = fetch): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetcher(url, {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    })
    return response.ok
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

/** The public entrance's data address, to tell whether the public entrance answers. */
export function publicDataUrl(publicUrl: string): string {
  return new URL('api/public', publicUrl.endsWith('/') ? publicUrl : `${publicUrl}/`).href
}
