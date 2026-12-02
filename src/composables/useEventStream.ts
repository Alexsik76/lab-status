import { computed, onScopeDispose, readonly, ref, type Ref } from 'vue'
import {
  STREAM_HIDDEN_CLOSE_MS,
  STREAM_LIVENESS_MS,
  STREAM_LOST_GRACE_MS,
  STREAM_RETRY_INITIAL_MS,
  STREAM_RETRY_MAX_MS,
  STREAM_URL,
  apiUrl,
} from '../config'

/**
 * - `idle`: no EventSource (not supported, or closed for good);
 * - `connecting` / `open`: as the browser reports it;
 * - `error`: the connection failed (an error, or no event, not even the backend's `ping`,
 *   within the liveness window). The stream closes it itself: a connection that was open is
 *   reopened at once, a failed attempt with backoff. While a dropped connection is being
 *   reopened within the grace window, the state still reads `open` (a short drop goes
 *   unnoticed); once the loss is reported it reads `error` until a connection opens;
 * - `paused`: closed on purpose while the tab is hidden, reopened when it is shown again.
 */
export type StreamState = 'idle' | 'connecting' | 'open' | 'error' | 'paused'

export interface EventStream {
  readonly state: Readonly<Ref<StreamState>>
  /**
   * When the connection was lost (or first failed to open), once it has stayed lost for the
   * grace window; null while it is open or being restored within that window. It stays set
   * through the retries and a hidden-tab pause, and is cleared only when a connection opens.
   */
  readonly disconnectedAt: Readonly<Ref<Date | null>>
  /** Calls `handler` with the parsed JSON of every event named `event`; returns the unsubscribe. */
  on<T>(event: string, handler: (data: T) => void): () => void
  /** Closes the connection for good. */
  close(): void
}

export interface EventStreamOptions {
  url: string
  /** A tab hidden for longer than this closes the stream. */
  hiddenCloseMs?: number
  /** First delay before retrying a failed connection attempt; doubles up to `retryMaxMs`. */
  retryInitialMs?: number
  retryMaxMs?: number
  /**
   * A connection (or a connection attempt) without any event for this long counts as lost;
   * 0 turns the check off. The backend's `ping` every 2 s keeps a healthy one alive.
   */
  livenessMs?: number
  /**
   * A loss is reported (`disconnectedAt`) only when no connection has opened again for this
   * long; 0 reports it at once.
   */
  lostGraceMs?: number
  eventSource?: typeof EventSource
  doc?: Document
  /** Its `online` / `offline` events and the Network Information `change` trigger a check at once. */
  win?: Window
}

type Handler = (data: unknown) => void

/**
 * One Server-Sent Events connection, demultiplexed by the SSE `event:` field. Subscribers
 * keep their own data: closing (hidden tab) and reopening clears nothing, the backend
 * simply re-sends each source's current state on the new connection.
 */
export function createEventStream(options: EventStreamOptions): EventStream {
  const Source = options.eventSource ?? (typeof EventSource === 'undefined' ? undefined : EventSource)
  const doc = options.doc ?? (typeof document === 'undefined' ? undefined : document)
  const hiddenCloseMs = options.hiddenCloseMs ?? STREAM_HIDDEN_CLOSE_MS
  const retryInitialMs = options.retryInitialMs ?? STREAM_RETRY_INITIAL_MS
  const retryMaxMs = options.retryMaxMs ?? STREAM_RETRY_MAX_MS
  const livenessMs = options.livenessMs ?? STREAM_LIVENESS_MS
  const win = options.win ?? (typeof window === 'undefined' ? undefined : window)
  const lostGraceMs = options.lostGraceMs ?? STREAM_LOST_GRACE_MS
  /** The connection's own state; `state` hides a short drop of an open connection. */
  const rawState = ref<StreamState>('idle')
  /** A connection that was open is being restored within the grace window. */
  const quiet = ref(false)
  const disconnectedAt = ref<Date | null>(null)
  /**
   * While a loss is being restored: `open` within the grace window after an open connection
   * dropped, `error` once the loss is reported (also between the retries).
   */
  const state = computed<StreamState>(() => {
    const raw = rawState.value
    if (raw !== 'error' && raw !== 'connecting') return raw
    if (disconnectedAt.value) return 'error'
    return quiet.value ? 'open' : raw
  })
  /** When the current loss began, reported or not; null while a connection is open. */
  let lostAt: Date | null = null
  let graceTimer: ReturnType<typeof setTimeout> | null = null
  /** When the current connection opened. */
  let openedAt = 0
  const handlers = new Map<string, Set<Handler>>()
  let source: EventSource | null = null
  let hideTimer: ReturnType<typeof setTimeout> | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let retryDelay = retryInitialMs
  let closed = false
  /** When the current connection last showed a sign of life (opened, or any event). */
  let lastSeen = 0
  let watchdog: ReturnType<typeof setInterval> | null = null
  const touch = () => {
    lastSeen = Date.now()
  }

  function clearGrace() {
    if (graceTimer !== null) clearTimeout(graceTimer)
    graceTimer = null
  }

  /** A loss begins (`dropped`: an open connection was lost); reported after the grace window. */
  function markLost(dropped: boolean) {
    if (lostAt !== null) return
    const since = new Date()
    lostAt = since
    if (!lostGraceMs) {
      disconnectedAt.value = since
      return
    }
    quiet.value = dropped
    graceTimer = setTimeout(() => {
      graceTimer = null
      quiet.value = false
      disconnectedAt.value = since
    }, lostGraceMs)
  }

  /** The connection is restored: whatever was lost is forgotten. */
  function markOpen() {
    clearGrace()
    lostAt = null
    quiet.value = false
    disconnectedAt.value = null
  }

  /**
   * An open connection that lasted at least the first retry delay is reopened at once; anything
   * shorter (a backend that accepts and drops) or a failed attempt waits for the backoff.
   */
  const reopensAtOnce = (dropped: boolean) => dropped && Date.now() - openedAt >= retryInitialMs

  const dispatch = (event: string) => (message: Event) => {
    touch()
    let data: unknown
    try {
      data = JSON.parse((message as MessageEvent<string>).data)
    } catch {
      return // A malformed event is dropped; the next snapshot restores consistency.
    }
    for (const handler of handlers.get(event) ?? []) {
      try {
        handler(data)
      } catch {
        // One subscriber's failure must not starve the others.
      }
    }
  }

  const listen = (es: EventSource, event: string) => es.addEventListener(event, dispatch(event))

  /** `renew`: replacing a healthy connection the backend retired; the state stays `open`. */
  function open(renew = false) {
    if (!Source || source || closed) return
    const es = new Source(options.url)
    source = es
    if (!renew) rawState.value = 'connecting'
    touch()
    // The heartbeat: only a sign of life, nobody subscribes to it.
    es.addEventListener('ping', () => {
      if (source === es) touch()
    })
    // The backend ends every stream after two minutes and asks for a new one: reopened at once,
    // unnoticed (the new connection re-sends each source's state, the data simply carries on).
    es.addEventListener('reconnect', () => {
      if (source !== es) return
      es.close()
      source = null
      open(true)
    })
    es.onopen = () => {
      if (source !== es) return
      touch()
      openedAt = Date.now()
      retryDelay = retryInitialMs
      rawState.value = 'open'
      markOpen()
    }
    // Meanwhile the subscribers keep their last data. The browser's own retry of a network
    // drop waits for the backend's `retry:` (5 s); the stream does not wait for it.
    es.onerror = () => {
      if (source !== es) return
      lose(reopensAtOnce(rawState.value === 'open'))
    }
    for (const event of handlers.keys()) listen(es, event)
  }

  /** Drops the current connection as lost and reopens it with backoff (or at once, `now`). */
  function lose(now = false) {
    if (closed) return
    const dropped = rawState.value === 'open'
    source?.close()
    source = null
    rawState.value = 'error'
    markLost(dropped)
    if (now) {
      cancelRetry()
      retryDelay = retryInitialMs
      open()
    } else {
      scheduleRetry()
    }
  }

  /** A connection (or attempt) silent for longer than the liveness window is lost. */
  function check() {
    if (!livenessMs || !source || rawState.value === 'paused') return
    if (Date.now() - lastSeen > livenessMs) lose(reopensAtOnce(rawState.value === 'open'))
  }

  /** The network is back or changed: whatever the connection was, try again at once. */
  function onNetworkChange() {
    if (closed || rawState.value === 'paused') return
    if (doc?.visibilityState === 'hidden') return
    // An open connection is checked (a silent one is lost); any other is retried at once
    // instead of waiting for the backoff.
    if (rawState.value === 'open') check()
    else lose(true)
  }

  function onOffline() {
    if (closed || rawState.value === 'paused' || !source) return
    lose()
  }

  function scheduleRetry() {
    if (closed || retryTimer !== null) return
    retryTimer = setTimeout(() => {
      retryTimer = null
      open()
    }, retryDelay)
    retryDelay = Math.min(retryDelay * 2, retryMaxMs)
  }

  function cancelRetry() {
    if (retryTimer !== null) clearTimeout(retryTimer)
    retryTimer = null
  }

  function pause() {
    hideTimer = null
    if (!source && retryTimer === null) return
    cancelRetry()
    source?.close()
    source = null
    rawState.value = 'paused'
  }

  function onVisibility() {
    if (!doc) return
    if (doc.visibilityState === 'hidden') {
      if (hideTimer === null && (source || retryTimer !== null)) hideTimer = setTimeout(pause, hiddenCloseMs)
      return
    }
    if (hideTimer !== null) {
      clearTimeout(hideTimer)
      hideTimer = null
    }
    if (rawState.value === 'paused') open()
    else check()
  }

  const connection = (win?.navigator as (Navigator & { connection?: EventTarget }) | undefined)?.connection
  doc?.addEventListener('visibilitychange', onVisibility)
  if (livenessMs) {
    win?.addEventListener('online', onNetworkChange)
    win?.addEventListener('offline', onOffline)
    connection?.addEventListener?.('change', onNetworkChange)
    watchdog = setInterval(check, Math.min(1_000, livenessMs))
  }
  open()
  onVisibility()

  return {
    state: readonly(state),
    disconnectedAt: readonly(disconnectedAt),
    on<T>(event: string, handler: (data: T) => void) {
      let set = handlers.get(event)
      if (!set) {
        set = new Set()
        handlers.set(event, set)
        if (source) listen(source, event)
      }
      set.add(handler as Handler)
      return () => {
        set.delete(handler as Handler)
      }
    },
    close() {
      closed = true
      doc?.removeEventListener('visibilitychange', onVisibility)
      win?.removeEventListener('online', onNetworkChange)
      win?.removeEventListener('offline', onOffline)
      connection?.removeEventListener?.('change', onNetworkChange)
      if (watchdog !== null) clearInterval(watchdog)
      watchdog = null
      if (hideTimer !== null) clearTimeout(hideTimer)
      hideTimer = null
      cancelRetry()
      source?.close()
      source = null
      rawState.value = 'idle'
      markOpen()
    },
  }
}

let shared: { stream: EventStream; users: number } | null = null

/**
 * The app's single stream (`/api/stream`), shared by every composable that reads from it.
 * It opens with the first user and closes when the last user's scope is disposed.
 */
export function useEventStream(): EventStream {
  if (!shared) shared = { stream: createEventStream({ url: apiUrl(STREAM_URL) }), users: 0 }
  const entry = shared
  entry.users += 1
  onScopeDispose(() => {
    entry.users -= 1
    if (entry.users === 0) {
      entry.stream.close()
      if (shared === entry) shared = null
    }
  })
  return entry.stream
}
