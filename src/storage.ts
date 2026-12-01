export const STORAGE_KEYS = {
  lang: 'lab-status.lang',
  labSeen: 'lab-status.lab',
  inventory: 'lab-status.inventory',
  serverOrder: 'lab-status.server-order',
  topologyLayers: 'lab-status.topology.layers',
  topologyZoom: 'lab-status.topology.zoom',
  wifiGridOpen: 'lab-status.topology.wifi-grid',
} as const

const LEGACY_KEYS: Readonly<Record<string, string>> = {
  'lab-status:inventory': STORAGE_KEYS.inventory,
  homelab_server_order: STORAGE_KEYS.serverOrder,
  'lab-status:topology-layers': STORAGE_KEYS.topologyLayers,
  'lab-status:wifi-grid-open': STORAGE_KEYS.wifiGridOpen,
}

export function migrateStorage(storage: Storage | undefined = globalThis.localStorage): void {
  try {
    for (const [legacy, key] of Object.entries(LEGACY_KEYS)) {
      const value = storage?.getItem(legacy)
      if (value === null || value === undefined) continue
      if (storage?.getItem(key) === null) storage.setItem(key, value)
      storage?.removeItem(legacy)
    }
  } catch {
    /* storage blocked */
  }
}

export function readStored(key: string, storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): string | null {
  try {
    return storage?.getItem(key) ?? null
  } catch {
    return null
  }
}

export function removeStored(key: string, storage: Pick<Storage, 'removeItem'> | undefined = globalThis.localStorage): void {
  try {
    storage?.removeItem(key)
  } catch {
    /* storage blocked */
  }
}

export function writeStored(key: string, value: string, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): void {
  try {
    storage?.setItem(key, value)
  } catch {
    /* not remembered */
  }
}
