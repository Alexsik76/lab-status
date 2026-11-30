/**
 * Every test starts in English with nothing stored; a test file about Ukrainian texts sets
 * `setLang('uk')` in its own `beforeEach` (that runs after this one).
 */
import { beforeEach } from 'vitest'
import { lang } from './i18n'

beforeEach(() => {
  try {
    globalThis.localStorage?.removeItem('lab-status.lang')
  } catch {
    // no storage
  }
  lang.value = 'en'
})
