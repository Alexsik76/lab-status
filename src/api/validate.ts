export type Obj = Record<string, unknown>

export const obj = (value: unknown): Obj | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : null

export const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

export const count = (value: unknown): number | null => {
  const n = num(value)
  return n !== null && n >= 0 ? n : null
}

export const bool = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null)

export const str = (value: unknown, maxLength = Infinity): string | null =>
  typeof value === 'string' && value.length <= maxLength ? value : null

export const nums = (value: unknown): number[] =>
  Array.isArray(value) ? value.map(num).filter((n): n is number => n !== null) : []

export const gridCell = (value: unknown, limit: number): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < limit ? value : null

/** An icon the page may show: a bundled icon's slug or an inline image (no address of any kind). */
export function safeIcon(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null
  if (/^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(value)) return value
  if (/^[a-z0-9][a-z0-9-]{0,63}$/.test(value)) return value
  return null
}

function parsedUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || !value) return null
  try {
    return new URL(value)
  } catch {
    return null
  }
}

export function httpUrl(value: unknown): string | null {
  const url = parsedUrl(value)
  return url && (url.protocol === 'https:' || url.protocol === 'http:') ? url.href : null
}

/** An https address without credentials, normalised; anything else is null. */
export function httpsUrl(value: unknown): string | null {
  const url = parsedUrl(value)
  return url && url.protocol === 'https:' && !url.username && !url.password ? url.href : null
}
