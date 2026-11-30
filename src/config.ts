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
/** How long the public page waits for the home-network probe. */
export const PROBE_TIMEOUT_MS = 1_500
/**
 * While the public page is visible, the probe repeats this often: the button hides at the latest
 * this plus PROBE_TIMEOUT_MS (6.5 s) after the home network is gone, in any browser.
 */
export const PROBE_PERIOD_MS = 5_000
/** How long the full page waits for its own origin and for the public entrance when the stream is lost. */
export const REACH_TIMEOUT_MS = 3_000
/** While the stream stays lost, the full page checks again this often. */
export const REACH_RETRY_MS = 10_000


/**
 * Shared reverse-proxied Proxmox Web UI. Server headers of Proxmox VE nodes link here,
 * with a per-node hash anchor so the right node is preselected in the resource tree.
 */
export const PROXMOX_WEB_URL = 'https://prox.lab.vn.ua'

/**
 * Primary (domain) URL for non-Proxmox servers, keyed by NetBox device name.
 * Servers missing here fall back to their raw service URL (ip:port).
 */
export const HOST_DOMAIN_URLS: Readonly<Record<string, string>> = {
  nas: 'https://truenas.lab.vn.ua',
}
