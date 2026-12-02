import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'
import { lang } from '../i18n'
import type { Tile } from '../types/tiles'
import TileEditor from './TileEditor.vue'

beforeEach(() => {
  lang.value = 'uk'
})

const base: Tile = {
  id: 'a', name: 'Recipes', url: 'http://recipes.example.test/', icon: null, col: 0, row: 0,
  clicks: 0, pinned: false, check: true, public: true, widget: null,
}

const publicInput = (wrapper: ReturnType<typeof mount>) => wrapper.findAll('input[type="url"]')[1]!

describe('TileEditor: internet address', () => {
  it('saves a valid internet address and keeps an empty one as null', async () => {
    const wrapper = mount(TileEditor, { props: { tile: base, isNew: false } })
    expect(wrapper.text()).toContain('Адреса в інтернеті')
    await wrapper.find('form').trigger('submit')
    expect((wrapper.emitted('save')![0]![0] as Tile).publicUrl).toBeNull()
    await publicInput(wrapper).setValue(' https://recipes.example.org/ ')
    await wrapper.find('form').trigger('submit')
    expect((wrapper.emitted('save')![1]![0] as Tile).publicUrl).toBe('https://recipes.example.org/')
  })

  it('refuses a local address with a message and does not save', async () => {
    const wrapper = mount(TileEditor, { props: { tile: base, isNew: false } })
    await publicInput(wrapper).setValue('https://recipes.lan/')
    expect(wrapper.find('.field-error').text()).toContain('https://')
    await wrapper.find('form').trigger('submit')
    expect(wrapper.emitted('save')).toBeUndefined()
  })

  it('shows the stored address', () => {
    const wrapper = mount(TileEditor, { props: { tile: { ...base, publicUrl: 'https://recipes.example.org' }, isNew: false } })
    expect((publicInput(wrapper).element as HTMLInputElement).value).toBe('https://recipes.example.org')
  })
})
