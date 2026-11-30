import type { PublicDocument } from '../types/public'
import { parsePublic } from './api'

/** The live feed's address: this site's own `/live`. */
export function liveUrl(loc: Location = window.location): string {
  return `${loc.protocol === 'https:' ? 'wss:' : 'ws:'}//${loc.host}/live`
}

/** Without any message for this long, home counts as not connected (it sends at least every 10 s). */
export const LIVE_STALE_MS = 30_000
/** A tab hidden this long closes the feed (no visitor is counted for it); shown again, it reopens. */
export const LIVE_HIDDEN_CLOSE_MS = 30_000
export const LIVE_RETRY_INITIAL_MS = 1_000
export const LIVE_RETRY_MAX_MS = 30_000

export interface LiveHandlers {
  /** A new document and the time home sent it. */
  doc(doc: PublicDocument, sentAt: Date | null): void
  /** Home's connection to the service: since when it is lost (null while connected). */
  home(online: boolean, since: Date | null): void
  /** Any message from home (a document or a heartbeat), for the staleness check. */
  alive(sentAt: Date | null): void
  /** Whether this browser's public address is home's own network, as the service decides. */
  here?(home: boolean): void
  /** The feed itself (to the service) opened or closed. */
  connected?(open: boolean): void
}

export interface LiveOptions {
  url: string
  handlers: LiveHandlers
  WebSocketImpl?: typeof WebSocket
  doc?: Document
  hiddenCloseMs?: number
  retryInitialMs?: number
  retryMaxMs?: number
}

function time(value: unknown): Date | null {
  if (typeof value !== 'string') return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

/** Applies one message of the service; anything unexpected is ignored. */
export function applyMessage(raw: unknown, handlers: LiveHandlers): void {
  if (typeof raw !== 'string' || raw.length > 1_000_000) return
  let message: Record<string, unknown>
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return
    message = parsed as Record<string, unknown>
  } catch {
    return
  }
  if (message.type === 'doc') {
    const sentAt = time(message.sentAt)
    handlers.doc(parsePublic(message.doc), sentAt)
    handlers.alive(sentAt)
  } else if (message.type === 'alive') {
    handlers.alive(time(message.sentAt))
  } else if (message.type === 'home') {
    handlers.home(message.online === true, message.online === true ? null : time(message.since))
  } else if (message.type === 'here') {
    handlers.here?.(message.home === true)
  }
}

/**
 * The public page's live feed: one WebSocket to the service, reopened with backoff when it
 * drops, closed while the tab stays hidden (a forgotten tab is not a visitor), reopened when
 * it is shown again. The page never sends anything on it.
 */
export function createLiveFeed(options: LiveOptions): { close(): void } {
  const Impl = options.WebSocketImpl ?? WebSocket
  const doc = options.doc ?? document
  const hiddenCloseMs = options.hiddenCloseMs ?? LIVE_HIDDEN_CLOSE_MS
  const retryInitialMs = options.retryInitialMs ?? LIVE_RETRY_INITIAL_MS
  const retryMaxMs = options.retryMaxMs ?? LIVE_RETRY_MAX_MS
  let socket: WebSocket | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let hideTimer: ReturnType<typeof setTimeout> | null = null
  let retryDelay = retryInitialMs
  let paused = false
  let closed = false

  function open() {
    if (socket || closed || paused) return
    const ws = new Impl(options.url)
    socket = ws
    ws.onopen = () => {
      if (socket !== ws) return
      retryDelay = retryInitialMs
      options.handlers.connected?.(true)
    }
    ws.onmessage = (event: MessageEvent) => {
      if (socket === ws) applyMessage(event.data, options.handlers)
    }
    ws.onclose = () => {
      if (socket !== ws) return
      socket = null
      options.handlers.connected?.(false)
      scheduleRetry()
    }
    ws.onerror = () => {
      // A close event follows.
    }
  }

  function scheduleRetry() {
    if (closed || paused || retryTimer !== null) return
    retryTimer = setTimeout(() => {
      retryTimer = null
      open()
    }, retryDelay)
    retryDelay = Math.min(retryDelay * 2, retryMaxMs)
  }

  function drop() {
    if (retryTimer !== null) clearTimeout(retryTimer)
    retryTimer = null
    const ws = socket
    socket = null
    ws?.close(1000)
    if (ws) options.handlers.connected?.(false)
  }

  function onVisibility() {
    if (doc.visibilityState === 'hidden') {
      if (hideTimer === null)
        hideTimer = setTimeout(() => {
          hideTimer = null
          paused = true
          drop()
        }, hiddenCloseMs)
      return
    }
    if (hideTimer !== null) clearTimeout(hideTimer)
    hideTimer = null
    if (paused) {
      paused = false
      retryDelay = retryInitialMs
      open()
    }
  }

  doc.addEventListener('visibilitychange', onVisibility)
  open()
  onVisibility()

  return {
    close() {
      closed = true
      doc.removeEventListener('visibilitychange', onVisibility)
      if (hideTimer !== null) clearTimeout(hideTimer)
      hideTimer = null
      drop()
    },
  }
}
