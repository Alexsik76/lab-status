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
 *   A browser that once opened the lab view tries that once on load, when the service says it
 *   is not at home; there are no periodic checks.
 * A failed read hides the switch (and leaves the lab view); so do `offline` and losing both.
 */
/** A switch moved by hand waits longer than the silent check on load (a phone just joined Wi-Fi). */
const LAB_MANUAL_TIMEOUT_MS = 8_000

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

  let labRound = 0
  async function enterLab(): Promise<void> {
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
      labFailed.value = true
      switchKey.value++
    }
  }

  function toggleView(): void {
    labFailed.value = false
    if (mode.value === 'lab') {
      labRound++
      leaveLab()
    } else void enterLab()
  }

  /** The fallback for a browser that once opened the lab view: one read on load, data dropped. */
  let fallbackTried = false
  async function tryFallback(): Promise<void> {
    if (fallbackTried || !fullUrl || !labSeen()) return
    fallbackTried = true
    try {
      await fetchLabTiles(fullUrl)
      reachedDirectly.value = true
    } catch {
      // Not reachable from here: no switch.
    }
  }

  watch(available, (yes) => {
    if (!yes) leaveLab()
  })

  function onOffline(): void {
    reachedDirectly.value = false
  }
  onMounted(() => window.addEventListener('offline', onOffline))
  onUnmounted(() => window.removeEventListener('offline', onOffline))

  return { fullUrl, available, lab, labTiles, switchKey, labFailed, fullBase, labPages, toggleView, tryFallback }
}
