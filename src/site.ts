import { httpsUrl, obj } from './api/validate'
import { apiUrl, LEAVE_TIMEOUT_MS, SITE_URL } from './config'

/**
 * Where the other view lives, from the stack's settings (nginx serves them as /site.json; see
 * README, Switching views). Nothing here comes from the page's own URL: a link or a redirect
 * can only lead to an address the stack configured. An unset or invalid address is null and
 * turns off what needs it.
 */
export interface SiteLinks {
  /** The public page (the full page's view switch and its automatic exit). */
  publicUrl: string | null
  /** The full page (the public page's view switch). */
  fullUrl: string | null
  /** An address that answers only inside the home network (the public page probes it). */
  probeUrl: string | null
  /** The shared Proxmox Web UI: the server headers of Proxmox VE nodes link there. */
  proxmoxUrl: string | null
  /** Primary (domain) address of other servers, keyed by NetBox device name. */
  hostUrls: Readonly<Record<string, string>>
}

export const NO_SITE: SiteLinks = { publicUrl: null, fullUrl: null, probeUrl: null, proxmoxUrl: null, hostUrls: {} }

function hostUrls(value: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  for (const entry of typeof value === 'string' ? value.split(',') : []) {
    const at = entry.indexOf('=')
    const name = entry.slice(0, at).trim()
    const url = httpsUrl(entry.slice(at + 1).trim())
    if (at > 0 && name && url) out[name] = url
  }
  return out
}

export function parseSite(body: unknown): SiteLinks {
  const raw = obj(body) ?? {}
  return {
    publicUrl: httpsUrl(raw.publicUrl),
    fullUrl: httpsUrl(raw.fullUrl),
    probeUrl: httpsUrl(raw.probeUrl),
    proxmoxUrl: httpsUrl(raw.proxmoxUrl),
    hostUrls: hostUrls(raw.hostUrls),
  }
}

export async function fetchSite(fetcher: typeof fetch = fetch): Promise<SiteLinks> {
  try {
    const response = await fetcher(apiUrl(SITE_URL), { cache: 'no-store' })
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

/** `?local` in the address keeps this page open (the fallback's manual entrance). */
export const STAY_PARAM = 'local'

/**
 * The full page opened at its own address: the lab has one address, the public page, whose lab
 * view shows these same pages. So when the stack names a public page and it answers (its
 * /api/public, within `timeoutMs`), the browser goes there, keeping the page asked for (the
 * hash). When it does not answer (no internet at home, the service is down) this page opens as
 * before: the fallback that needs nothing outside the home network. `?local` skips the check.
 * Resolves true when the browser is leaving.
 */
export async function leaveForPublic(
  options: { fetcher?: typeof fetch; loc?: Pick<Location, 'search' | 'hash' | 'replace'>; timeoutMs?: number } = {},
): Promise<boolean> {
  const loc = options.loc ?? window.location
  if (new URLSearchParams(loc.search).has(STAY_PARAM)) return false
  const { publicUrl } = await fetchSite(options.fetcher)
  if (!publicUrl) return false
  if (!(await answers(publicDataUrl(publicUrl), options.timeoutMs ?? LEAVE_TIMEOUT_MS, options.fetcher))) return false
  loc.replace(`${publicUrl}${loc.hash}`)
  return true
}
