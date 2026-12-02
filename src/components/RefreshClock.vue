<script setup lang="ts">
import { useDateFormat } from '@vueuse/core'
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import type { SourceName, SourceStatuses } from '../composables/useSourceStatuses'
import { SOURCE_NAMES } from '../composables/useSourceStatuses'
import type { StreamState } from '../composables/useEventStream'
import { ageSeconds, bitCount, CLOCK_RED, clockColor, formatAge, rgb, toBits } from '../presentation/clock'
import { dateLocale, t } from '../i18n'

/**
 * The header's refresh block: one button, the binary clock on top and the local time of the
 * last inventory update (HH:MM:SS) below; as tall as the Hosts | ARP switch.
 *
 * The clock is the age in whole seconds of the NetBox inventory (what Refresh re-reads),
 * counting up, one diamond per bit, most significant left. The colour of the lit bits goes
 * green -> yellow -> orange-red over the inventory period; any source in error turns them
 * orange-red. It ticks once per second and stops while the stream is paused. The tooltip
 * starts with the full date and time, then one line per source.
 *
 * A click resets the clock at once: the age counts from the moment of the request, not from
 * the answer (the fresh inventory, arriving over the stream, takes over when it is newer). The
 * button is not dimmed while the request is sent; a click meanwhile is ignored.
 */
const props = defineProps<{
  statuses: Readonly<SourceStatuses>
  streamState: StreamState
  refreshing?: boolean
  /** The inventory's time as the page knows it (also from local storage, before the stream). */
  updatedAt?: Date | null
}>()
const emit = defineEmits<{ refresh: [] }>()

const DEFAULT_PERIOD_S = 300
const STREAMING: ReadonlySet<SourceName> = new Set(['containers', 'arp'])

const now = ref(Date.now())
/** When Refresh was last clicked (ms); the clock counts from it until newer data arrives. */
const requestedAt = ref<number | null>(null)

function onClick() {
  if (props.refreshing) return
  now.value = Date.now()
  requestedAt.value = now.value
  emit('refresh')
}
const paused = computed(() => props.streamState === 'paused')
let timer: ReturnType<typeof setInterval> | null = null

onMounted(() => {
  timer = setInterval(() => {
    if (!paused.value) now.value = Date.now()
  }, 1000)
})
onBeforeUnmount(() => {
  if (timer !== null) clearInterval(timer)
})
watch(paused, (isPaused) => {
  if (!isPaused) now.value = Date.now()
})

const inventory = computed(() => props.statuses.inventory)
const periodS = computed(() => inventory.value?.periodS || DEFAULT_PERIOD_S)
/** The inventory's own time, or the last click when that is newer. */
const counted = computed<Date | null>(() => {
  const at = inventory.value?.updatedAt ? Date.parse(inventory.value.updatedAt) : Number.NaN
  const clicked = requestedAt.value
  if (clicked !== null && !(at >= clicked)) return new Date(clicked)
  return Number.isNaN(at) ? null : new Date(at)
})
const age = computed(() => ageSeconds(counted.value, now.value))
const bits = computed(() => toBits(age.value ?? 0, bitCount(periodS.value)))
const anyError = computed(() => SOURCE_NAMES.some((name) => props.statuses[name]?.state === 'error'))
const color = computed(() =>
  rgb(anyError.value ? CLOCK_RED : clockColor((age.value ?? 0) / periodS.value)),
)
/** The counted time (the inventory's own, or the last click), else the page's stored one. */
const updated = computed<Date | null>(() => counted.value ?? props.updatedAt ?? null)
const time = useDateFormat(() => updated.value ?? undefined, 'HH:mm:ss')
const fullTime = useDateFormat(() => updated.value ?? undefined, 'ddd D MMM YYYY · HH:mm:ss', { locales: dateLocale })
const label = computed(() => {
  if (age.value === null) return t().clock.ageUnknown
  return t().clock.age(age.value, updated.value ? time.value : null)
})

const lines = computed(() =>
  SOURCE_NAMES.map((name) => {
    const status = props.statuses[name]
    let text: string
    if (!status) text = t().clock.noData
    else if (STREAMING.has(name)) text = paused.value ? t().clock.paused : status.state === 'live' ? t().clock.live : status.state
    else {
      const seconds = ageSeconds(status.updatedAt, now.value)
      text = seconds === null ? status.state : formatAge(seconds)
    }
    return { name, label: t().clock.sources[name], text, error: status?.error ?? null }
  }),
)

/*
 * One inline SVG, drawn 1:1 so the outlines stay crisp: a diamond per bit (half-diagonal 3 px,
 * centres 7 px apart, most significant left), vertically centred in a 12 px tall box, with a
 * 0.5 px margin so no outline is clipped.
 */
const HALF = 3
const STEP = 7
const BOX_HEIGHT = 12
const MARGIN = 0.5
const geometry = computed(() => {
  const inner = 2 * HALF + STEP * (bits.value.length - 1)
  const width = inner + 2 * MARGIN
  const height = BOX_HEIGHT + 2 * MARGIN
  return { width, height, viewBox: `${-MARGIN} ${-MARGIN} ${width} ${height}` }
})
function diamond(i: number): string {
  const cx = HALF + STEP * i
  const cy = BOX_HEIGHT / 2
  return `${cx},${cy - HALF} ${cx + HALF},${cy} ${cx},${cy + HALF} ${cx - HALF},${cy}`
}

const tipId = useId()
</script>

<template>
  <span class="refresh-clock">
    <button
      type="button"
      class="refresh-btn"
      :class="{ 'has-error': anyError }"
      :aria-busy="refreshing ? 'true' : 'false'"
      :aria-label="label"
      :aria-describedby="tipId"
      :style="{ '--bit-color': color }"
      @click="onClick"
    >
      <svg
        class="bits"
        :width="geometry.width"
        :height="geometry.height"
        :viewBox="geometry.viewBox"
        aria-hidden="true"
        focusable="false"
      >
        <polygon
          v-for="(lit, i) in bits"
          :key="i"
          class="bit"
          :class="{ lit }"
          :points="diamond(i)"
          :fill="lit ? color : 'none'"
          :stroke="lit ? color : undefined"
          :data-bit="bits.length - 1 - i"
        />
      </svg>
      <span class="updated-time">{{ updated ? time : '--:--:--' }}</span>
    </button>
    <span :id="tipId" class="tip" role="tooltip">
      <span class="tip-when">{{ updated ? fullTime : t().clock.notLoaded }}</span>
      <span v-for="line in lines" :key="line.name" class="tip-line" :data-source="line.name">
        <span class="tip-name">{{ line.label }}</span> {{ line.text }}<template v-if="line.error"> · {{ line.error }}</template>
      </span>
    </span>
  </span>
</template>

<style scoped>
.refresh-clock {
  position: relative;
  display: inline-flex;
}

.refresh-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-2xs);
  box-sizing: border-box;
  height: var(--header-control-height);
  padding: 0 var(--space-md);
  background: var(--color-bg-slot);
  border: 1px solid var(--color-border-guest);
  border-radius: var(--radius-md);
  cursor: pointer;
  transition: background-color 0.18s ease;
}
.refresh-btn:hover {
  background: var(--color-bg-control-hover);
}

.updated-time {
  display: block;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  line-height: 11px;
  letter-spacing: 0.02em;
  color: var(--color-text-dim);
  font-variant-numeric: tabular-nums;
}

.bits {
  display: block;
  flex: none;
}
.bit {
  stroke-width: 0.9;
  stroke-linejoin: miter;
  transition: fill 0.3s ease, stroke 0.3s ease;
}
.bit:not(.lit) {
  stroke: var(--color-state-ring);
}

.tip {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 10;
  display: flex;
  flex-direction: column;
  gap: var(--space-3xs);
  width: max-content;
  max-width: 360px;
  padding: var(--space-xs) var(--space-sm);
  border: 1px solid var(--color-border-btn-hover);
  border-radius: var(--radius-sm);
  background: var(--color-bg-spine);
  box-shadow: 0 4px 14px oklch(0 0 0 / 0.35);
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  line-height: 1.4;
  text-align: left;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.15s ease;
}
.refresh-clock:hover .tip,
.refresh-clock:focus-within .tip {
  opacity: 1;
}
.tip-name,
.tip-when {
  color: var(--color-text-title);
}
.tip-when {
  margin-bottom: var(--space-3xs);
}
</style>
