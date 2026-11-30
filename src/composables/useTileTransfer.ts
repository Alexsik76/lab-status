import { ref, toValue, type MaybeRefOrGetter } from 'vue'
import { exportDocument, exportFileName, ImportError, parseImport } from '../domain/tiles'
import { t } from '../i18n'
import type { Tile } from '../types/tiles'

export function useTileTransfer(options: {
  tiles: MaybeRefOrGetter<readonly Tile[]>
  columns: MaybeRefOrGetter<number>
  save(tiles: Tile[]): void
}) {
  function exportTiles() {
    const blob = new Blob([JSON.stringify(exportDocument(toValue(options.tiles)), null, 1)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = exportFileName()
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const importInput = ref<HTMLInputElement | null>(null)
  const importPlan = ref<{ tiles: Tile[]; skipped: number; file: string } | null>(null)
  const importError = ref<string | null>(null)

  async function onImportFile(event: Event) {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    importError.value = null
    try {
      const result = parseImport(await file.text(), toValue(options.columns))
      if (!result.tiles.length) throw new ImportError(t().tiles.importNoTiles)
      importPlan.value = { ...result, file: file.name }
    } catch (err) {
      importError.value = err instanceof ImportError ? err.message : t().tiles.importUnreadable
    }
  }

  function applyImport() {
    const plan = importPlan.value
    importPlan.value = null
    if (plan) options.save(plan.tiles)
  }

  return { exportTiles, importInput, importPlan, importError, onImportFile, applyImport }
}
