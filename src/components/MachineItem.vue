<script setup lang="ts">
import { t } from '../i18n'
import { computed, inject } from 'vue'
import type { Machine } from '../domain/model'
import { hostLinksKey, topologyDevicesKey } from '../injection'
import { routeHash } from '../presentation/route'
import { describeHardware, formatHardware } from '../presentation/hardware'
import { resolveHostDomainUrl, urlHostLabel } from '../presentation/hostLinks'
import { MAX_UNIT_SPAN, orderMachineUnits } from '../presentation/layout'
import { getNodePrimaryUrlAndPort } from '../presentation/url'
import ContainerItem from './ContainerItem.vue'
import GuestItem from './GuestItem.vue'
import HoverTip from './HoverTip.vue'
import LinkOrPlain from './LinkOrPlain.vue'
import OsIcon from './OsIcon.vue'
import StateBadge from './StateBadge.vue'
import Tag from './Tag.vue'

const props = defineProps<{
  machine: Machine
}>()

const topologyDevices = inject(topologyDevicesKey, null)
const hostLinks = inject(hostLinksKey, null)
/** The machine is on the topology diagram: offer the jump there. */
const topologyHref = computed(() =>
  topologyDevices?.value.has(props.machine.id) ? routeHash('topology', props.machine.id) : null,
)

const hwText = computed(() => formatHardware(props.machine.hardware))
const hwTooltip = computed(() => describeHardware(props.machine.hardware) ?? undefined)
const modelText = computed(() => props.machine.model || props.machine.manufacturer || '')

const serviceInfo = computed(() =>
  getNodePrimaryUrlAndPort(props.machine.services, props.machine.ip),
)
/** Raw (ip:port) URL: direct access that bypasses the reverse proxy. */
const hostUrl = computed(() => serviceInfo.value.directUrl)
const hostPort = computed(() => serviceInfo.value.portText)

/** Primary URL for the header: the domain if known (configured, else the NetBox `public_url`), otherwise the raw URL. */
const titleUrl = computed(() => resolveHostDomainUrl(props.machine, hostLinks?.value) ?? serviceInfo.value.url)
const titleTooltip = computed(() => urlHostLabel(titleUrl.value))
const ipTooltip = computed(() =>
  hostUrl.value ? t().common.direct(urlHostLabel(hostUrl.value)) : undefined,
)

/** Units in one flow, widest first: each asks for a share of the row, CSS wraps them into rows. */
const units = computed(() => orderMachineUnits(props.machine.guests, props.machine.apps))
function unitStyle(span: number) {
  return { '--span': span }
}
function unitClass(span: number) {
  return { 'is-full-row': span >= MAX_UNIT_SPAN }
}
const isEmpty = computed(
  () => props.machine.guests.length === 0 && props.machine.apps.length === 0,
)

const metrics = computed(() => props.machine.metrics ?? null)
const cpuPct = computed(() => metrics.value?.cpu.currentPct ?? '—')
const memPct = computed(() => metrics.value?.mem.currentPct ?? '—')
const cpuSpark = computed(() => metrics.value?.cpu.spark ?? null)
const memSpark = computed(() => metrics.value?.mem.spark ?? null)
</script>

<template>
  <li
    class="machine-node machine-tile"
    :class="[
      `state-${machine.state}`,
      { 'is-unreachable': machine.state === 'down' },
    ]"
    :data-focus-device="machine.id"
  >
    <!-- Left Host Sidebar Card -->
    <div class="host-card">
      <div class="host-header">
        <span
          class="drag-handle"
          :title="t().hosts.dragReorder"
          role="button"
          tabindex="0"
          :aria-label="t().hosts.dragMove"
          @click.stop.prevent
        >
          <svg width="8" height="14" viewBox="0 0 8 14" fill="currentColor">
            <circle cx="2" cy="2" r="1.2" />
            <circle cx="6" cy="2" r="1.2" />
            <circle cx="2" cy="7" r="1.2" />
            <circle cx="6" cy="7" r="1.2" />
            <circle cx="2" cy="12" r="1.2" />
            <circle cx="6" cy="12" r="1.2" />
          </svg>
        </span>
        <LinkOrPlain
          :href="titleUrl"
          as="span"
          class="host-title"
          :class="{ 'is-clickable': !!titleUrl }"
          :title="titleTooltip"
        >
          <OsIcon :icon="machine.icon" :label="machine.platform" :size="22" />
          <span class="host-name">{{ machine.name }}</span>
        </LinkOrPlain>
        <a
          v-if="topologyHref"
          :href="topologyHref"
          class="topology-link"
          :title="t().hosts.showOnTopology"
          :aria-label="t().hosts.showOnTopology"
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true">
            <rect x="4.5" y="1" width="5" height="3.4" rx="0.8" />
            <rect x="0.8" y="9.6" width="5" height="3.4" rx="0.8" />
            <rect x="8.2" y="9.6" width="5" height="3.4" rx="0.8" />
            <path d="M7 4.4 V7 M3.3 9.6 V7 H10.7 V9.6" />
          </svg>
        </a>
        <StateBadge class="host-state" :state="machine.state" variant="machine" />
      </div>

      <div class="host-meta">
        <span v-if="modelText" class="host-model truncate">{{ modelText }}</span>
        <div class="host-network">
          <LinkOrPlain
            :href="hostUrl"
            as="span"
            class="host-ip"
            :class="{ 'is-clickable': !!hostUrl }"
            :title="ipTooltip"
          >
            {{ machine.ip }}<span v-if="hostPort" class="host-port">{{ hostPort }}</span>
            <span v-if="hostUrl" class="host-arrow">↗</span>
          </LinkOrPlain>
        </div>
        <HoverTip v-if="hwText" :text="hwTooltip ?? hwText" align="start" side="above" class="host-hw">{{ hwText }}</HoverTip>
      </div>

      <div v-if="machine.tags?.length" class="host-tags">
        <Tag v-for="tag in machine.tags" :key="tag.name" :tag="tag" size="sm" />
      </div>

      <div v-if="metrics" class="host-metrics">
        <div class="metric-row">
          <span class="metric-label">CPU</span>
          <div class="metric-slot" :class="{ 'has-graph': !!cpuSpark }">
            <svg
              v-if="cpuSpark"
              width="50"
              height="14"
              viewBox="0 0 50 14"
              class="metric-spark metric-spark-cpu"
            >
              <path :d="cpuSpark.area" fill="currentColor" fill-opacity="0.14" />
              <path
                :d="cpuSpark.line"
                fill="none"
                stroke="currentColor"
                stroke-width="1.3"
                stroke-linejoin="round"
              />
            </svg>
            <span v-else class="slot-line"></span>
          </div>
          <span class="metric-pct">{{ cpuPct }}</span>
        </div>
        <div class="metric-row">
          <span class="metric-label">MEM</span>
          <div class="metric-slot" :class="{ 'has-graph': !!memSpark }">
            <svg
              v-if="memSpark"
              width="50"
              height="14"
              viewBox="0 0 50 14"
              class="metric-spark metric-spark-mem"
            >
              <path :d="memSpark.area" fill="currentColor" fill-opacity="0.14" />
              <path
                :d="memSpark.line"
                fill="none"
                stroke="currentColor"
                stroke-width="1.3"
                stroke-linejoin="round"
              />
            </svg>
            <span v-else class="slot-line"></span>
          </div>
          <span class="metric-pct">{{ memPct }}</span>
        </div>
      </div>
    </div>

    <!-- Right Content Area: rows of units, each as wide as its containers ask -->
    <div class="machine-content">
      <template v-for="unit in units" :key="unit.id">
        <!-- Guest Unit -->
        <GuestItem
          v-if="unit.isGuest && unit.guest"
          :guest="unit.guest"
          class="machine-unit"
          :class="unitClass(unit.span)"
          :style="unitStyle(unit.span)"
        />

        <!-- Host Apps Group -->
        <div
          v-else-if="unit.isAppGroup && unit.apps"
          class="app-group-card machine-unit"
          :class="unitClass(unit.span)"
          :style="unitStyle(unit.span)"
        >
          <div class="apps-grid">
            <ContainerItem
              v-for="app in unit.apps"
              :key="app.id"
              :container="app"
              kind="app"
            />
          </div>
        </div>
      </template>

      <!-- Empty notice if no guests or apps -->
      <div v-if="isEmpty" class="empty no-guests">
        {{ t().hosts.noGuests }}
      </div>
    </div>
  </li>
</template>

<style scoped>
.machine-tile {
  display: flex;
  box-sizing: border-box;
  background: var(--color-bg-tile);
  border: 1px solid var(--color-border-tile);
  border-radius: var(--radius-lg);
  overflow: hidden;
  transition: border-color 0.15s ease;
  list-style: none;
}

.machine-tile.is-unreachable {
  border: 2px solid var(--color-state-down);
}

/* Left Host Card */
.host-card {
  flex: none;
  width: 250px;
  box-sizing: border-box;
  padding: var(--space-sm) var(--space-xl) var(--space-sm) var(--space-xl);
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: var(--space-xs);
  background: var(--color-bg-spine);
  border-right: 1px solid var(--color-border-spine);
  color: inherit;
  user-select: none;
}

/* Header title (icon + name): primary link to the domain */
.host-title {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: var(--space-sm);
  text-decoration: none;
  color: inherit;
}
.host-title.is-clickable {
  cursor: pointer;
}
.host-title .host-name {
  transition: color 0.12s ease;
}
.host-title.is-clickable:hover .host-name,
.host-title.is-clickable:focus-visible .host-name {
  color: var(--color-text-accent);
}

.host-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2xs) var(--space-sm);
}
/* The state at the right end; on its own line when the name leaves no room for it. */
.host-state {
  margin-left: auto;
}

.drag-handle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 20px;
  color: var(--color-text-dim);
  cursor: grab;
  border-radius: var(--radius-xs);
  transition: color 0.12s ease, background 0.12s ease;
  user-select: none;
  margin-left: -6px;
  flex: none;
}
.drag-handle:hover {
  color: var(--color-text-secondary);
  background: var(--color-border-spine);
}
.drag-handle:active {
  cursor: grabbing;
}

.host-name {
  font-family: var(--font-sans);
  font-size: var(--text-display);
  line-height: 1.05;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--color-text-host);
}

.topology-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 22px;
  height: 22px;
  border-radius: var(--radius-sm);
  color: var(--color-text-dim);
  transition: color 0.12s ease, background-color 0.12s ease;
}
.topology-link:hover,
.topology-link:focus-visible {
  color: var(--color-text-accent);
  background: var(--color-bg-control-hover);
  outline: none;
}

.host-meta {
  display: flex;
  flex-direction: column;
  gap: var(--space-3xs);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  line-height: 1.3;
  color: var(--color-text-muted);
}

.host-model {
  color: var(--color-text-muted);
}

.host-network {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  color: var(--color-text-secondary);
}

.host-port {
  color: var(--color-text-muted);
}

/* Raw ip:port ↗: secondary link that bypasses the reverse proxy */
.host-ip {
  text-decoration: none;
  color: inherit;
  white-space: nowrap;
}
.host-ip .host-port,
.host-ip .host-arrow {
  transition: color 0.12s ease;
}
.host-arrow {
  font-size: var(--text-md);
  color: var(--color-text-muted);
}
.host-ip.is-clickable {
  cursor: pointer;
  transition: color 0.12s ease;
}
.host-ip.is-clickable:hover,
.host-ip.is-clickable:focus-visible,
.host-ip.is-clickable:hover .host-port,
.host-ip.is-clickable:focus-visible .host-port,
.host-ip.is-clickable:hover .host-arrow,
.host-ip.is-clickable:focus-visible .host-arrow {
  color: var(--color-text-white);
}
.host-hw {
  align-self: flex-start;
  color: var(--color-text-muted);
}

.host-tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2xs);
  margin-top: var(--space-3xs);
}

.host-metrics {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-md);
  padding-top: var(--space-3xs);
}

.metric-row {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
  font-family: var(--font-mono);
  font-size: var(--text-2xs);
  color: var(--color-text-muted);
}

.metric-label {
  flex: none;
  font-weight: 500;
}

.metric-slot {
  flex: none;
  width: 50px;
  height: 14px;
  box-sizing: border-box;
  border-radius: var(--radius-xs);
  border: 1px dashed var(--color-border-slot);
  background: var(--color-bg-slot);
  display: flex;
  align-items: center;
  justify-content: center;
}

.metric-slot.has-graph {
  border: 1px solid transparent;
  background: transparent;
}

.metric-spark {
  display: block;
  flex: none;
}

.metric-spark-cpu {
  color: var(--color-spark-cpu);
}

.metric-spark-mem {
  color: var(--color-spark-mem);
}

.slot-line {
  width: 60%;
  height: 1px;
  background: var(--color-border-slot-line);
}

.metric-pct {
  color: var(--color-text-pct);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
}

/* Right Content Area */
.machine-content {
  /* Width of one container tile; a full row holds about MAX_UNIT_SPAN of them. */
  --tile-min: 240px;
  --unit-gap: var(--space-sm);
  flex: 1;
  min-width: 0;
  padding: var(--space-sm);
  display: flex;
  flex-wrap: wrap;
  gap: var(--unit-gap);
  align-items: stretch;
  align-content: center;
}

/*
 * Each unit asks for one tile column per container (--span) and grows in that proportion, so
 * a guest with a full row of containers stands alone and the smaller ones share the rows below.
 */
.machine-content > .machine-unit {
  flex: var(--span, 1) 1
    calc(var(--span, 1) * var(--tile-min) + (var(--span, 1) - 1) * var(--unit-gap));
}
.machine-content > .machine-unit.is-full-row {
  flex-basis: 100%;
}

.app-group-card {
  min-width: 0;
  box-sizing: border-box;
  border: 1px solid transparent;
  padding: var(--space-2xs);
}

.apps-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(var(--tile-min), 1fr));
  gap: var(--space-3xs);
  padding: var(--space-2xs);
  border-radius: var(--radius-sm);
  box-shadow: inset 0 0 0 1px var(--color-border-apps);
}

.empty {
  grid-column: 1 / -1;
  align-self: center;
  padding: 0 var(--space-lg);
  font-family: var(--font-mono);
  font-size: var(--text-md);
  color: var(--color-text-empty);
}

@media (max-width: 900px) {
  .machine-tile {
    flex-direction: column;
  }
  .host-card {
    width: 100%;
    border-right: none;
    border-bottom: 1px solid var(--color-border-spine);
  }
}
</style>
