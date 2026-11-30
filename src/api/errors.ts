import { t, type Messages } from '../i18n'

export type ApiErrorKind = 'invalid'

/** A backend payload the page cannot use; `text` gives the message in the interface language. */
export class ApiError extends Error {
  readonly kind: ApiErrorKind

  constructor(
    kind: ApiErrorKind,
    readonly text: (messages: Messages) => string,
    options?: ErrorOptions,
  ) {
    super(text(t()), options)
    this.name = 'ApiError'
    this.kind = kind
  }
}

/** Message for any thrown value, for display in the UI. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.text(t())
  return error instanceof Error ? error.message : String(error)
}
