import { describe, expect, it } from 'vitest'
import { findIcon, letterIcon, resolveIcon, tileWidget } from './tileIcons'

describe('tile icons', () => {
  it('finds a bundled icon by name, alias, name prefix or host', () => {
    expect(findIcon('Proxmox')?.slug).toBe('proxmox')
    expect(findIcon('NPM')?.slug).toBe('nginx-proxy-manager')
    expect(findIcon('Home Assistant')?.slug).toBe('home-assistant')
    expect(findIcon('Bitwarden · vault')?.slug).toBe('bitwarden')
    expect(findIcon('TrueNAS SCALE')?.slug).toBe('truenas-scale')
    expect(findIcon('Monitoring', 'https://grafana.example.test/d/1')?.slug).toBe('grafana')
    expect(findIcon('Label Studio')?.slug).toBe('label-studio')
    expect(findIcon('Labels', 'https://label-studio.example.test')?.slug).toBe('label-studio')
    expect(findIcon('Recipes', 'https://recipes.example.test')).toBeNull()
  })

  it('resolves a tile: own image, chosen slug, automatic pick, or a letter', () => {
    expect(resolveIcon({ name: 'X', url: '', icon: 'data:image/png;base64,AAAA' })).toMatchObject({ kind: 'image', src: 'data:image/png;base64,AAAA' })
    expect(resolveIcon({ name: 'X', url: '', icon: 'grafana' })).toMatchObject({ kind: 'image', src: '/tile-icons/grafana.svg' })
    expect(resolveIcon({ name: 'X', url: '', icon: 'label-studio' })).toMatchObject({ kind: 'image', src: '/tile-icons/label-studio.png' })
    expect(resolveIcon({ name: 'iLO', url: '', icon: null })).toMatchObject({ kind: 'image', invert: true })
    const letter = resolveIcon({ name: 'recipes', url: '', icon: null })
    expect(letter).toEqual(letterIcon('recipes'))
    expect(letter).toMatchObject({ kind: 'letter', letter: 'R' })
    expect(resolveIcon({ name: 'X', url: '', icon: 'no-such-icon' })).toMatchObject({ kind: 'letter', letter: 'X' })
  })

  it('takes the special data from the tile, or from its icon', () => {
    expect(tileWidget({ name: 'Portainer', url: '', icon: null, widget: null })).toBe('portainer')
    expect(tileWidget({ name: 'Portainer', url: '', icon: null, widget: 'none' })).toBeNull()
    expect(tileWidget({ name: 'Wiki', url: '', icon: null, widget: 'netbox' })).toBe('netbox')
    expect(tileWidget({ name: 'Wiki', url: '', icon: null, widget: null })).toBeNull()
  })
})
