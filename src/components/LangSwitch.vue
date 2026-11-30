<script setup lang="ts">
/**
 * The interface language, "укр · eng": the same switch as the view switch (click, drag or
 * keyboard; see SlideSwitch). The choice is kept in this browser (see src/i18n).
 */
import { computed } from 'vue'
import { lang, setLang, t } from '../i18n'
import SlideSwitch from './SlideSwitch.vue'

const labels = computed(() => [t().lang.names.uk, t().lang.names.en] as const)
const other = computed(() => (lang.value === 'uk' ? 'en' : 'uk'))
</script>

<template>
  <SlideSwitch
    class="lang-switch"
    :labels="labels"
    :on="lang === 'en'"
    :width="104"
    :label="t().lang.label"
    :title="t().lang.switchTo[other]"
    @toggle="setLang(other)"
  />
</template>
