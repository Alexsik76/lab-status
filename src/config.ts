/**
 * Where the backend answers. The full page is served next to it (same origin: ''). The public
 * page (home.vn.ua, built with SITE_FULL_URL) shows the same lab pages in its "lab" view and
 * reads the same endpoints at the home backend's own address, which answers only inside the
 * home network (README, Switching views).
 */
export function apiUrl(path: string): string {
  const base = typeof __PUBLIC_SITE__ === 'undefined' ? null : __PUBLIC_SITE__?.fullUrl
  return base ? `${base.replace(/\/+$/, '')}${path}` : path
}

/** Endpoint (see apiUrl) that makes the backend's polling sources (inventory, Proxmox, containers, service checks) run at once. */
export const REFRESH_URL = '/api/refresh'
export const REFRESH_TIMEOUT_MS = 5_000
/** A refresh request that did not reach the backend is sent again this many times, this far apart. */
export const REFRESH_RETRIES = 3
export const REFRESH_RETRY_MS = 1_000

/**
 * Server-Sent Events stream (see apiUrl) of the backend; the SSE `event:` field names the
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

/**
 * A lost stream is reported (the banner, and the one page's automatic exit) only when it has
 * not opened again for this long; a short drop, reopened at once, goes unnoticed.
 */
export const STREAM_LOST_GRACE_MS = 10_000

/** The page's settings for switching between the full and the public view (nginx, from the stack's env). */
export const SITE_URL = '/site.json'
/** How long the full page waits for its own origin and for the public entrance when the stream is lost. */
export const REACH_TIMEOUT_MS = 3_000
/** While the stream stays lost, the full page checks again this often. */
export const REACH_RETRY_MS = 10_000
/** How long the full page, opened at its own address, waits for the public page before it opens itself. */
export const LEAVE_TIMEOUT_MS = 1_500
/** Embedded in the public page: while the stream stays lost, the public page is told again this often. */
export const STREAM_LOST_REPEAT_MS = 5_000
