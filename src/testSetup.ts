/**
 * Every test starts in English with nothing stored; a test file about Ukrainian texts sets
 * `setLang('uk')` in its own `beforeEach` (that runs after this one).
 */
import { beforeEach } from 'vitest'
import { lang } from './i18n'
import { STORAGE_KEYS } from './storage'

beforeEach(() => {
  try {
    globalThis.localStorage?.removeItem(STORAGE_KEYS.lang)
  } catch {
    // no storage
  }
  lang.value = 'en'
})
