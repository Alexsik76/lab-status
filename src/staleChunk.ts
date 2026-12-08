/**
 * A page left open across a deployment still runs the old build. Its chunks loaded on demand
 * (the Topology page, the lab's part of the public page) are named by content hash, and the new
 * deployment no longer has the old names: the import fails (on Cloudflare the missing file comes
 * back as text/plain and Firefox refuses it as a module). Vite reports such a failure with the
 * `vite:preloadError` event; the page is then loaded again, so that it runs the current build.
 *
 * The reload happens only when the site itself answers (a failure because the network is gone
 * must not end on the browser's error page), and at most once in RETRY_MS, so that a chunk that
 * is really missing cannot reload the page in a loop.
 */
export const STALE_RELOAD_KEY = 'lab-status.stale-reload'
export const RETRY_MS = 30_000

export interface StaleChunkDeps {
  storage?: Storage
  now?: () => number
  siteAnswers?: () => Promise<boolean>
  reload?: () => void
}

async function siteAnswers(): Promise<boolean> {
  try {
    const answer = await fetch('/', { method: 'HEAD', cache: 'no-store' })
    return answer.ok
  } catch {
    return false
  }
}

/** Decides and reloads; returns whether the page is being reloaded. */
export async function reloadForStaleChunk(deps: StaleChunkDeps = {}): Promise<boolean> {
  const storage = deps.storage ?? globalThis.sessionStorage
  const now = (deps.now ?? Date.now)()
  try {
    const last = Number(storage?.getItem(STALE_RELOAD_KEY))
    if (Number.isFinite(last) && last > 0 && now - last < RETRY_MS) return false
  } catch {
    /* storage blocked: the answer of the site still guards the reload */
  }
  if (!(await (deps.siteAnswers ?? siteAnswers)())) return false
  try {
    storage?.setItem(STALE_RELOAD_KEY, String(now))
  } catch {
    /* storage blocked */
  }
  ;(deps.reload ?? (() => globalThis.location.reload()))()
  return true
}

export function reloadOnStaleChunks(target: Window = window): void {
  target.addEventListener('vite:preloadError', () => {
    void reloadForStaleChunk()
  })
}
