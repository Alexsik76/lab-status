/**
 * Interface language: Ukrainian or English, chosen with the switch in the header and kept in
 * this browser (localStorage). The first visit follows the browser's language: Ukrainian for
 * `uk`, `ru` and `be`, English otherwise.
 *
 * Texts live in two dictionaries of the same shape (`uk.ts` is the reference; `en.ts` must
 * match it, the type checker enforces that). A text with values is a function. `t()` returns
 * the current dictionary; it reads a reactive ref, so templates and computed values that use
 * it follow a change of language.
 */
import { ref, watch } from 'vue'
import { en } from './en'
import { uk, type Messages } from './uk'

export type Lang = 'uk' | 'en'
export type { Messages }

export const LANGS: readonly Lang[] = ['uk', 'en']
const STORE_KEY = 'lab-status.lang'
const DICTIONARIES: Record<Lang, Messages> = { uk, en }

function stored(): Lang | null {
  try {
    const value = globalThis.localStorage?.getItem(STORE_KEY)
    return value === 'uk' || value === 'en' ? value : null
  } catch {
    return null
  }
}

/** The browser's preference: Ukrainian for Ukrainian, Russian and Belarusian, else English. */
export function browserLang(languages: readonly string[] | undefined): Lang {
  for (const tag of languages ?? []) {
    const base = tag.toLowerCase().split('-')[0]
    if (base === 'uk' || base === 'ru' || base === 'be') return 'uk'
    if (base === 'en') return 'en'
  }
  return 'en'
}

function initial(): Lang {
  const nav = typeof navigator === 'undefined' ? undefined : navigator
  return stored() ?? browserLang(nav?.languages?.length ? nav.languages : nav?.language ? [nav.language] : undefined)
}

export const lang = ref<Lang>(initial())

export function setLang(value: Lang): void {
  lang.value = value
  try {
    globalThis.localStorage?.setItem(STORE_KEY, value)
  } catch {
    // Storage blocked: the choice lasts until the page is closed.
  }
}

/** The current dictionary. */
export function t(): Messages {
  return DICTIONARIES[lang.value]
}

/** The dictionary of one language (tests, and texts that must not follow the switch). */
export function messagesOf(value: Lang): Messages {
  return DICTIONARIES[value]
}

if (typeof document !== 'undefined') {
  watch(lang, (value) => document.documentElement.setAttribute('lang', value), { immediate: true })
}

export { pluralEn, pluralUk } from './plural'

/** The locale for dates (`useDateFormat`'s `locales`): weekday and month names follow the language. */
export const dateLocale = (): string => (lang.value === 'uk' ? 'uk-UA' : 'en-GB')
