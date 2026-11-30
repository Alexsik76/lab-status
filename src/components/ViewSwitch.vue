<script setup lang="ts">
/**
 * One switch between the two views, in the same place on both pages: a short track
 * "public · lab (in the interface language)" with a thumb on the current view. The thumb is dragged to the other end (mouse,
 * pen or touch); letting go past the middle opens the other view, earlier it springs back.
 * Keyboard: Tab to it, then Space, Enter or an arrow key. A plain click does nothing, so a stray
 * tap on a phone does not leave the page.
 */
import { computed, ref } from 'vue'
import { t } from '../i18n'

const props = defineProps<{
  /** The view this page is. */
  current: 'public' | 'lab'
  /** The other view's address. */
  href: string
}>()
const emit = defineEmits<{ go: [href: string] }>()

const track = ref<HTMLElement | null>(null)
/** Thumb offset while dragging, 0 (public end) .. 1 (lab end); null when not dragging. */
const drag = ref<number | null>(null)
let startX = 0
let travel = 1

const atLab = computed(() => props.current === 'lab')
const position = computed(() => drag.value ?? (atLab.value ? 1 : 0))
const target = computed<'public' | 'lab'>(() => (atLab.value ? 'public' : 'lab'))

function down(event: PointerEvent): void {
  if (!track.value) return
  const box = track.value.getBoundingClientRect()
  travel = Math.max(box.width / 2 - 2, 1)
  startX = event.clientX
  drag.value = atLab.value ? 1 : 0
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
}

function move(event: PointerEvent): void {
  if (drag.value === null) return
  const base = atLab.value ? 1 : 0
  drag.value = Math.min(1, Math.max(0, base + (event.clientX - startX) / travel))
}

function up(): void {
  if (drag.value === null) return
  const crossed = atLab.value ? drag.value < 0.5 : drag.value > 0.5
  if (crossed) {
    drag.value = atLab.value ? 0 : 1
    emit('go', props.href)
  } else {
    drag.value = null
  }
}

function key(event: KeyboardEvent): void {
  if ([' ', 'Enter', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
    event.preventDefault()
    drag.value = atLab.value ? 0 : 1
    emit('go', props.href)
  }
}
</script>

<template>
  <div
    ref="track"
    class="view-switch"
    :class="{ dragging: drag !== null }"
    role="switch"
    tabindex="0"
    :aria-checked="atLab"
    :aria-label="t().view.aria(t().view.labels[current], t().view.labels[target])"
    :title="t().view.title(t().view.labels[target])"
    @keydown="key"
  >
    <span class="label" :class="{ on: position < 0.5 }">{{ t().view.labels.public }}</span>
    <span class="label" :class="{ on: position >= 0.5 }">{{ t().view.labels.lab }}</span>
    <span
      class="thumb"
      :style="{ transform: `translateX(calc(${position} * (100% + 2px)))` }"
      @pointerdown="down"
      @pointermove="move"
      @pointerup="up"
      @pointercancel="up"
    >
      <span class="grip" aria-hidden="true"></span>
    </span>
  </div>
</template>

<style scoped>
.view-switch {
  position: relative;
  display: inline-grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px;
  align-self: center;
  box-sizing: border-box;
  width: var(--view-switch-width);
  height: var(--view-switch-height);
  padding: 2px;
  border: 1px solid var(--color-border-guest);
  border-radius: var(--radius-md);
  background: var(--color-bg-slot);
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.04em;
  user-select: none;
  touch-action: none;
}
.view-switch:focus-visible {
  outline: 1px solid var(--color-border-btn-hover);
  outline-offset: 2px;
}

.label {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-text-muted);
  pointer-events: none;
  transition: color 0.15s;
}
/* Room for the grip at the thumb's outer edge. */
.label:first-of-type {
  padding-right: 8px;
}
.label:nth-of-type(2) {
  padding-left: 8px;
}
.label.on {
  color: var(--color-text-host);
}

.thumb {
  position: absolute;
  top: 2px;
  bottom: 2px;
  left: 2px;
  width: calc((100% - 6px) / 2);
  border-radius: var(--radius-sm);
  background: var(--color-bg-hover);
  box-shadow: inset 0 0 0 1px var(--color-border-btn-hover);
  cursor: grab;
  transition: transform 0.22s cubic-bezier(0.3, 0.7, 0.3, 1);
}
.dragging .thumb {
  cursor: grabbing;
  transition: none;
}

/* Two short ridges at the thumb's outer edge: a hint that it can be dragged. */
.grip {
  position: absolute;
  top: 50%;
  right: 4px;
  width: 3px;
  height: 8px;
  transform: translateY(-50%);
  border-left: 1px solid var(--color-text-muted);
  border-right: 1px solid var(--color-text-muted);
  opacity: 0.7;
}
.view-switch[aria-checked='true'] .grip {
  right: auto;
  left: 4px;
}
</style>
