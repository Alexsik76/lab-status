<script setup lang="ts">
/**
 * The interface language: two small buttons, "укр · eng", in the style of the view switch.
 * The choice is kept in this browser (see src/i18n).
 */
import { lang, LANGS, setLang, t } from '../i18n'
</script>

<template>
  <div class="lang-switch" role="group" :aria-label="t().lang.label">
    <button
      v-for="code in LANGS"
      :key="code"
      type="button"
      class="lang-btn"
      :class="{ 'is-active': lang === code }"
      :aria-pressed="lang === code"
      :lang="code"
      :title="t().lang.switchTo[code]"
      @click="setLang(code)"
    >
      {{ t().lang.names[code] }}
    </button>
  </div>
</template>

<style scoped>
.lang-switch {
  display: inline-flex;
  align-self: center;
  gap: 2px;
  box-sizing: border-box;
  height: 24px;
  padding: 2px;
  border: 1px solid var(--color-border-guest);
  border-radius: var(--radius-md);
  background: var(--color-bg-slot);
}

.lang-btn {
  padding: 0 7px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-muted);
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.04em;
  cursor: pointer;
  transition: color 0.15s, background-color 0.15s;
}
.lang-btn:hover:not(.is-active) {
  color: var(--color-text-secondary);
}
.lang-btn.is-active {
  color: var(--color-text-host);
  background: var(--color-bg-hover);
  box-shadow: inset 0 0 0 1px var(--color-border-btn-hover);
  cursor: default;
}
.lang-btn:focus-visible {
  outline: 1px solid var(--color-border-btn-hover);
  outline-offset: 1px;
}
</style>
