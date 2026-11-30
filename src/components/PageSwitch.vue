<script setup lang="ts">
import { computed } from 'vue'
import { t } from '../i18n'
import type { Page } from '../presentation/route'

const props = defineProps<{
  current: Page
  /** The address of each page; a page without one is shown as plain text. */
  hrefs: Partial<Record<Page, string>>
}>()

const PAGES: Page[] = ['home', 'hosts', 'topology', 'arp']
const items = computed(() =>
  PAGES.map((page) => ({ page, href: props.hrefs[page] ?? null, text: t().header.pages[page], active: page === props.current })),
)
</script>

<template>
  <!-- Home | Hosts | Topology | ARP: four equal parts, a thumb slides under the active one. -->
  <nav class="page-switch" :class="`on-${current}`">
    <span class="switch-thumb" aria-hidden="true"></span>
    <component
      :is="item.href ? 'a' : 'span'"
      v-for="item in items"
      :key="item.page"
      class="switch-item"
      :class="{ 'is-active': item.active }"
      :href="item.href ?? undefined"
      :aria-current="item.active ? 'page' : undefined"
    >
      {{ item.text }}
      <slot :name="item.page"></slot>
    </component>
  </nav>
</template>

<style scoped>
.page-switch {
  position: relative;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 2px;
  box-sizing: border-box;
  height: var(--header-control-height);
  padding: 3px;
  border: 1px solid var(--color-border-guest);
  border-radius: var(--radius-md);
  background: var(--color-bg-slot);
  font-family: var(--font-mono);
}

.switch-thumb {
  position: absolute;
  top: 3px;
  bottom: 3px;
  left: 3px;
  /* (padding box - 2 x 3px padding - 3 x 2px gaps) / 4 */
  width: calc((100% - 12px) / 4);
  border-radius: var(--radius-sm);
  background: var(--color-bg-hover);
  box-shadow: inset 0 0 0 1px var(--color-border-btn-hover);
  transition: transform 0.22s cubic-bezier(0.3, 0.7, 0.3, 1);
}
.on-hosts .switch-thumb {
  transform: translateX(calc(100% + 2px));
}
.on-topology .switch-thumb {
  transform: translateX(calc(200% + 4px));
}
.on-arp .switch-thumb {
  transform: translateX(calc(300% + 6px));
}

.switch-item {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 92px;
  padding: 5px 16px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  letter-spacing: 0.03em;
  color: var(--color-text-muted);
  transition: color 0.18s ease, background-color 0.18s ease;
}
.switch-item:hover:not(.is-active) {
  color: var(--color-text-secondary);
  background: var(--color-bg-control-hover);
}
.switch-item.is-active,
.switch-item.is-active:hover {
  color: var(--color-text-host);
}
.switch-item:focus-visible {
  outline: 1px solid var(--color-border-btn-hover);
  outline-offset: 1px;
}

@media (max-width: 900px) {
  .switch-item {
    min-width: 0;
    padding: 5px 4px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .switch-thumb,
  .switch-item {
    transition: none;
  }
}
</style>
