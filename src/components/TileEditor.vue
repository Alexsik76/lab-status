<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref } from 'vue'
import { isHttpUrl, isInternetUrl } from '../domain/tiles'
import { t } from '../i18n'
import { findIcon, resolveIcon, TILE_ICONS, tileWidget } from '../presentation/tileIcons'
import type { Tile, TileWidget } from '../types/tiles'
import TileCard from './TileCard.vue'

const props = defineProps<{ tile: Tile; isNew: boolean }>()
const emit = defineEmits<{ save: [tile: Tile]; remove: [id: string]; close: [] }>()

/** Largest side of an uploaded image, in pixels (it is stored inline in the list). */
const UPLOAD_SIZE = 96

type IconMode = 'auto' | 'custom' | string

const draft = reactive({
  name: props.tile.name,
  url: props.tile.url,
  publicUrl: props.tile.publicUrl ?? '',
  check: props.tile.check,
  public: props.tile.public,
  pinned: props.tile.pinned,
  widget: (props.tile.widget ?? 'auto') as TileWidget | 'auto',
})
const initialIcon = props.tile.icon
const isCustom = (v: string | null) => !!v && (v.startsWith('data:') || /^https?:\/\//i.test(v))
const iconMode = ref<IconMode>(initialIcon === null ? 'auto' : isCustom(initialIcon) ? 'custom' : initialIcon)
const customIcon = ref(isCustom(initialIcon) ? initialIcon! : '')
const uploadError = ref<string | null>(null)
const confirmRemove = ref(false)
const touched = ref(false)

const icon = computed<string | null>(() => {
  if (iconMode.value === 'auto') return null
  if (iconMode.value === 'custom') return customIcon.value.trim() || null
  return iconMode.value
})

const nameError = computed(() => (draft.name.trim() ? null : t().tiles.editor.nameError))
const urlError = computed(() => (isHttpUrl(draft.url) ? null : t().tiles.editor.urlError))
const publicUrlError = computed(() =>
  draft.publicUrl.trim() && !isInternetUrl(draft.publicUrl) ? t().tiles.editor.publicUrlError : null,
)
const customError = computed(() =>
  iconMode.value === 'custom' && customIcon.value && !isCustom(customIcon.value.trim())
    ? t().tiles.editor.iconUrlError
    : null,
)
const valid = computed(() => !nameError.value && !urlError.value && !publicUrlError.value && !customError.value)

const result = computed<Tile>(() => ({
  ...props.tile,
  name: draft.name.trim(),
  url: draft.url.trim(),
  publicUrl: draft.publicUrl.trim() || null,
  icon: icon.value,
  check: draft.check,
  public: draft.public,
  pinned: draft.pinned,
  widget: draft.widget === 'auto' ? null : draft.widget,
}))

const autoLabel = computed(() => {
  const found = findIcon(draft.name, draft.url)
  return t().tiles.editor.autoIcon(found ? found.label : null)
})
const autoWidget = computed(() => {
  const w = tileWidget({ ...result.value, widget: null })
  return t().tiles.editor.autoWidget(w ? t().tiles.editor.widgets[w] : null)
})

const preview = computed(() => ({
  icon: resolveIcon(result.value),
  view: {
    dot: draft.check ? ('up' as const) : null,
    down: false,
    text: '',
    spark: null,
    title: '',
  },
}))

async function onUpload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  uploadError.value = null
  try {
    customIcon.value = await scaleImage(file)
    iconMode.value = 'custom'
  } catch {
    uploadError.value = t().tiles.editor.uploadError
  }
}

/** The image scaled to fit UPLOAD_SIZE (never enlarged), as a PNG data URL; SVG kept as is when small. */
async function scaleImage(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
  if (file.type === 'image/svg+xml' && dataUrl.length < 64 * 1024) return dataUrl
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = dataUrl
  })
  const scale = Math.min(1, UPLOAD_SIZE / Math.max(image.naturalWidth || 1, image.naturalHeight || 1))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no canvas')
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/png')
}

function submit() {
  touched.value = true
  if (valid.value) emit('save', result.value)
}

function onRemove() {
  if (!confirmRemove.value) {
    confirmRemove.value = true
    return
  }
  emit('remove', props.tile.id)
}

const nameInput = ref<HTMLInputElement | null>(null)
onMounted(() => nextTick(() => nameInput.value?.focus()))
</script>

<template>
  <div class="editor-backdrop" @mousedown.self="emit('close')">
    <form
      class="editor"
      role="dialog"
      aria-modal="true"
      :aria-label="isNew ? t().tiles.editor.newTile : t().tiles.editor.tile"
      @submit.prevent="submit"
      @keydown.esc.prevent="emit('close')"
    >
      <h2 class="editor-title">{{ isNew ? t().tiles.editor.newTile : t().tiles.editor.tile }}</h2>

      <div class="editor-preview">
        <TileCard :name="draft.name || t().tiles.editor.namePlaceholder" :icon="preview.icon" :view="preview.view" />
      </div>

      <label class="field">
        <span class="field-label">{{ t().tiles.editor.name }}</span>
        <input ref="nameInput" v-model="draft.name" maxlength="80" autocomplete="off" />
        <span v-if="touched && nameError" class="field-error">{{ nameError }}</span>
      </label>

      <label class="field">
        <span class="field-label">{{ t().tiles.editor.url }}</span>
        <input v-model="draft.url" type="url" placeholder="https://" autocomplete="off" />
        <span v-if="touched && urlError" class="field-error">{{ urlError }}</span>
      </label>

      <label class="field">
        <span class="field-label">{{ t().tiles.editor.publicUrl }}</span>
        <input v-model="draft.publicUrl" type="url" placeholder="https://" autocomplete="off" />
        <span v-if="publicUrlError" class="field-error">{{ publicUrlError }}</span>
        <span v-else class="field-hint">{{ t().tiles.editor.publicUrlHint }}</span>
      </label>

      <div class="field">
        <label class="field-label" for="tile-icon">{{ t().tiles.editor.icon }}</label>
        <select id="tile-icon" v-model="iconMode">
          <option value="auto">{{ autoLabel }}</option>
          <option v-for="entry in TILE_ICONS" :key="entry.slug" :value="entry.slug">{{ entry.label }}</option>
          <option value="custom">{{ t().tiles.editor.customIcon }}</option>
        </select>
        <div v-if="iconMode === 'custom'" class="custom-icon">
          <input
            v-if="!customIcon.startsWith('data:')"
            v-model="customIcon"
            :placeholder="t().tiles.editor.iconUrlPlaceholder"
            autocomplete="off"
          />
          <span v-else class="uploaded">{{ t().tiles.editor.uploaded }}</span>
          <label class="btn">
            {{ t().tiles.editor.upload }}
            <input type="file" accept="image/*" class="sr-only" @change="onUpload" />
          </label>
          <button v-if="customIcon" type="button" class="btn" @click="customIcon = ''">{{ t().tiles.editor.removeIcon }}</button>
        </div>
        <span v-if="customError" class="field-error">{{ customError }}</span>
        <span v-if="uploadError" class="field-error">{{ uploadError }}</span>
      </div>

      <div class="field">
        <label class="field-label" for="tile-widget">{{ t().tiles.editor.widget }}</label>
        <select id="tile-widget" v-model="draft.widget">
          <option value="auto">{{ autoWidget }}</option>
          <option value="none">{{ t().tiles.editor.widgetNone }}</option>
          <option v-for="(label, key) in t().tiles.editor.widgets" :key="key" :value="key">{{ label }}</option>
        </select>
      </div>

      <label class="check">
        <input v-model="draft.check" type="checkbox" />
        <span>{{ t().tiles.editor.check }}</span>
      </label>
      <label class="check">
        <input v-model="draft.public" type="checkbox" />
        <span>{{ t().tiles.editor.public }}</span>
      </label>
      <label class="check">
        <input v-model="draft.pinned" type="checkbox" />
        <span>{{ t().tiles.editor.pin }}</span>
      </label>

      <div class="editor-actions">
        <button v-if="!isNew" type="button" class="btn btn-danger" @click="onRemove">
          {{ confirmRemove ? t().tiles.editor.confirmRemove : t().tiles.editor.remove }}
        </button>
        <span class="spacer"></span>
        <button type="button" class="btn" @click="emit('close')">{{ t().common.cancel }}</button>
        <button type="submit" class="btn btn-primary" :disabled="touched && !valid">{{ t().tiles.editor.save }}</button>
      </div>
    </form>
  </div>
</template>

<style scoped>
.editor-backdrop {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 8vh var(--space-xl) var(--space-xl);
  background: oklch(0.1 0.005 250 / 0.7);
  overflow-y: auto;
}

.editor {
  width: min(440px, 100%);
  display: flex;
  flex-direction: column;
  gap: var(--space-lg);
  padding: var(--space-xl);
  background: var(--color-bg-tile);
  border: 1px solid var(--color-border-guest);
  border-radius: var(--radius-lg);
  box-shadow: 0 16px 48px var(--color-drag-shadow);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.editor-title {
  margin: 0;
  font-family: var(--font-sans);
  font-size: var(--text-xl);
  font-weight: 600;
  color: var(--color-text-title);
}

.editor-preview {
  width: 214px;
  height: 84px;
  align-self: center;
}

.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
}
.field-label {
  color: var(--color-text-dim);
}
.field-error {
  color: var(--color-notice-err-text);
}
.field-hint {
  color: var(--color-text-dim);
  font-size: var(--text-xs);
}

input:not([type='checkbox']):not([type='file']),
select {
  width: 100%;
  padding: var(--space-xs) var(--space-sm);
  background: var(--color-bg-slot);
  border: 1px solid var(--color-border-guest);
  border-radius: var(--radius-sm);
  color: var(--color-text-primary);
  font: inherit;
}
.custom-icon {
  display: flex;
  gap: var(--space-xs);
  align-items: center;
  flex-wrap: wrap;
}
.custom-icon input {
  flex: 1 1 180px;
}
.uploaded {
  flex: 1 1 180px;
  color: var(--color-text-muted);
}

.check {
  display: flex;
  gap: var(--space-sm);
  align-items: flex-start;
  line-height: 1.4;
}
.check input {
  margin: 1px 0 0;
  accent-color: var(--color-state-up);
}

.editor-actions {
  display: flex;
  gap: var(--space-sm);
  align-items: center;
  margin-top: var(--space-2xs);
}
.spacer {
  flex: 1;
}

.btn {
  display: inline-flex;
  align-items: center;
  background: var(--color-bg-spine);
  border: 1px solid var(--color-border-guest);
  border-radius: var(--radius-sm);
  padding: var(--space-xs) var(--space-lg);
  color: var(--color-text-secondary);
  font: inherit;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}
.btn:hover {
  background: var(--color-bg-hover-dim);
}
.btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.btn-primary {
  color: var(--color-text-host);
  border-color: var(--color-border-btn-hover);
  background: var(--color-bg-hover);
}
.btn-danger {
  color: var(--color-notice-err-text);
  border-color: oklch(0.4 0.1 27);
}
</style>
