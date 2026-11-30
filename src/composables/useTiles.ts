import { computed, onScopeDispose, readonly, ref, shallowRef } from 'vue'
import { saveTiles, sendTileClick, TilesConflictError, TilesSaveError } from '../api/tiles'
import type { SourceStatus } from '../types/stream'
import type { Tile, TileChecks, TilesDocument, TilesEvent, TilesStorageReason } from '../types/tiles'
import { useEventStream, type EventStream } from './useEventStream'
import { t } from '../i18n'

/** Why a save failed: a storage reason, or one of the save's own. */
type SaveErrorKey = TilesStorageReason | 'conflict' | 'invalid' | 'network'

function saveErrorText(key: SaveErrorKey): string {
  const m = t().tiles
  return key === 'conflict' || key === 'invalid' || key === 'network' ? m.save[key] : m.storage[key] ?? m.storage.write_failed
}

/**
 * The Home page's tiles: the list and the reachability checks from the `tiles` events of the
 * shared stream, saved with `PUT /api/tiles`. Saves are optimistic and run one at a time,
 * each from the revision the previous one produced; a refused save brings back the server's list.
 */
export function useTiles(stream: EventStream = useEventStream()) {
  const server = shallowRef<TilesDocument | null>(null)
  /** The list as edited, ahead of the server while saves are in flight. */
  const pending = shallowRef<Tile[] | null>(null)
  const checks = shallowRef<TileChecks>({})
  const status = shallowRef<SourceStatus | null>(null)
  /** The key, so the text follows the interface language. */
  const saveErrorKey = ref<SaveErrorKey | null>(null)
  let queue: Promise<void> = Promise.resolve()
  let inFlight = 0
  /** Moves on when a save is refused: saves queued after it were built on the refused list. */
  let generation = 0

  onScopeDispose(
    stream.on<TilesEvent>('tiles', (event) => {
      if (event.type === 'status') status.value = event
      else if (event.type === 'checks') checks.value = event.checks ?? {}
      else if (event.type === 'data' && event.data && Array.isArray(event.data.tiles)) {
        if (!server.value || event.data.revision >= server.value.revision || inFlight === 0) server.value = event.data
      }
    }),
  )

  const tiles = computed<Tile[]>(() => pending.value ?? server.value?.tiles ?? [])

  function save(next: Tile[]): Promise<void> {
    pending.value = next
    saveErrorKey.value = null
    inFlight += 1
    const gen = generation
    queue = queue.then(async () => {
      const base = server.value
      try {
        if (gen !== generation) return
        if (!base) throw new TilesSaveError('network')
        const saved = await saveTiles(base.revision, next)
        if (!server.value || saved.revision >= server.value.revision) server.value = saved
      } catch (err) {
        if (err instanceof TilesConflictError) {
          server.value = err.current
          saveErrorKey.value = 'conflict'
        } else if (err instanceof TilesSaveError) {
          saveErrorKey.value = err.reason
        } else {
          saveErrorKey.value = 'network'
        }
        generation += 1
        pending.value = null
      } finally {
        inFlight -= 1
        if (inFlight === 0) pending.value = null
      }
    })
    return queue
  }

  return {
    document: readonly(server),
    tiles,
    checks: readonly(checks),
    status: readonly(status),
    loaded: computed(() => server.value !== null),
    writable: computed(() => server.value?.storage.writable ?? false),
    storageMessage: computed(() => {
      const reason = server.value?.storage.reason
      if (!reason) return null
      return t().tiles.storage[reason] ?? t().tiles.storage.not_configured
    }),
    saveError: computed(() => (saveErrorKey.value ? saveErrorText(saveErrorKey.value) : null)),
    dismissError: () => {
      saveErrorKey.value = null
    },
    save,
    countClick: sendTileClick,
  }
}
