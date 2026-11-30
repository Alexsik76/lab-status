import { beforeEach, describe, expect, it } from 'vitest'
import { migrateStorage, STORAGE_KEYS } from './storage'

describe('local storage keys', () => {
  beforeEach(() => localStorage.clear())

  it('moves values from the earlier key names', () => {
    localStorage.setItem('homelab_server_order', '["3","1"]')
    localStorage.setItem('lab-status:topology-layers', '{"wifi":"hidden"}')
    localStorage.setItem('lab-status:wifi-grid-open', '1')
    localStorage.setItem('lab-status:inventory', '{"version":1}')
    migrateStorage()
    expect(localStorage.getItem(STORAGE_KEYS.serverOrder)).toBe('["3","1"]')
    expect(localStorage.getItem(STORAGE_KEYS.topologyLayers)).toBe('{"wifi":"hidden"}')
    expect(localStorage.getItem(STORAGE_KEYS.wifiGridOpen)).toBe('1')
    expect(localStorage.getItem(STORAGE_KEYS.inventory)).toBe('{"version":1}')
    expect(localStorage.getItem('homelab_server_order')).toBeNull()
    expect(localStorage.getItem('lab-status:topology-layers')).toBeNull()
  })

  it('keeps a value already stored under the current name', () => {
    localStorage.setItem(STORAGE_KEYS.wifiGridOpen, '0')
    localStorage.setItem('lab-status:wifi-grid-open', '1')
    migrateStorage()
    expect(localStorage.getItem(STORAGE_KEYS.wifiGridOpen)).toBe('0')
    expect(localStorage.getItem('lab-status:wifi-grid-open')).toBeNull()
  })

  it('leaves the language and the other unchanged keys alone', () => {
    localStorage.setItem(STORAGE_KEYS.lang, 'uk')
    localStorage.setItem(STORAGE_KEYS.topologyZoom, 'detail')
    migrateStorage()
    expect(localStorage.getItem(STORAGE_KEYS.lang)).toBe('uk')
    expect(localStorage.getItem(STORAGE_KEYS.topologyZoom)).toBe('detail')
  })
})
