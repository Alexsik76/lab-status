import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ViewSwitch from './ViewSwitch.vue'

function setup(current: 'public' | 'lab') {
  const wrapper = mount(ViewSwitch, { props: { current, href: 'https://other.example.org/' } })
  // jsdom has no layout: a 160 px track, so the thumb travels 78 px.
  wrapper.element.getBoundingClientRect = () => ({ width: 160 }) as DOMRect
  return wrapper
}

async function drag(wrapper: ReturnType<typeof setup>, dx: number) {
  await wrapper.trigger('pointerdown', { clientX: 100, pointerId: 1, button: 0 })
  await wrapper.trigger('pointermove', { clientX: 100 + dx, pointerId: 1 })
  await wrapper.trigger('pointerup', { clientX: 100 + dx, pointerId: 1 })
}

describe('ViewSwitch', () => {
  it('marks the current view', () => {
    expect(setup('public').attributes('aria-checked')).toBe('false')
    expect(setup('lab').attributes('aria-checked')).toBe('true')
    expect(setup('lab').find('.label.on').text()).toBe('lab')
  })

  it('goes to the other view on a plain click or tap', async () => {
    const wrapper = setup('public')
    await drag(wrapper, 0)
    expect(wrapper.emitted('go')).toEqual([['https://other.example.org/']])
    // The thumb stays at the far end while the page is left.
    expect(wrapper.find('.label.on').text()).toBe('lab')
  })

  it('goes to the other view when dragged past the middle', async () => {
    const toLab = setup('public')
    await drag(toLab, 50)
    expect(toLab.emitted('go')).toEqual([['https://other.example.org/']])
    const toPublic = setup('lab')
    await drag(toPublic, -50)
    expect(toPublic.emitted('go')).toEqual([['https://other.example.org/']])
  })

  it('springs back from a short drag or a drag the wrong way', async () => {
    const wrapper = setup('public')
    await drag(wrapper, 20)
    await drag(wrapper, -60)
    expect(wrapper.emitted('go')).toBeUndefined()
    expect(wrapper.find('.label.on').text()).toBe('public')
  })

  it('works from the keyboard', async () => {
    for (const key of [' ', 'Enter', 'ArrowRight', 'ArrowLeft']) {
      const wrapper = setup('public')
      await wrapper.trigger('keydown', { key })
      expect(wrapper.emitted('go'), key).toHaveLength(1)
    }
    const wrapper = setup('public')
    await wrapper.trigger('keydown', { key: 'Tab' })
    expect(wrapper.emitted('go')).toBeUndefined()
    expect(wrapper.attributes('tabindex')).toBe('0')
  })
})
