<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { letterIcon, type ResolvedIcon } from '../presentation/tileIcons'
import type { TileView } from '../presentation/tileLive'
import type { TileGlobe } from '../presentation/tileTarget'

const props = defineProps<{
  name: string
  icon: ResolvedIcon
  view: TileView
  /**
   * A published service: a globe, 1.5 times the dot, in the dot's place. `own` (checked by
   * home): light blue, red when it does not answer, grey when unknown; `foreign`: dim blue.
   */
  globe?: TileGlobe
  /** Changes with every round of checks: an `own` globe that answers glows once. */
  pulse?: string | null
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
    <svg
      v-if="globe"
      :key="globe === 'own' && view.dot === 'up' ? pulse ?? '' : ''"
      class="tile-globe"
      :class="[`globe-${globe}`, view.dot ? `globe-${view.dot}` : null, { 'is-pulse': globe === 'own' && view.dot === 'up' && !!pulse }]"
      width="11"
      height="11"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6.3" />
      <ellipse cx="8" cy="8" rx="2.8" ry="6.3" />
      <path d="M1.7 8h12.6M2.6 4.8h10.8M2.6 11.2h10.8" />
    </svg>
    <span v-else-if="view.dot" class="tile-dot state-dot" :class="`dot-${view.dot}`" aria-hidden="true"></span>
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
      <span class="tile-name truncate">{{ name }}</span>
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
  gap: var(--space-lg);
  width: 100%;
  height: 100%;
  padding: 0 var(--space-lg) 0 var(--space-xl);
  /* Dark stone with a fine grain, in a dark cut line with a glint (styles/raised.css). */
  background: var(--stone-grain) var(--color-stone);
  border: 1px solid var(--color-stone-edge);
  border-radius: var(--radius-tile);
  box-shadow: 1px 1px 0 color-mix(in oklch, var(--color-relief-light), transparent 55%);
  overflow: hidden;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}
.tile-body.is-down {
  background-color: var(--color-bg-guest-down);
  border-color: oklch(0.4 0.1 27);
}

.tile-dot {
  position: absolute;
  top: 9px;
  right: 9px;
}
.tile-globe {
  position: absolute;
  top: 7px;
  right: 7px;
  color: oklch(0.8 0.1 235);
}
.tile-globe.globe-foreign {
  opacity: 0.45;
}
.tile-globe.globe-down {
  color: var(--color-state-down);
}
.tile-globe.globe-unknown {
  color: var(--color-text-dim);
}
/* One soft glow when a round of checks has just confirmed the address. */
.tile-globe.is-pulse {
  animation: globe-pulse 1.2s ease-out 1;
}
@keyframes globe-pulse {
  0% {
    filter: drop-shadow(0 0 0 oklch(0.8 0.1 235 / 0));
  }
  35% {
    filter: drop-shadow(0 0 3px oklch(0.8 0.1 235)) drop-shadow(0 0 6px oklch(0.8 0.1 235 / 0.7));
  }
  100% {
    filter: drop-shadow(0 0 0 oklch(0.8 0.1 235 / 0));
  }
}
@media (prefers-reduced-motion: reduce) {
  .tile-globe.is-pulse {
    animation: none;
  }
}
.dot-up {
  box-shadow: 0 0 0 3px oklch(0.78 0.14 155 / 0.15);
}
.dot-down {
  box-shadow: 0 0 0 3px oklch(0.62 0.22 27 / 0.2);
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
  font-size: var(--text-display-sm);
  font-weight: 700;
  color: var(--color-text-white);
}

.tile-text {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  min-width: 0;
  flex: 1;
}
.tile-name {
  font-family: var(--font-sans);
  font-size: var(--text-lg);
  font-weight: 600;
  color: var(--color-text-primary);
}
.tile-sub {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
  min-width: 0;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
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
