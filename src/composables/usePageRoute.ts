import { useEventListener } from '@vueuse/core'
import { computed, onMounted, ref, watch } from 'vue'
import { setLang } from '../i18n'
import { parseHandoff, parseRoute, routeHash, withoutHandoff, type Page } from '../presentation/route'
import { useFocusTarget } from './useFocusTarget'

export function usePageRoute() {
  const hash = ref(typeof window === 'undefined' ? '' : window.location.hash)
  useEventListener('hashchange', () => {
    hash.value = window.location.hash
  })
  const route = computed(() => parseRoute(hash.value))
  /** A link from the public page's lab view: its language, and "Edit" opens the tiles in edit mode. */
  const editRequested = ref(false)
  watch(
    hash,
    (value) => {
      const handoff = parseHandoff(value)
      if (!handoff.lang && !handoff.edit) return
      if (handoff.lang) setLang(handoff.lang)
      if (handoff.edit) editRequested.value = true
      // Acted on once: a reload or a copied address does not repeat it.
      const clean = withoutHandoff(value)
      window.history.replaceState(null, '', clean || window.location.pathname)
      hash.value = clean
    },
    { immediate: true },
  )
  const page = computed<Page>(() => route.value.page)
  // The request holds for the Home page it opened, not for a later return to it.
  watch(page, () => {
    editRequested.value = false
  })

  /* Each page keeps its own scroll position; restored when the page enters again. */
  if (typeof window !== 'undefined' && 'scrollRestoration' in history) history.scrollRestoration = 'manual'
  const scrollPositions: Partial<Record<Page, number>> = {}
  watch(page, (_to, from) => {
    scrollPositions[from] = window.scrollY
  })

  /*
   * `?focus=<deviceId>`: once the page has entered, its target is scrolled into view and
   * highlighted, then the parameter is dropped (replaceState) so reload and Back do not replay
   * it. The focus wins over the restored scroll position.
   */
  const appRoot = ref<HTMLElement | null>(null)
  const focus = useFocusTarget({
    root: () => appRoot.value ?? document,
    clear: (id) => {
      if (route.value.focus !== id) return
      const next = routeHash(page.value)
      history.replaceState(history.state, '', next)
      hash.value = next
    },
  })
  function restoreScroll() {
    if (!route.value.focus) window.scrollTo(0, scrollPositions[page.value] ?? 0)
  }
  function onPageEntered() {
    if (route.value.focus) focus.show(route.value.focus)
  }
  /* A new focus on the page already shown (no transition), and a focus in the opening URL. */
  watch(
    () => route.value,
    (to, from) => {
      if (to.focus && from && to.page === from.page && to.focus !== from.focus) focus.show(to.focus)
    },
  )
  onMounted(() => {
    if (route.value.focus) focus.show(route.value.focus)
  })

  return { page, editRequested, appRoot, restoreScroll, onPageEntered }
}
