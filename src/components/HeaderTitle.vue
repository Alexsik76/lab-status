<script setup lang="ts">
import { useLongPress } from '../composables/useLongPress'

/** `holdable`: a long press on the title emits `hold` (the public page's check of the tunnel). */
const props = defineProps<{ summary: string | null; holdable?: boolean }>()
const emit = defineEmits<{ hold: [] }>()
const press = useLongPress(() => {
  if (props.holdable) emit('hold')
})
</script>

<template>
  <span v-if="holdable" class="homelab-title is-holdable" v-on="press">homelab</span>
  <span v-else class="homelab-title">homelab</span>
  <!-- A fixed slot: the counts after it stay put when the switch appears or hides. -->
  <span class="view-slot"><slot></slot></span>
  <span v-if="summary" class="homelab-counts">{{ summary }}</span>
</template>

<style scoped>
.homelab-title {
  font-family: var(--font-sans);
  font-size: var(--text-xl);
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--color-text-title);
}

/* No text selection, callout or zoom on a long touch: the press is the gesture. */
.homelab-title.is-holdable {
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  touch-action: manipulation;
}

/* Holds the view switch, or keeps its place when the switch is not shown. */
.view-slot {
  display: inline-flex;
  flex: none;
  align-self: center;
  width: 160px;
  height: 24px;
}

.homelab-counts {
  color: var(--color-text-muted);
  font-size: var(--text-sm);
}
</style>
