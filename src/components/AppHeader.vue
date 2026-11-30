<script setup lang="ts">
import { computed } from 'vue'
import type { ArpPhase } from '../composables/useArp'
import type { TreeCounts } from '../domain/model'
import type { StreamState } from '../composables/useEventStream'
import type { SourceStatuses } from '../composables/useSourceStatuses'
import type { Page } from '../presentation/route'
import { t } from '../i18n'
import HoverTip from './HoverTip.vue'
import LangSwitch from './LangSwitch.vue'
import RefreshClock from './RefreshClock.vue'
import ViewSwitch from './ViewSwitch.vue'

export type { Page } from '../presentation/route'

const props = withDefaults(
  defineProps<{
    page: Page
    counts: TreeCounts | null
    /** Hosts and Topology pages: the refresh block (clock fed by the sources' status events, time of the inventory). */
    refreshing: boolean
    updatedAt: Date | null
    statuses?: SourceStatuses
    streamState?: StreamState
    /** ARP page: state of the live stream; badge: entries that stopped answering. */
    arpPhase: ArpPhase
    arpDisconnected: number
    /** The public page (stack settings); the view switch is shown only with it. */
    publicUrl?: string | null
  }>(),
  { statuses: () => ({}), streamState: 'idle', publicUrl: null },
)
defineEmits<{ refresh: [] }>()

function go(href: string): void {
  window.location.assign(href)
}

const summary = computed(() => {
  const c = props.counts
  if (!c) return null
  return t().header.counts(c.machines, c.guests, c.stoppedGuests, c.containers)
})

const badgeTip = computed(() => t().header.arpBadge(props.arpDisconnected))

const liveText = computed(() => {
  const m = t().header.arpLive
  return props.arpPhase === 'live' ? m.live : props.arpPhase === 'loading' ? m.loading : m.offline
})
</script>

<template>
  <header class="app-header">
    <div class="header-left">
      <span class="homelab-title">homelab</span>
      <!-- A fixed slot: the counts after it stay put when the switch appears or hides. -->
      <span class="view-slot"><ViewSwitch v-if="publicUrl" current="lab" :href="publicUrl" @go="go" /></span>
      <span v-if="summary" class="homelab-counts">{{ summary }}</span>
    </div>

    <nav class="page-switch" :class="`on-${page}`" :aria-label="t().header.pagesLabel">
      <span class="switch-thumb" aria-hidden="true"></span>
      <a href="#/" class="switch-item" :class="{ 'is-active': page === 'home' }" :aria-current="page === 'home' ? 'page' : undefined">
        {{ t().header.pages.home }}
      </a>
      <a href="#/hosts" class="switch-item" :class="{ 'is-active': page === 'hosts' }" :aria-current="page === 'hosts' ? 'page' : undefined">
        {{ t().header.pages.hosts }}
      </a>
      <a href="#/topology" class="switch-item" :class="{ 'is-active': page === 'topology' }" :aria-current="page === 'topology' ? 'page' : undefined">
        {{ t().header.pages.topology }}
      </a>
      <a href="#/arp" class="switch-item" :class="{ 'is-active': page === 'arp' }" :aria-current="page === 'arp' ? 'page' : undefined">
        ARP
        <Transition name="badge">
          <HoverTip v-if="arpDisconnected > 0" :text="badgeTip" class="switch-badge">{{ arpDisconnected }}</HoverTip>
        </Transition>
      </a>
    </nav>

    <div class="header-right">
      <template v-if="page !== 'arp'">
        <RefreshClock
          :statuses="statuses"
          :stream-state="streamState"
          :refreshing="refreshing"
          :updated-at="updatedAt"
          @refresh="$emit('refresh')"
        />
      </template>
      <span v-else class="arp-live" :class="`phase-${arpPhase}`">
        <span class="live-dot"></span>{{ liveText }}
      </span>
      <!-- Last, at the right edge: the same place on every page, and on the public page. -->
      <LangSwitch />
    </div>
  </header>
</template>

<style scoped>
.app-header {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  grid-template-areas: 'left switch right';
  align-items: center;
  gap: 10px 16px;
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--color-text-dim);
}

.header-left {
  grid-area: left;
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 14px;
  min-width: 0;
}

.homelab-title {
  font-family: var(--font-sans);
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--color-text-title);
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
  font-size: 12px;
}

/* Home | Hosts | Topology | ARP: four equal parts, a thumb slides under the active one. */
.page-switch {
  grid-area: switch;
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

.switch-badge {
  min-width: 16px;
  padding: 0 5px;
  border-radius: var(--radius-pill);
  font-size: 11px;
  line-height: 16px;
  text-align: center;
  background: oklch(0.62 0.22 27 / 0.2);
  color: oklch(0.78 0.14 27);
}
.badge-enter-active,
.badge-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}
.badge-enter-from,
.badge-leave-to {
  opacity: 0;
  transform: scale(0.8);
}

.header-right {
  grid-area: right;
  justify-self: end;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  align-items: center;
  gap: 6px 14px;
  min-width: 0;
}

.arp-live {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--color-text-dim);
}
.live-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: var(--radius-pill);
  box-sizing: border-box;
  border: 1.5px dashed var(--color-state-unknown-dot);
}
.phase-live { color: var(--color-state-up); }
.phase-live .live-dot { background: var(--color-state-up); border: none; }
.phase-failed { color: var(--color-state-down); }
.phase-failed .live-dot { background: var(--color-state-down); border: none; }

/* Narrow screens: the switch takes its own full-width row. */
@media (max-width: 900px) {
  .app-header {
    grid-template-columns: 1fr auto;
    grid-template-areas:
      'left right'
      'switch switch';
  }
  .page-switch {
    width: 100%;
  }
  .switch-item {
    min-width: 0;
    padding: 5px 4px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .switch-thumb,
  .switch-item,
  .badge-enter-active,
  .badge-leave-active {
    transition: none;
  }
}
</style>
