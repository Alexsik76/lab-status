import { useIntervalFn } from '@vueuse/core'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { PublicDocument } from '../types/public'
import { fetchPublic } from './api'
import { createLiveFeed, liveUrl, LIVE_STALE_MS } from './live'

export function usePublicFeed(hooks: { away(): void }) {
  const doc = ref<PublicDocument | null>(null)
  const failed = ref(false)

  /* Home's state as the service reports it, and the time of home's last message. */
  const homeOnline = ref<boolean | null>(null)
  const lastHeardAt = ref<number | null>(null)
  const atHome = ref(false)
  const clock = ref(Date.now())
  useIntervalFn(() => {
    clock.value = Date.now()
  }, 5_000)

  /** Home is not connected: the service says so, or home has been silent too long. */
  const homeLost = computed(() => {
    if (homeOnline.value === false) return true
    return homeOnline.value === true && lastHeardAt.value !== null && clock.value - lastHeardAt.value > LIVE_STALE_MS
  })

  let feed: { close(): void } | null = null
  let fallback: AbortController | null = null

  async function loadOnce(): Promise<void> {
    fallback?.abort()
    fallback = new AbortController()
    try {
      doc.value = await fetchPublic(fallback.signal)
      failed.value = false
    } catch (exc) {
      if ((exc as Error).name !== 'AbortError' && !doc.value) failed.value = true
    }
  }

  function onOffline(): void {
    atHome.value = false
  }

  onMounted(() => {
    let opened = false
    feed = createLiveFeed({
      url: liveUrl(),
      handlers: {
        doc(next) {
          doc.value = next
          failed.value = false
        },
        home(online) {
          homeOnline.value = online
          if (online) lastHeardAt.value = Date.now()
        },
        here(home) {
          atHome.value = home
          if (!home) hooks.away()
        },
        alive() {
          lastHeardAt.value = Date.now()
        },
        connected(open) {
          if (open) opened = true
          else {
            homeOnline.value = null
            atHome.value = false
          }
        },
      },
    })
    // The feed did not open soon: show what the service last had, once.
    setTimeout(() => {
      if (!opened && !doc.value) void loadOnce()
    }, 3_000)
    window.addEventListener('offline', onOffline)
  })
  onUnmounted(() => {
    feed?.close()
    fallback?.abort()
    window.removeEventListener('offline', onOffline)
  })

  return { doc, failed, homeLost, atHome, clock }
}
