<script setup lang="ts">
import { computed } from 'vue'
import type { ArpPhase } from '../composables/useArp'
import type { TreeCounts } from '../domain/model'
import type { StreamState } from '../composables/useEventStream'
import type { SourceStatuses } from '../composables/useSourceStatuses'
import type { Page } from '../presentation/route'
import { t } from '../i18n'
import HeaderTitle from './HeaderTitle.vue'
import HoverTip from './HoverTip.vue'
import LangSwitch from './LangSwitch.vue'
import PageSwitch from './PageSwitch.vue'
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

const PAGE_HREFS = { home: '#/', hosts: '#/hosts', topology: '#/topology', arp: '#/arp' }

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
      <HeaderTitle :summary="summary">
        <ViewSwitch v-if="publicUrl" current="lab" :href="publicUrl" @go="go" />
      </HeaderTitle>
    </div>

    <PageSwitch class="app-pages" :current="page" :hrefs="PAGE_HREFS" :aria-label="t().header.pagesLabel">
      <template #arp>
        <Transition name="badge">
          <HoverTip v-if="arpDisconnected > 0" :text="badgeTip" class="switch-badge">{{ arpDisconnected }}</HoverTip>
        </Transition>
      </template>
    </PageSwitch>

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

.app-pages {
  grid-area: switch;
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
  .app-pages {
    width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .badge-enter-active,
  .badge-leave-active {
    transition: none;
  }
}
</style>
