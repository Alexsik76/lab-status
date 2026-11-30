import { computed, shallowRef, watch } from 'vue'
import { useDateFormat, useStorage } from '@vueuse/core'
import { parseInventoryResponse } from '../api/netbox'
import { requestRefresh } from '../api/refresh'
import type { Inventory } from '../domain/model'
import type { RawInventory } from '../types/netbox'
import { STORAGE_KEYS } from '../storage'
import { dateLocale, t } from '../i18n'
import type { EventStream } from './useEventStream'
import { usePolledSource } from './usePolledSource'

export const INVENTORY_STORAGE_KEY = STORAGE_KEYS.inventory
export const INVENTORY_SCHEMA_VERSION = 1

export interface StoredInventory {
  version: number
  inventory: Inventory
  timestamp: string
}

export function isValidInventory(raw: unknown): raw is Inventory {
  if (!raw || typeof raw !== 'object') return false
  const inv = raw as Partial<Inventory>
  return Array.isArray(inv.devices) && Array.isArray(inv.vms) && Array.isArray(inv.services)
}

export function isValidStoredInventory(raw: unknown): raw is StoredInventory {
  if (!raw || typeof raw !== 'object') return false
  const item = raw as Partial<StoredInventory>
  return (
    item.version === INVENTORY_SCHEMA_VERSION &&
    typeof item.timestamp === 'string' &&
    isValidInventory(item.inventory)
  )
}

/**
 * NetBox inventory, read by the backend (`inventory` events of the shared stream: the GraphQL
 * `data` object, normalized here). The last successfully loaded inventory is cached in local
 * storage: on open it is rendered immediately and replaced when the fresh one arrives; while
 * the backend cannot reach NetBox (or the stream is down), the stored tree is kept.
 * `updatedAt` is the backend's time of the last successful NetBox read.
 */
export function useInventory(stream?: EventStream) {
  const stored = useStorage<StoredInventory | null>(
    INVENTORY_STORAGE_KEY,
    null,
    undefined,
    {
      serializer: {
        read: (raw: string) => {
          try {
            const parsed = JSON.parse(raw)
            return isValidStoredInventory(parsed) ? parsed : null
          } catch {
            return null
          }
        },
        write: (val: StoredInventory | null) => JSON.stringify(val),
      },
      onError: () => {},
    },
  )

  const initial = isValidStoredInventory(stored.value) ? stored.value : null
  const source = usePolledSource('inventory', (data) => parseInventoryResponse({ data: data as Partial<RawInventory> }), {
    stream,
    initial: initial?.inventory ?? null,
    failure: () => t().sources.inventory,
    keepDataOffline: true,
  })
  const updatedAt = shallowRef<Date | null>(initial ? new Date(initial.timestamp) : null)

  const persist = () => {
    if (!source.data.value) return
    stored.value = {
      version: INVENTORY_SCHEMA_VERSION,
      inventory: source.data.value,
      timestamp: (updatedAt.value ?? new Date()).toISOString(),
    }
  }

  watch(
    source.status,
    (status) => {
      // Only a new time is stored: a status that repeats it (or only changes the state or
      // the error) leaves the stored inventory as it is.
      if (!status?.updatedAt || !source.data.value) return
      const at = new Date(status.updatedAt)
      if (at.getTime() === updatedAt.value?.getTime()) return
      updatedAt.value = at
      persist()
    },
    { flush: 'sync' },
  )
  watch(
    source.data,
    () => {
      // A new subscriber gets the status before the data: its time belongs to this data.
      const at = source.status.value?.updatedAt
      updatedAt.value = at ? new Date(at) : new Date()
      persist()
    },
    { flush: 'sync' },
  )

  const inventoryTimeText = useDateFormat(() => updatedAt.value ?? undefined, 'ddd D MMM YYYY · HH:mm:ss', { locales: dateLocale })

  return {
    data: source.data,
    isLoading: computed(() => !source.data.value && !source.errorMessage.value),
    updatedAt: computed(() => updatedAt.value),
    inventoryTimeText,
    errorMessage: source.errorMessage,
    status: source.status,
    /** The backend re-reads NetBox at once; the result arrives over the stream. */
    refresh: () => requestRefresh(),
  }
}
