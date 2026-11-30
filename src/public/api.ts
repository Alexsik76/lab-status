import type { PublicCounts, PublicDocument, PublicService, PublicState } from '../types/public'

export const PUBLIC_URL = '/api/public'
/** Refresh period of the public page (the backend's own data is at most this old plus its periods). */
export const PUBLIC_PERIOD_MS = 60_000

const STATES: readonly PublicState[] = ['up', 'down', 'unknown']

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function safeUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href.replace(/\/$/, '') : null
  } catch {
    return null
  }
}

/** The document, checked field by field; anything unexpected is dropped, never shown raw. */
export function parsePublic(body: unknown): PublicDocument {
  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const services: PublicService[] = []
  for (const entry of Array.isArray(raw.services) ? raw.services : []) {
    if (!entry || typeof entry !== 'object') continue
    const e = entry as Record<string, unknown>
    const url = safeUrl(e.url)
    if (!url || typeof e.name !== 'string' || !e.name.trim()) continue
    const state = STATES.includes(e.state as PublicState) ? (e.state as PublicState) : 'unknown'
    services.push({ name: e.name.trim(), url, state })
  }
  const c = (raw.counts && typeof raw.counts === 'object' ? raw.counts : {}) as Record<string, unknown>
  const s = (c.services && typeof c.services === 'object' ? c.services : {}) as Record<string, unknown>
  const counts: PublicCounts = {
    machines: count(c.machines),
    guests: count(c.guests),
    containers: count(c.containers),
    services: { up: count(s.up) ?? 0, total: count(s.total) ?? 0 },
  }
  return { services, counts, updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null }
}

export async function fetchPublic(signal?: AbortSignal): Promise<PublicDocument> {
  const response = await fetch(PUBLIC_URL, { headers: { Accept: 'application/json' }, signal })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return parsePublic(await response.json())
}

/** The line under the title: "5 machines · 8 guests · 22 containers". */
export function countsLine(counts: PublicCounts): string {
  const parts: string[] = []
  if (counts.machines !== null) parts.push(`${counts.machines} machines`)
  if (counts.guests !== null) parts.push(`${counts.guests} guests`)
  if (counts.containers !== null) parts.push(`${counts.containers} containers`)
  return parts.join(' · ')
}

/** The host part of a URL, shown under a service's name. */
export function hostLabel(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}
