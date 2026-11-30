<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { letterIcon, type ResolvedIcon } from '../presentation/tileIcons'
import type { TileView } from '../presentation/tileLive'

const props = defineProps<{
  name: string
  icon: ResolvedIcon
  view: TileView
}>()

/** The letter shown without a usable image. */
const letter = computed(() => (props.icon.kind === 'letter' ? props.icon : (letterIcon(props.name) as { letter: string; hue: number })))

/** An image that fails to load (a dead icon URL) falls back to the letter. */
const broken = ref(false)
watch(
  () => (props.icon.kind === 'image' ? props.icon.src : ''),
  () => {
    broken.value = false
  },
)
</script>

<template>
  <span class="tile-body" :class="{ 'is-down': view.down }">
    <span v-if="view.dot" class="tile-dot" :class="`dot-${view.dot}`" aria-hidden="true"></span>
    <img
      v-if="icon.kind === 'image' && !broken"
      class="tile-logo"
      :class="{ 'is-inverted': icon.invert }"
      :src="icon.src"
      alt=""
      draggable="false"
      loading="lazy"
      @error="broken = true"
    />
    <span
      v-else
      class="tile-letter"
      :style="{ background: `oklch(0.5 0.13 ${letter.hue})` }"
      aria-hidden="true"
    >{{ letter.letter }}</span>
    <span class="tile-text">
      <span class="tile-name">{{ name }}</span>
      <span v-if="view.text || view.spark" class="tile-sub">
        <span class="tile-sub-text">{{ view.text }}</span>
        <svg v-if="view.spark" class="tile-spark" width="54" height="16" viewBox="0 0 54 16" aria-hidden="true">
          <path :d="view.spark.line" class="spark-line" />
        </svg>
      </span>
      <span v-if="view.extra" class="tile-sub tile-extra">{{ view.extra }}</span>
    </span>
  </span>
</template>

<style scoped>
.tile-body {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  height: 100%;
  padding: 0 12px 0 14px;
  background: var(--color-bg-tile);
  border: 1px solid var(--color-border-tile);
  border-radius: var(--radius-lg);
  overflow: hidden;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}
.tile-body.is-down {
  background: var(--color-bg-guest-down);
  border-color: oklch(0.4 0.1 27);
}

.tile-dot {
  position: absolute;
  top: 9px;
  right: 9px;
  width: 7px;
  height: 7px;
  border-radius: var(--radius-pill);
  box-sizing: border-box;
}
.dot-up {
  background: var(--color-state-up);
  box-shadow: 0 0 0 3px oklch(0.78 0.14 155 / 0.15);
}
.dot-down {
  background: var(--color-state-down);
  box-shadow: 0 0 0 3px oklch(0.62 0.22 27 / 0.2);
}
.dot-unknown {
  border: 1.5px dashed var(--color-state-unknown-dot);
}

.tile-logo,
.tile-letter {
  flex: none;
  width: 42px;
  height: 42px;
}
.tile-logo {
  display: block;
  object-fit: contain;
  user-select: none;
}
.tile-logo.is-inverted {
  filter: invert(1) hue-rotate(180deg);
}
.tile-letter {
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 22%;
  font-family: var(--font-sans);
  font-size: 21px;
  font-weight: 700;
  color: var(--color-text-white);
}

.tile-text {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
  flex: 1;
}
.tile-name {
  font-family: var(--font-sans);
  font-size: 14px;
  font-weight: 600;
  color: var(--color-text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tile-sub {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: -0.02em;
  color: var(--color-text-muted);
  white-space: nowrap;
}
.tile-sub-text {
  overflow: hidden;
  text-overflow: ellipsis;
}
.is-down .tile-sub {
  color: oklch(0.8 0.1 27);
}
.tile-extra {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  margin-top: -2px;
}
.tile-spark {
  flex: none;
}
.spark-line {
  fill: none;
  stroke: var(--color-spark-cpu);
  stroke-width: 1.4;
}
</style>
