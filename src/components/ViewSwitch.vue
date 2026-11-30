<script setup lang="ts">
/**
 * The switch between the two views, in the same place on both pages: "public · lab" (in the
 * interface language) with the thumb on this page's view. A click, a drag of the thumb past
 * the middle, or Space / Enter / an arrow key opens the other view (see SlideSwitch).
 */
import { computed } from 'vue'
import { t } from '../i18n'
import SlideSwitch from './SlideSwitch.vue'

const props = defineProps<{
  /** The view this page is. */
  current: 'public' | 'lab'
  /** The other view's address. */
  href: string
}>()
const emit = defineEmits<{ go: [href: string] }>()

const target = computed<'public' | 'lab'>(() => (props.current === 'lab' ? 'public' : 'lab'))
const labels = computed(() => [t().view.labels.public, t().view.labels.lab] as const)
</script>

<template>
  <SlideSwitch
    class="view-switch"
    :labels="labels"
    :on="current === 'lab'"
    :label="t().view.aria(t().view.labels[current], t().view.labels[target])"
    :title="t().view.title(t().view.labels[target])"
    @toggle="emit('go', href)"
  />
</template>
