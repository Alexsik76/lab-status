import { computed, onMounted, onUnmounted, ref, watch, type Ref } from 'vue'
import { labSeen, reachHome, rememberLab } from './lab'

/*
 * The view switch "public · lab". The lab view stays on this page: once the home backend
 * answers a read of the tile list (src/public/lab.ts), the page shows the lab's own pages
 * (Home with every tile, Hosts, Topology, ARP; src/App.vue, loaded on demand), which read their
 * data straight from the home backend. Back to "public", they are taken away. Nothing is
 * reloaded either way, and the address stays this page's.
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
 *   says so and nothing is stored. A switch set to "public" by hand stays there. The browser may first ask for access to the local network (Chrome's Local Network Access);
 *   the read waits for that answer.
 * A failed read hides the switch (and leaves the lab view); so do `offline` and losing both.
 *
 * Whenever the switch becomes available, the lab view comes on by itself (one read of the
 * tile list; the fallback check on load keeps the list it read). Turned off by hand, it stays
 * public while home stays reachable; once home is lost and reached again, it comes on again.
 * A read that fails on its own says nothing: the switch stays on "public", and moving it by
 * hand tries again and gives the notice.
 *
 * While the lab view is on, nothing is read from here: the lab's pages hold the event stream,
 * which notices a lost connection within seconds (the browser's `offline` event does not come
 * everywhere when a VPN goes down), and then ask for one read (`checkHome`). A request of its
 * own every few seconds is not used: in Firefox each such request from this (public) origin to
 * the home network's address broke the stream's connection (NS_ERROR_NET_PARTIAL_TRANSFER).
 */
/** A switch moved by hand waits longer than the silent check on load (a phone just joined Wi-Fi). */
const LAB_MANUAL_TIMEOUT_MS = 8_000
/** The check asked for by hand may wait on the browser's permission prompt: a long timeout. */
const LAB_FORCED_TIMEOUT_MS = 60_000
/** How long the read may take that follows a lost event stream. */
const LAB_CHECK_TIMEOUT_MS = 3_000
/** How long a message of the check by hand stays at the bottom of the page. */
export const LAB_TOAST_MS = 4_000

/** The bottom message of the long press: running, home not reachable. */
export type LabToast = 'checking' | 'unreachable'

export function useLabView(atHome: Readonly<Ref<boolean>>) {
  const fullUrl = (typeof __PUBLIC_SITE__ === 'undefined' ? { fullUrl: null } : __PUBLIC_SITE__).fullUrl
  const reachedDirectly = ref(false)
  const mode = ref<'public' | 'lab'>('public')
  /** Home answered the read that turned the lab view on. */
  const reached = ref(false)
  /** Re-created after a failed switch, so its thumb returns to "public". */
  const switchKey = ref(0)
  const available = computed(() => !!fullUrl && (atHome.value || reachedDirectly.value))
  const lab = computed(() => mode.value === 'lab' && reached.value)

  function leaveLab(): void {
    mode.value = 'public'
    reached.value = false
  }

  /** The switch was moved, but the home backend did not answer: said in a notice. */
  const labFailed = ref(false)

  /** The lab view was turned off by hand while home is reachable: no automatic return to it. */
  let keptPublic = false

  let labRound = 0
  async function enterLab(quiet = false): Promise<void> {
    if (!fullUrl) return
    const mine = ++labRound
    labFailed.value = false
    try {
      await reachHome(fullUrl, fetch, LAB_MANUAL_TIMEOUT_MS)
      if (mine !== labRound) return
      reached.value = true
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
      await reachHome(fullUrl)
      if (mine !== labRound) return
      if (!keptPublic) {
        reached.value = true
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
   * on success the mark is set and the lab view comes on (unless the switch was set to "public"
   * by hand: it stays there), on failure a short message says home is not reachable and nothing
   * changes.
   */
  let forcing = false
  async function forceCheck(): Promise<void> {
    if (!fullUrl || forcing) return
    labFailed.value = false
    forcing = true
    const mine = ++labRound
    showToast('checking')
    try {
      await reachHome(fullUrl, fetch, LAB_FORCED_TIMEOUT_MS)
      if (mine !== labRound) return
      rememberLab()
      fallbackTried = true
      reachedDirectly.value = true
      // A switch set to "public" by hand keeps its place: the press only checks the connection.
      if (!keptPublic) {
        reached.value = true
        mode.value = 'lab'
      }
      showToast(null)
    } catch {
      if (mine !== labRound) return
      reachedDirectly.value = false
      showToast('unreachable')
    } finally {
      forcing = false
    }
  }

  /**
   * The lab's pages say their event stream is lost (and again every few seconds while it stays
   * lost): one read tells a restarting backend (the view stays, the stream returns by itself)
   * from a lost home network (the view is left, so no dead links stay on the page).
   */
  let checking = false
  async function checkHome(): Promise<void> {
    if (!fullUrl || checking || !lab.value) return
    checking = true
    const round = labRound
    try {
      await reachHome(fullUrl, fetch, LAB_CHECK_TIMEOUT_MS)
    } catch {
      if (round === labRound && lab.value) {
        reachedDirectly.value = false
        leaveLab()
      }
    } finally {
      checking = false
    }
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
  })
  onUnmounted(() => {
    window.removeEventListener('offline', onOffline)
    if (toastTimer !== null) clearTimeout(toastTimer)
  })

  return { fullUrl, available, lab, switchKey, labFailed, toggleView, tryFallback, forceCheck, checkHome, toast }
}
