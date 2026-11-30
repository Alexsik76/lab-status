/** Same-origin endpoint that makes the backend's polling sources (inventory, Proxmox, containers, service checks) run at once. */
export const REFRESH_URL = '/api/refresh'
export const REFRESH_TIMEOUT_MS = 5_000

/**
 * Same-origin Server-Sent Events stream of the backend; the SSE `event:` field names the
 * source (`arp`, ...). The app holds one connection to it.
 */
export const STREAM_URL = '/api/stream'

/** A tab hidden for longer than this closes the stream; it reopens when the tab is shown. */
export const STREAM_HIDDEN_CLOSE_MS = 10_000

/** Backoff for reopening the stream after the browser gave up on it (HTTP error answer). */
export const STREAM_RETRY_INITIAL_MS = 2_000
export const STREAM_RETRY_MAX_MS = 30_000

/**
 * The backend sends a `ping` event every 2 s while it has nothing else to send; a connection
 * silent for longer than this (two missed beats) counts as lost, without waiting for TCP.
 */
export const STREAM_LIVENESS_MS = 5_000

/** The page's settings for switching between the full and the public view (nginx, from the stack's env). */
export const SITE_URL = '/site.json'
/** How long the full page waits for its own origin and for the public entrance when the stream is lost. */
export const REACH_TIMEOUT_MS = 3_000
/** While the stream stays lost, the full page checks again this often. */
export const REACH_RETRY_MS = 10_000
