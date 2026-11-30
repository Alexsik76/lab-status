<script setup lang="ts">
/**
 * A two-way switch: a short track with two labels and a thumb on the current one. Used by
 * both header switches (view and language) so they look and behave the same.
 *
 * Changes on a plain click or tap anywhere on the track, on a drag of the thumb past the
 * middle (mouse, pen or touch; a shorter drag springs back), and from the keyboard (Tab to it,
 * then Space, Enter or an arrow key). It only emits `toggle`; the owner changes `on`, or
 * leaves the page, in which case the thumb stays at the far end.
 */
import { computed, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    /** The labels of the two ends, left then right. */
    labels: readonly [string, string]
    /** The thumb is on the right end. */
    on: boolean
    /** The accessible name. */
    label: string
    title?: string
    /** Track width, px. */
    width?: number
  }>(),
  { title: undefined, width: 160 },
)
const emit = defineEmits<{ toggle: [] }>()

/** A pointer moving less than this, px, is a click, not a drag. */
const CLICK_SLOP = 4

const track = ref<HTMLElement | null>(null)
/** Thumb offset while dragging, 0 (left) .. 1 (right); null when not dragging. */
const drag = ref<number | null>(null)
/** Where the thumb went after a toggle, until `on` follows (it never does when the page is left). */
const pending = ref<number | null>(null)
let pointer: number | null = null
let startX = 0
let travel = 1
let moved = false

const base = computed(() => (props.on ? 1 : 0))
const position = computed(() => drag.value ?? pending.value ?? base.value)

watch(
  () => props.on,
  () => {
    pending.value = null
  },
)

function toggle(): void {
  drag.value = null
  pending.value = 1 - base.value
  emit('toggle')
}

function down(event: PointerEvent): void {
  if (pointer !== null || event.button > 0) return
  const box = track.value?.getBoundingClientRect()
  travel = Math.max((box?.width ?? props.width) / 2 - 2, 1)
  pointer = event.pointerId
  startX = event.clientX
  moved = false
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
}

function move(event: PointerEvent): void {
  if (pointer !== event.pointerId) return
  const dx = event.clientX - startX
  if (!moved && Math.abs(dx) < CLICK_SLOP) return
  moved = true
  drag.value = Math.min(1, Math.max(0, base.value + dx / travel))
}

function up(event: PointerEvent): void {
  if (pointer !== event.pointerId) return
  pointer = null
  if (!moved) {
    toggle()
    return
  }
  const at = drag.value ?? base.value
  if (props.on ? at < 0.5 : at > 0.5) toggle()
  else drag.value = null
}

function cancel(event: PointerEvent): void {
  if (pointer !== event.pointerId) return
  pointer = null
  drag.value = null
}

function key(event: KeyboardEvent): void {
  if ([' ', 'Enter', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
    event.preventDefault()
    toggle()
  }
}
</script>

<template>
  <div
    ref="track"
    class="slide-switch"
    :class="{ dragging: drag !== null }"
    :style="{ width: `${width}px` }"
    role="switch"
    tabindex="0"
    :aria-checked="on"
    :aria-label="label"
    :title="title"
    @keydown="key"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="up"
    @pointercancel="cancel"
  >
    <span class="label" :class="{ on: position < 0.5 }">{{ labels[0] }}</span>
    <span class="label" :class="{ on: position >= 0.5 }">{{ labels[1] }}</span>
    <span class="thumb" :class="{ right: position >= 0.5 }" :style="{ transform: `translateX(calc(${position} * (100% + 2px)))` }">
      <span class="grip" aria-hidden="true"></span>
    </span>
  </div>
</template>

<style scoped>
.slide-switch {
  position: relative;
  display: inline-grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px;
  flex: none;
  align-self: center;
  box-sizing: border-box;
  height: 24px;
  padding: 2px;
  border: 1px solid var(--color-border-guest);
  border-radius: var(--radius-md);
  background: var(--color-bg-slot);
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.04em;
  cursor: pointer;
  user-select: none;
  touch-action: none;
}
.slide-switch:focus-visible {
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
.slide-switch:hover .label:not(.on) {
  color: var(--color-text-secondary);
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
.dragging,
.dragging .thumb {
  cursor: grabbing;
}
.dragging .thumb {
  transition: none;
}

/* Two short ridges at the thumb's outer edge: a hint that it can also be dragged. */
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
.thumb.right .grip {
  right: auto;
  left: 4px;
}
</style>
