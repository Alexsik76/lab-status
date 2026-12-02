import { onScopeDispose, readonly, ref, type Ref } from 'vue'
import {
  STREAM_HIDDEN_CLOSE_MS,
  STREAM_LIVENESS_MS,
  STREAM_RETRY_INITIAL_MS,
  STREAM_RETRY_MAX_MS,
  STREAM_URL,
  apiUrl,
} from '../config'

/**
 * - `idle`: no EventSource (not supported, or closed for good);
 * - `connecting` / `open`: as the browser reports it;
 * - `error`: the connection dropped; the browser retries by itself, or, when it gave up
 *   (an HTTP error answer closes an EventSource for good) or the connection went silent
 *   (no event, not even the backend's `ping`, within the liveness window), the stream reopens
 *   it with backoff;
 * - `paused`: closed on purpose while the tab is hidden, reopened when it is shown again.
 */
export type StreamState = 'idle' | 'connecting' | 'open' | 'error' | 'paused'

export interface EventStream {
  readonly state: Readonly<Ref<StreamState>>
  /**
   * When the connection was lost (or first failed to open); null while it is open. It stays
   * set through the retries and a hidden-tab pause, and is cleared only when a connection opens.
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
  /** First delay before reopening a connection the browser gave up on; doubles up to `retryMaxMs`. */
  retryInitialMs?: number
  retryMaxMs?: number
  /**
   * A connection (or a connection attempt) without any event for this long counts as lost;
   * 0 turns the check off. The backend's `ping` every 2 s keeps a healthy one alive.
   */
  livenessMs?: number
  eventSource?: typeof EventSource
  doc?: Document
  /** Its `online` / `offline` events and the Network Information `change` trigger a check at once. */
  win?: Window
}

type Handler = (data: unknown) => void

/** `EventSource.CLOSED`; a literal, so test doubles need not define the static. */
const CLOSED = 2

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
  const state = ref<StreamState>('idle')
  const disconnectedAt = ref<Date | null>(null)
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
    if (!renew) state.value = 'connecting'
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
      retryDelay = retryInitialMs
      state.value = 'open'
      disconnectedAt.value = null
    }
    // Meanwhile the subscribers keep their last data.
    es.onerror = () => {
      if (source !== es) return
      state.value = 'error'
      disconnectedAt.value ??= new Date()
      // A network drop is retried by the browser itself (readyState CONNECTING); an HTTP
      // error answer (e.g. 502 while the backend restarts) closes it for good.
      if (es.readyState === CLOSED) {
        es.close()
        source = null
        scheduleRetry()
      }
    }
    for (const event of handlers.keys()) listen(es, event)
  }

  /** Drops the current connection as lost and reopens it with backoff (or at once, `now`). */
  function lose(now = false) {
    if (closed) return
    source?.close()
    source = null
    state.value = 'error'
    disconnectedAt.value ??= new Date()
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
    if (!livenessMs || !source || state.value === 'paused') return
    if (Date.now() - lastSeen > livenessMs) lose()
  }

  /** The network is back or changed: whatever the connection was, try again at once. */
  function onNetworkChange() {
    if (closed || state.value === 'paused') return
    if (doc?.visibilityState === 'hidden') return
    // An open connection is checked (a silent one is lost); any other is retried at once
    // instead of waiting for the backoff.
    if (state.value === 'open') check()
    else lose(true)
  }

  function onOffline() {
    if (closed || state.value === 'paused' || !source) return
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
    state.value = 'paused'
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
    if (state.value === 'paused') open()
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
      state.value = 'idle'
      disconnectedAt.value = null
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
