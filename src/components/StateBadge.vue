<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import type { State } from '../domain/model'
import type { StatusPhase } from '../composables/useStatuses'
import { statusPhaseKey } from '../injection'
import { t } from '../i18n'

const props = withDefaults(
  defineProps<{
    state: State
    /** `dot`: the coloured dot only; the word is the tooltip and is read by screen readers. */
    variant?: 'machine' | 'guest' | 'container' | 'dot'
    blinking?: boolean
  }>(),
  {
    variant: 'machine',
    blinking: false,
  },
)

const phase = inject(statusPhaseKey, ref<StatusPhase>('ready'))

/** `stopped` comes from NetBox; everything else waits for the status service. */
const pending = computed(() => phase.value === 'loading' && props.state === 'unknown')

const label = computed(() => {
  const m = t().state
  if (pending.value) return m.checking
  if (props.state === 'up' || props.state === 'down') return m.machine[props.state]
  return m.labels[props.state]
})

const shown = computed(() => (pending.value ? 'pending' : props.state))

const dotClass = computed(() => {
  const s = shown.value
  if (s === 'down') return props.variant === 'dot' ? 'dot-down' : 'dot-light'
  return s === 'unknown' ? '' : `dot-${s}`
})

const tag = computed(() =>
  props.variant !== 'machine' && props.variant !== 'dot' && (props.state === 'stopped' || props.state === 'down')
    ? t().state.tags[props.state]
    : null,
)
</script>

<template>
  <span
    class="state"
    :class="[`variant-${variant}`, `state-${shown}`]"
    :data-state="shown"
    :title="variant === 'dot' ? label : undefined"
  >
    <span class="state-dot" :class="[dotClass, { blinking }]"></span>
    <span v-if="variant === 'dot'" class="sr-only">{{ label }}</span>
    <span v-else-if="variant === 'machine'" class="status-text">{{ label }}</span>
    <span v-else-if="tag" class="status-tag">{{ tag }}</span>
  </span>
</template>

<style scoped>
.state {
  display: inline-flex;
  align-items: center;
  gap: var(--space-xs);
  flex: none;
  font-family: var(--font-mono);
  font-size: var(--text-2xs);
  font-weight: 600;
  letter-spacing: 0.1em;
  line-height: 1;
  text-transform: uppercase;
}

.variant-machine {
  padding: var(--space-2xs) var(--space-xs);
  border-radius: var(--radius-sm);
  color: var(--color-state-unknown);
}
.variant-machine.state-up {
  color: var(--color-state-up);
}
.variant-machine.state-down {
  color: var(--color-text-white);
  background: var(--color-state-down);
}

.variant-guest {
  --dot-size: 9px;
}
.variant-dot {
  --dot-size: 8px;
  cursor: help;
}

.state-stopped .status-tag {
  color: var(--color-state-stopped);
}
.state-down .status-tag {
  color: var(--color-text-white);
}
</style>
