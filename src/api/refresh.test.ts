import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestRefresh } from './refresh'

function stubFetch(...answers: (number | 'error')[]) {
  const fetchMock = vi.fn(async () => {
    const answer = answers.shift() ?? 202
    if (answer === 'error') throw new TypeError('NetworkError when attempting to fetch resource.')
    return new Response(null, { status: answer })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('requestRefresh', () => {
  it('sends one POST when the backend accepts it', async () => {
    const fetchMock = stubFetch(202)
    await requestRefresh(3, 0)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]).toEqual([expect.stringMatching(/\/api\/refresh$/), expect.objectContaining({ method: 'POST' })])
  })

  it('sends it again after a lost request or a 502 from the proxy', async () => {
    const fetchMock = stubFetch('error', 502, 202)
    await requestRefresh(3, 0)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('gives up after three retries, without throwing', async () => {
    const fetchMock = stubFetch('error', 502, 503, 'error', 202)
    await expect(requestRefresh(3, 0)).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('does not repeat a request the backend answered with a client error', async () => {
    const fetchMock = stubFetch(404)
    await requestRefresh(3, 0)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('waits between the attempts', async () => {
    vi.useFakeTimers()
    const fetchMock = stubFetch('error', 202)
    const done = requestRefresh(3, 1_000)
    await vi.advanceTimersByTimeAsync(999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await done
    expect(fetchMock).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })
})
