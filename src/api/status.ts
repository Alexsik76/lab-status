import type { Messages } from '../i18n'
import type { StatusEntry } from '../types/status'
import { ApiError } from './errors'
import { obj } from './validate'

export function parseListResponse<T>(
  body: unknown,
  isItem: (v: unknown) => v is T,
  unexpected: (messages: Messages) => string,
): T[] {
  if (!Array.isArray(body) || !body.every(isItem)) {
    throw new ApiError('invalid', unexpected)
  }
  return body
}

const isStatusEntry = (value: unknown): value is StatusEntry => {
  const v = obj(value)
  return (
    !!v &&
    typeof v.name === 'string' &&
    typeof v.up === 'boolean' &&
    (v.service_id === null || typeof v.service_id === 'number')
  )
}

/** Validates a `services` event payload; a malformed one is a failure, not "no statuses". */
export function parseStatusResponse(body: unknown): StatusEntry[] {
  return parseListResponse(body, isStatusEntry, (m) => m.sources.servicesUnexpected)
}
