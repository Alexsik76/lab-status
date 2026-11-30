import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import { REACH_RETRY_MS, REACH_TIMEOUT_MS, SITE_URL } from '../config'
import { answers, publicDataUrl, type SiteLinks } from '../site'

/**
 * - `ok`: the stream is connected, or it is not but the page's own origin answers (the
 *   backend restarts, the network is fine);
 * - `checking`: the stream was just lost; the links are off until the check ends;
 * - `lost`: neither the stream nor the own origin answers: the page is outside the home
 *   network. The links stay off; if the public entrance answers, the page leaves for it.
 */
export type Reach = 'ok' | 'checking' | 'lost'

export interface ReachabilityOptions {
  /** When the stream was lost; null while it is connected (useEventStream's `disconnectedAt`). */
  disconnectedAt: Readonly<Ref<Date | null>>
  site: Readonly<Ref<SiteLinks>>
  fetcher?: typeof fetch
  /** Leaves for the public page; `location.replace`, so Back does not return to a dead page. */
  leave?: (url: string) => void
  timeoutMs?: number
  retryMs?: number
  /** Its `online` / `offline` events and the Network Information `change` re-check at once. */
  win?: Window
}

export interface Reachability {
  reach: Readonly<Ref<Reach>>
  /** Links to lab services lead nowhere: they are drawn inactive and do not open. */
  linksOff: Readonly<Ref<boolean>>
}

/**
 * The full page's automatic exit. When the event stream is lost (useEventStream notices it
 * within ~5 s, or at once on `offline`), the links go inactive at once, and two requests run in
 * parallel: the page's own origin (a static file nginx serves itself, so a restarting backend
 * does not count) and the public entrance's /api/public. Own origin down and public entrance
 * up: the page leaves for the public page. Both down: it stays, saying there is no
 * connection. While the stream stays lost the check repeats every `retryMs`. The public page
 * never sends the visitor back on its own.
 */
export function useReachability(options: ReachabilityOptions): Reachability {
  const fetcher = options.fetcher ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  const leave = options.leave ?? ((url: string) => window.location.replace(url))
  const timeoutMs = options.timeoutMs ?? REACH_TIMEOUT_MS
  const retryMs = options.retryMs ?? REACH_RETRY_MS
  const reach = ref<Reach>('ok')
  let round = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  function stopTimer() {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  async function check(): Promise<void> {
    stopTimer()
    const mine = ++round
    const publicUrl = options.site.value.publicUrl
    const [own, other] = await Promise.all([
      answers(SITE_URL, timeoutMs, fetcher),
      publicUrl ? answers(publicDataUrl(publicUrl), timeoutMs, fetcher) : Promise.resolve(false),
    ])
    if (mine !== round || !options.disconnectedAt.value) return
    if (!own && other && publicUrl) {
      leave(publicUrl)
      return
    }
    reach.value = own ? 'ok' : 'lost'
    // Still disconnected: the network may change either way while the stream retries.
    timer = setTimeout(() => void check(), retryMs)
  }

  watch(
    options.disconnectedAt,
    (since) => {
      if (since) {
        if (reach.value === 'ok') reach.value = 'checking'
        void check()
      } else {
        round++
        stopTimer()
        reach.value = 'ok'
      }
    },
    { immediate: true },
  )

  const win = options.win ?? (typeof window === 'undefined' ? undefined : window)
  const connection = (win?.navigator as (Navigator & { connection?: EventTarget }) | undefined)?.connection
  const onNetwork = () => {
    if (options.disconnectedAt.value) void check()
  }
  win?.addEventListener('online', onNetwork)
  win?.addEventListener('offline', onNetwork)
  connection?.addEventListener?.('change', onNetwork)

  onScopeDispose(() => {
    round++
    stopTimer()
    win?.removeEventListener('online', onNetwork)
    win?.removeEventListener('offline', onNetwork)
    connection?.removeEventListener?.('change', onNetwork)
  })

  return { reach, linksOff: computed(() => reach.value !== 'ok') }
}
