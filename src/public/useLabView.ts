import { computed, onMounted, onUnmounted, ref, shallowRef, watch, type Ref } from 'vue'
import { lang } from '../i18n'
import { handoffQuery } from '../presentation/route'
import { fetchLabTiles, labSeen, rememberLab, type LabTile } from './lab'

/*
 * The view switch "public · lab". The lab view stays on this page: it reads the tile list with
 * addresses from the full page's backend (src/public/lab.ts) and shows every tile as a link,
 * with links to the full page's other pages in the header. Back to "public", the addresses are
 * dropped. Nothing is reloaded either way.
 *
 * The switch is shown while
 * - the service says this browser is at home (its public address is home's own; see
 *   cloudflare/src/network.ts): no request to home is needed for that, so away from home
 *   nothing fails and nothing is logged; or
 * - the tile list was read directly in this page (a VPN that routes only the home subnets).
 *   A browser that once opened the lab view tries that once on load, only when the service
 *   says it is not at home; there are no periodic checks.
 * - a long press on the "homelab" title asked for the check by hand (useful the first time,
 *   when this browser has not opened the lab view yet): it reads the list once and, when
 *   home answers, sets the mark and turns the lab view on; when it does not, a short message
 *   says so and nothing is stored. The browser may first ask for access to the local network (Chrome's Local Network Access);
 *   the read waits for that answer.
 * A failed read hides the switch (and leaves the lab view); so do `offline` and losing both.
 *
 * Whenever the switch becomes available, the lab view comes on by itself (one read of the
 * tile list; the fallback check on load keeps the list it read). Turned off by hand, it stays
 * public while home stays reachable; once home is lost and reached again, it comes on again.
 * A read that fails on its own says nothing: the switch stays on "public", and moving it by
 * hand tries again and gives the notice.
 *
 * While the lab view is on (and the page is visible), the tile list is read again every few
 * seconds: the browser's `offline` event does not come everywhere when a VPN goes down. A
 * read that fails leaves the lab view in place, so no dead links stay on the page.
 */
/** A switch moved by hand waits longer than the silent check on load (a phone just joined Wi-Fi). */
const LAB_MANUAL_TIMEOUT_MS = 8_000
/** The check asked for by hand may wait on the browser's permission prompt: a long timeout. */
const LAB_FORCED_TIMEOUT_MS = 60_000
/** While the lab view is on: the pause between two reads of the tile list, and how long one may take. */
export const LAB_WATCH_MS = 5_000
const LAB_WATCH_TIMEOUT_MS = 3_000
/** How long a message of the check by hand stays at the bottom of the page. */
export const LAB_TOAST_MS = 4_000

/** The bottom message of the long press: running, home not reachable. */
export type LabToast = 'checking' | 'unreachable'

export function useLabView(atHome: Readonly<Ref<boolean>>) {
  const fullUrl = (typeof __PUBLIC_SITE__ === 'undefined' ? { fullUrl: null } : __PUBLIC_SITE__).fullUrl
  const reachedDirectly = ref(false)
  const mode = ref<'public' | 'lab'>('public')
  const labTiles = shallowRef<LabTile[] | null>(null)
  /** Re-created after a failed switch, so its thumb returns to "public". */
  const switchKey = ref(0)
  const available = computed(() => !!fullUrl && (atHome.value || reachedDirectly.value))
  const lab = computed(() => mode.value === 'lab' && labTiles.value !== null)
  /** The full page's address for a page of it (`#/hosts`, ...), with this page's language handed over. */
  const fullBase = computed(() => (fullUrl ? (fullUrl.endsWith('/') ? fullUrl : `${fullUrl}/`) : ''))
  /** The lab view's page switch, as on the full page: Home is this page, the others open there. */
  const labPages = computed(() => ({
    hosts: `${fullBase.value}#/hosts${handoffQuery(lang.value)}`,
    topology: `${fullBase.value}#/topology${handoffQuery(lang.value)}`,
    arp: `${fullBase.value}#/arp${handoffQuery(lang.value)}`,
  }))

  function leaveLab(): void {
    mode.value = 'public'
    labTiles.value = null
  }

  /** The switch was moved, but the full page's backend did not answer: said in a notice with a direct link. */
  const labFailed = ref(false)

  /** The lab view was turned off by hand while home is reachable: no automatic return to it. */
  let keptPublic = false

  let labRound = 0
  async function enterLab(quiet = false): Promise<void> {
    if (!fullUrl) return
    const mine = ++labRound
    labFailed.value = false
    try {
      const tiles = await fetchLabTiles(fullUrl, fetch, LAB_MANUAL_TIMEOUT_MS)
      if (mine !== labRound) return
      labTiles.value = tiles
      mode.value = 'lab'
      reachedDirectly.value = true
      rememberLab()
    } catch {
      if (mine !== labRound) return
      reachedDirectly.value = false
      if (quiet) return
      labFailed.value = true
      switchKey.value++
    }
  }

  function toggleView(): void {
    labFailed.value = false
    if (mode.value === 'lab') {
      labRound++
      keptPublic = true
      leaveLab()
    } else {
      keptPublic = false
      void enterLab()
    }
  }

  /** The fallback for a browser that once opened the lab view: one read on load, which turns the lab view on. */
  let fallbackTried = false
  async function tryFallback(): Promise<void> {
    if (fallbackTried || !fullUrl || !labSeen()) return
    fallbackTried = true
    const mine = ++labRound
    try {
      const tiles = await fetchLabTiles(fullUrl)
      if (mine !== labRound) return
      if (!keptPublic) {
        labTiles.value = tiles
        mode.value = 'lab'
      }
      reachedDirectly.value = true
    } catch {
      // Not reachable from here: no switch.
    }
  }

  /** The bottom message of the long press, and its timer. */
  const toast = ref<LabToast | null>(null)
  let toastTimer: ReturnType<typeof setTimeout> | null = null
  function showToast(kind: LabToast | null, ms = LAB_TOAST_MS): void {
    if (toastTimer !== null) clearTimeout(toastTimer)
    toastTimer = null
    toast.value = kind
    if (kind && kind !== 'checking') toastTimer = setTimeout(() => showToast(null), ms)
  }

  /**
   * The long press on the title, always "check the connection now": reads the tile list once;
   * on success the mark is set and the lab view comes on, on failure a short message says home
   * is not reachable and nothing changes.
   */
  let forcing = false
  async function forceCheck(): Promise<void> {
    if (!fullUrl || forcing) return
    labFailed.value = false
    forcing = true
    const mine = ++labRound
    showToast('checking')
    try {
      const tiles = await fetchLabTiles(fullUrl, fetch, LAB_FORCED_TIMEOUT_MS)
      if (mine !== labRound) return
      rememberLab()
      keptPublic = false
      fallbackTried = true
      reachedDirectly.value = true
      labTiles.value = tiles
      mode.value = 'lab'
      showToast(null)
    } catch {
      if (mine !== labRound) return
      reachedDirectly.value = false
      showToast('unreachable')
    } finally {
      forcing = false
    }
  }

  /** The watch of the lab view: one read after each pause while the view is on and the page is visible. */
  let watchTimer: ReturnType<typeof setTimeout> | null = null
  let watching = false
  function stopWatch(): void {
    if (watchTimer !== null) clearTimeout(watchTimer)
    watchTimer = null
  }
  function scheduleWatch(ms = LAB_WATCH_MS): void {
    stopWatch()
    if (lab.value && !document.hidden) watchTimer = setTimeout(() => void watchOnce(), ms)
  }
  async function watchOnce(): Promise<void> {
    watchTimer = null
    if (!fullUrl || watching || !lab.value) return
    watching = true
    const round = labRound
    try {
      const tiles = await fetchLabTiles(fullUrl, fetch, LAB_WATCH_TIMEOUT_MS)
      if (round === labRound && lab.value) labTiles.value = tiles
    } catch {
      if (round === labRound && lab.value) {
        reachedDirectly.value = false
        leaveLab()
      }
    } finally {
      watching = false
      scheduleWatch()
    }
  }
  watch(lab, () => scheduleWatch())
  /** Back to a visible page: check at once instead of showing links that may be dead. */
  function onVisibility(): void {
    if (document.hidden) stopWatch()
    else scheduleWatch(0)
  }

  watch(available, (yes) => {
    if (!yes) {
      keptPublic = false
      leaveLab()
    } else if (!keptPublic && mode.value !== 'lab') void enterLab(true)
  })

  function onOffline(): void {
    reachedDirectly.value = false
  }
  onMounted(() => {
    window.addEventListener('offline', onOffline)
    document.addEventListener('visibilitychange', onVisibility)
  })
  onUnmounted(() => {
    window.removeEventListener('offline', onOffline)
    document.removeEventListener('visibilitychange', onVisibility)
    stopWatch()
    if (toastTimer !== null) clearTimeout(toastTimer)
  })

  return { fullUrl, available, lab, labTiles, switchKey, labFailed, fullBase, labPages, toggleView, tryFallback, forceCheck, toast }
}
