import { apiUrl, REFRESH_RETRIES, REFRESH_RETRY_MS, REFRESH_TIMEOUT_MS, REFRESH_URL } from '../config'

/**
 * Asks the backend to run every polling source at once (`POST /api/refresh`, answered 202
 * immediately); the fresh data arrives over the stream. A request that did not reach the
 * backend (a network error, a timeout, or a 5xx from the proxy) is sent again, up to
 * `REFRESH_RETRIES` times, `REFRESH_RETRY_MS` apart: Firefox closes its HTTP/3 connection to
 * home now and then, and a request in flight at that moment is lost with it (502 from the
 * proxy). A failure is not reported here: the stream's own state already tells whether the
 * backend is reachable.
 */
export async function requestRefresh(
  retries = REFRESH_RETRIES,
  retryMs = REFRESH_RETRY_MS,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(apiUrl(REFRESH_URL), {
        method: 'POST',
        signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
      })
      if (response.status < 500) return
    } catch {
      // see above
    }
    if (attempt >= retries) return
    await new Promise((resolve) => setTimeout(resolve, retryMs))
  }
}
