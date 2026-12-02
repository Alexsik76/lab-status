import { obj } from '../api/validate'
import { readStored, STORAGE_KEYS, writeStored } from '../storage'

/**
 * The "lab" view of the public page is on only while the home backend answers this browser:
 * the page asks it for the tile list (`GET <SITE_FULL_URL>/api/tiles`, allowed to this origin
 * by the home nginx), which works only inside the home network. The answer is not kept: the
 * lab's pages read their own data (src/App.vue).
 */

/** This browser once opened the lab view (the fallback check on load may run). */
export const LAB_SEEN_KEY = STORAGE_KEYS.labSeen
/** How long the page waits for the answer. */
export const LAB_TIMEOUT_MS = 4_000

export function tilesUrl(fullUrl: string): string {
  return new URL('api/tiles', fullUrl.endsWith('/') ? fullUrl : `${fullUrl}/`).href
}

/** Asks the home backend for the tile list; throws on any failure, an answer that is not one, or after the timeout. */
export async function reachHome(fullUrl: string, fetcher: typeof fetch = fetch, timeoutMs = LAB_TIMEOUT_MS): Promise<void> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetcher(tilesUrl(fullUrl), {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    if (!Array.isArray(obj(await response.json())?.tiles)) throw new Error('no tile list')
  } finally {
    clearTimeout(timer)
  }
}

export function labSeen(): boolean {
  return readStored(LAB_SEEN_KEY) === '1'
}

export function rememberLab(): void {
  writeStored(LAB_SEEN_KEY, '1')
}
