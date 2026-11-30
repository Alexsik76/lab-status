import { useIntervalFn } from '@vueuse/core'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { PublicDocument } from '../types/public'
import { fetchPublic } from './api'
import { createLiveFeed, liveUrl, LIVE_STALE_MS } from './live'

export function usePublicFeed(hooks: { away(): void; slow(): void }) {
  const doc = ref<PublicDocument | null>(null)
  const failed = ref(false)

  /* Home's state as the service reports it, and the time of home's last message. */
  const homeOnline = ref<boolean | null>(null)
  const offlineSince = ref<Date | null>(null)
  const lastFromHome = ref<Date | null>(null)
  const lastHeardAt = ref<number | null>(null)
  const atHome = ref(false)
  const clock = ref(Date.now())
  useIntervalFn(() => {
    clock.value = Date.now()
  }, 5_000)

  /** "Дім не на зв'язку з HH:MM": the service says so, or home has been silent too long. */
  const homeLost = computed(() => {
    if (homeOnline.value === false) return true
    return homeOnline.value === true && lastHeardAt.value !== null && clock.value - lastHeardAt.value > LIVE_STALE_MS
  })
  const lostSince = computed(() => {
    const since = homeOnline.value === false ? offlineSince.value : null
    const at = since ?? lastFromHome.value
    if (!at) return ''
    const pad = (n: number) => String(n).padStart(2, '0')
    const sameDay = at.toDateString() === new Date(clock.value).toDateString()
    const hm = `${pad(at.getHours())}:${pad(at.getMinutes())}`
    return sameDay ? hm : `${pad(at.getDate())}.${pad(at.getMonth() + 1)} ${hm}`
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
        home(online, since) {
          homeOnline.value = online
          offlineSince.value = since
          if (online) lastHeardAt.value = Date.now()
        },
        here(home) {
          atHome.value = home
          if (!home) hooks.away()
        },
        alive(sentAt) {
          lastHeardAt.value = Date.now()
          if (sentAt) lastFromHome.value = sentAt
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
      if (!opened) hooks.slow()
    }, 3_000)
    window.addEventListener('offline', onOffline)
  })
  onUnmounted(() => {
    feed?.close()
    fallback?.abort()
    window.removeEventListener('offline', onOffline)
  })

  return { doc, failed, homeLost, lostSince, atHome, clock }
}
