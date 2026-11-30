<script setup lang="ts">
import { t } from '../i18n'
import { computed } from 'vue'
import type { Container, Guest, Stack, TagItem } from '../domain/model'
import { formatMemory } from '../format'
import { urlHostLabel } from '../presentation/hostLinks'
import { orderStacksBySize, stackGridRows } from '../presentation/layout'
import { getNodePrimaryUrlAndPort, secondaryDirectUrl } from '../presentation/url'
import ContainerItem from './ContainerItem.vue'
import LinkOrPlain from './LinkOrPlain.vue'
import OsIcon from './OsIcon.vue'
import StateBadge from './StateBadge.vue'
import Tag from './Tag.vue'

const props = defineProps<{ guest: Guest }>()

const displayKind = computed(() => (props.guest.kind === 'KVM' ? 'VM' : props.guest.kind))

const serviceInfo = computed(() =>
  getNodePrimaryUrlAndPort(props.guest.services, props.guest.ip),
)
const guestUrl = computed(() => serviceInfo.value.url)
/** Raw (ip:port) URL, linked separately only when the primary link is the public domain. */
const directUrl = computed(() => secondaryDirectUrl(serviceInfo.value))
const guestTooltip = computed(() => urlHostLabel(guestUrl.value))
const directTooltip = computed(() =>
  directUrl.value ? t().common.direct(urlHostLabel(directUrl.value)) : undefined,
)
const guestPort = computed(() => serviceInfo.value.portText)

const specs = computed(() => {
  const parts: string[] = []
  if (props.guest.vcpus !== null) parts.push(`${props.guest.vcpus} vCPU`)
  if (props.guest.memoryMb !== null) parts.push(formatMemory(props.guest.memoryMb))
  return parts.join(' · ')
})

const isEmpty = computed(
  () => props.guest.stacks.length === 0 && props.guest.standalone.length === 0,
)

const guestTags = computed<TagItem[]>(() => props.guest.tags ?? [])

const multiStacks = computed(() =>
  orderStacksBySize(props.guest.stacks.filter((s) => s.containers.length > 1)),
)

const singleStacks = computed(() =>
  props.guest.stacks.filter((s) => s.containers.length === 1),
)

interface SingleItem {
  key: string
  isStack: boolean
  name?: string
  container: Container
}

const singleItems = computed<SingleItem[]>(() => {
  const items: SingleItem[] = []
  for (const s of singleStacks.value) {
    items.push({
      key: `stack-${s.name}`,
      isStack: true,
      name: s.name,
      container: s.containers[0],
    })
  }
  for (const c of props.guest.standalone) {
    items.push({
      key: `standalone-${c.id}`,
      isStack: false,
      container: c,
    })
  }
  return items
})
</script>

<template>
  <div
    class="guest-node guest-card"
    :class="[
      `state-${guest.state}`,
      { 'is-empty': isEmpty, 'is-blinking': !!guest.blinking },
    ]"
  >
    <!-- Guest header -->
    <div class="guest-header" :class="{ 'is-clickable': !!guestUrl }">
      <LinkOrPlain :href="guestUrl" as="span" class="guest-link" :title="guestTooltip">
        <span
          class="kind-badge"
          :class="{ 'is-inactive': guest.state === 'stopped' || guest.state === 'unknown' }"
        >
          <OsIcon
            :icon="guest.icon"
            :label="guest.platform"
            :size="16"
            :dim="guest.state === 'stopped' || guest.state === 'unknown'"
          />
          <span class="kind-text">{{ displayKind }}</span>
        </span>

        <span class="guest-name">{{ guest.name }}</span>

        <!-- GitHub-style tags with NetBox colors -->
        <span v-if="guestTags.length" class="guest-tags">
          <Tag v-for="tag in guestTags" :key="tag.name" :tag="tag" size="md" />
        </span>
      </LinkOrPlain>
      <span class="guest-meta">
        <LinkOrPlain
          v-if="guest.ip"
          :href="directUrl"
          as="span"
          class="guest-ip"
          :class="{ 'is-clickable': !!directUrl }"
          :title="directTooltip"
        >
          {{ guest.ip }}<span v-if="guestPort" class="guest-port">{{ guestPort }}</span>
        </LinkOrPlain>
        <span v-if="specs" class="guest-specs">{{ specs }}</span>
        <StateBadge :state="guest.state" variant="guest" :blinking="guest.blinking" />
        <span v-if="guestUrl" class="guest-arrow">↗</span>
      </span>
    </div>

    <!-- Stacks and Containers -->
    <div v-if="!isEmpty" class="guest-stacks">
      <!-- Multi-container stacks -->
      <div
        v-for="stack in multiStacks"
        :key="stack.name"
        class="stack-box is-labeled is-multi"
        :style="{ '--stack-rows': stackGridRows(stack.containers.length) }"
      >
        <div class="stack-label">
          {{ stack.name }}
        </div>
        <div class="containers-grid">
          <ContainerItem
            v-for="container in stack.containers"
            :key="container.id"
            :container="container"
          />
        </div>
      </div>

      <!-- Single-container stacks and standalone containers: cells of the same grid -->
      <div v-if="singleItems.length > 0" class="containers-grid singles-grid">
        <template v-for="item in singleItems" :key="item.key">
          <div v-if="item.isStack" class="stack-box is-labeled is-single">
            <div class="stack-label">
              {{ item.name }}
            </div>
            <ContainerItem :container="item.container" />
          </div>
          <ContainerItem v-else :container="item.container" />
        </template>
      </div>
    </div>

    <div v-else class="empty-notice">
      {{ t().hosts.noContainers }}
    </div>
  </div>
</template>

<style scoped>
.guest-card {
  min-width: 0;
  box-sizing: border-box;
  background: var(--color-bg-guest);
  border: 1px solid var(--color-border-guest);
  border-radius: var(--radius-md);
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.guest-card.state-down {
  border: 1.5px solid var(--color-state-down);
  background: var(--color-bg-guest-down);
}

.guest-card.state-stopped,
.guest-card.state-unknown {
  border: 1px dashed var(--color-border-dashed);
  background: transparent;
}

.guest-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  text-decoration: none;
  color: var(--color-text-primary);
  background: transparent;
  transition: background 0.12s ease;
  user-select: none;
}

.guest-header.is-clickable {
  position: relative;
  cursor: pointer;
}

/* Primary link (public domain, else ip:port); stretched over the whole header */
.guest-link {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  /* The name keeps its width; address and specs wrap to a second line when the card is narrow. */
  flex: none;
  max-width: 100%;
  color: inherit;
  text-decoration: none;
}
.guest-link[href]::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
}
.guest-header.is-clickable:hover {
  background: var(--color-bg-hover);
}

.state-down .guest-header {
  background: var(--color-state-down);
  color: var(--color-text-white);
}
.state-down .guest-header.is-clickable:hover {
  background: var(--color-state-down-hover);
}

.kind-badge {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 6px 2px 2px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-kind-active-border);
  background: var(--color-kind-active-bg);
}
.kind-badge.is-inactive {
  border-color: var(--color-kind-inactive-border);
  background: transparent;
}

.state-down .kind-badge {
  border-color: var(--color-kind-down-border);
}

.kind-text {
  font-family: var(--font-mono);
  font-size: 10px;
  line-height: 1;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--color-kind-active-fg);
}
.kind-badge.is-inactive .kind-text {
  color: var(--color-kind-inactive-fg);
}
.state-down .kind-badge .kind-text {
  color: var(--color-text-white);
}

.guest-name {
  font-family: var(--font-sans);
  font-size: 20px;
  font-weight: 500;
  line-height: 1.1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--color-text-primary);
}

.guest-tags {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  margin-left: 2px;
}

.state-down .guest-name {
  color: var(--color-text-white);
}
.state-stopped .guest-name {
  color: var(--color-text-stopped);
}
.state-unknown .guest-name {
  color: var(--color-text-unknown);
}

/* Address, specs and state wrap together below the name when the card is narrow. */
.guest-meta {
  display: inline-flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  align-items: center;
  gap: 4px 10px;
  max-width: 100%;
  margin-left: auto;
}

.guest-ip {
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--color-text-ip);
  white-space: nowrap;
}
.guest-port {
  color: var(--color-text-port);
}
/* Direct ip:port: secondary link that bypasses the reverse proxy, above the stretched one */
.guest-ip.is-clickable {
  position: relative;
  z-index: 1;
  text-decoration: none;
  transition: color 0.12s ease;
}
.guest-ip.is-clickable:hover,
.guest-ip.is-clickable:focus-visible,
.guest-ip.is-clickable:hover .guest-port,
.guest-ip.is-clickable:focus-visible .guest-port {
  color: var(--color-text-white);
}
.state-down .guest-ip,
.state-down .guest-port {
  color: var(--color-text-down-muted);
}

.guest-specs {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--color-text-port);
  white-space: nowrap;
}
.state-down .guest-specs {
  color: var(--color-text-down-subtle);
}

.guest-arrow {
  font-family: var(--font-mono);
  font-size: 14px;
  color: var(--color-text-muted);
  flex: none;
}
.state-down .guest-arrow {
  color: var(--color-text-white);
}

.guest-stacks {
  /*
   * One grid of container tiles for the whole guest, at least two columns. A stack of several
   * containers is two tiles wide and about as many rows tall as it needs (`stackGridRows`); single
   * containers are one tile. Stacks come biggest first and `dense` lets the single ones fill
   * the holes beside the short stacks, so the card has no empty corners.
   */
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(var(--tile-min, 220px), calc(50% - 2px)), 1fr));
  grid-auto-flow: row dense;
  gap: 4px;
  padding: 0 2px 2px;
}
.guest-stacks > .stack-box.is-multi {
  grid-column: span 2;
  grid-row: span var(--stack-rows, 1);
}
.guest-stacks > .stack-box.is-multi > .containers-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-content: start;
}
.guest-stacks > .singles-grid {
  display: contents;
}

.stack-box {
  break-inside: avoid;
  margin-bottom: 4px;
}
.guest-stacks > .singles-grid {
  column-span: all;
}

.stack-box {
  min-width: 0;
  box-sizing: border-box;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  padding: 2px;
  display: flex;
  flex-direction: column;
}
.stack-box.is-labeled {
  border-color: var(--color-border-stack);
}
.stack-box.is-single {
  height: 100%;
}
.stack-box.is-single .container-node {
  flex: 1;
}

.stack-label {
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--color-text-stack-label);
  padding: 2px 8px 2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.containers-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(var(--tile-min, 220px), 1fr));
  gap: 2px;
}

@media (max-width: 600px) {
  .guest-stacks,
  .containers-grid,
  .guest-stacks > .stack-box.is-multi > .containers-grid {
    grid-template-columns: 1fr;
  }
  .guest-stacks > .stack-box.is-multi {
    grid-column: auto;
    grid-row: auto;
  }
}

.empty-notice {
  padding: 4px 8px 6px;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--color-text-dim);
}

.is-blinking {
  animation: blink-guest 1.2s ease-in-out infinite;
}

@keyframes blink-guest {
  0%, 100% {
    opacity: 1;
  }
  50% {
    opacity: 0.45;
  }
}

@media (prefers-reduced-motion: reduce) {
  .is-blinking {
    animation: none;
  }
}
</style>
