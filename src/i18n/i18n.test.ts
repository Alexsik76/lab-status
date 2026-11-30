import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import LangSwitch from '../components/LangSwitch.vue'
import { browserLang, lang, messagesOf, pluralUk, setLang, t } from '.'

/** Every key path of a dictionary (functions count as leaves). */
function paths(value: unknown, prefix = ''): string[] {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.entries(value).flatMap(([k, v]) => paths(v, prefix ? `${prefix}.${k}` : k))
  }
  return [prefix]
}

describe('interface language', () => {
  it('has the same texts in both dictionaries', () => {
    expect(paths(messagesOf('en')).sort()).toEqual(paths(messagesOf('uk')).sort())
  })

  it('follows the browser on the first visit', () => {
    expect(browserLang(['uk-UA', 'en'])).toBe('uk')
    expect(browserLang(['ru'])).toBe('uk')
    expect(browserLang(['en-GB', 'uk'])).toBe('en')
    expect(browserLang(['de-DE'])).toBe('en')
    expect(browserLang(undefined)).toBe('en')
  })

  it('keeps the choice in this browser and marks the document', async () => {
    setLang('uk')
    expect(localStorage.getItem('lab-status.lang')).toBe('uk')
    await nextTick()
    expect(document.documentElement.getAttribute('lang')).toBe('uk')
    expect(t().header.pages.hosts).toBe('Хости')
    setLang('en')
    expect(t().header.pages.hosts).toBe('Hosts')
  })

  it('uses Ukrainian plural forms', () => {
    const forms = ['машина', 'машини', 'машин'] as const
    expect([1, 2, 5, 11, 21, 22, 112].map((n) => pluralUk(n, forms))).toEqual(['машина', 'машини', 'машин', 'машин', 'машина', 'машини', 'машин'])
    expect(messagesOf('uk').header.counts(1, 3, 0, 25)).toBe('1 машина · 3 гості · 25 контейнерів')
    expect(messagesOf('en').header.counts(1, 3, 1, 1)).toBe('1 machine · 3 guests (1 stopped) · 1 container')
  })

  it('switches with the header buttons', async () => {
    const wrapper = mount(LangSwitch)
    const [ukr, eng] = wrapper.findAll('button')
    expect(eng.attributes('aria-pressed')).toBe('true')
    await ukr.trigger('click')
    expect(lang.value).toBe('uk')
    expect(ukr.attributes('aria-pressed')).toBe('true')
    expect(wrapper.attributes('aria-label')).toBe('Мова інтерфейсу')
  })
})
