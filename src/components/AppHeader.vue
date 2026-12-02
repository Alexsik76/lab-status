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
    /**
     * The header of the one page (src/public/PublicApp.vue), the same in its two views: the view
     * switch changes the view in place (`toggle`) and is shown while `switchShown`.
     */
    embedded?: boolean
    view?: 'public' | 'lab'
    switchShown?: boolean
    /** Re-creates the view switch (after a switch that failed, its thumb returns). */
    switchKey?: number
    /** The public view's totals, in place of `counts`. */
    summaryText?: string | null
    /** A long press on the title asks for a check of the home network (`hold`). */
    holdable?: boolean
    /**
     * The public view: the page switch only keeps its place (hidden, without addresses), so
     * the header does not move when the lab view comes or goes; no refresh block.
     */
    idle?: boolean
    /** No page switch at all (the one page built without a home address). */
    noPages?: boolean
  }>(),
  {
    statuses: () => ({}),
    streamState: 'idle',
    publicUrl: null,
    embedded: false,
    view: 'lab',
    switchShown: false,
    switchKey: 0,
    summaryText: undefined,
    holdable: false,
    idle: false,
    noPages: false,
  },
)
const emit = defineEmits<{ refresh: []; toggle: []; hold: [] }>()

const PAGE_HREFS = { home: '#/', hosts: '#/hosts', topology: '#/topology', arp: '#/arp' }

function go(href: string): void {
  if (props.embedded) emit('toggle')
  else window.location.assign(href)
}

const summary = computed(() => {
  if (props.summaryText !== undefined) return props.summaryText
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
  <header class="header-bar">
    <div class="header-bar-left">
      <HeaderTitle :summary="summary" :holdable="holdable" @hold="$emit('hold')">
        <ViewSwitch
          v-if="embedded ? switchShown : !!publicUrl"
          :key="switchKey"
          :current="view"
          :href="publicUrl ?? ''"
          @go="go"
        />
      </HeaderTitle>
    </div>

    <PageSwitch
      v-if="!noPages"
      class="header-bar-pages"
      :class="{ 'is-idle': idle }"
      :current="page"
      :hrefs="idle ? {} : PAGE_HREFS"
      :aria-label="t().header.pagesLabel"
      :aria-hidden="idle ? 'true' : undefined"
      :inert="idle"
    >
      <template #arp>
        <Transition name="badge">
          <HoverTip v-if="arpDisconnected > 0" :text="badgeTip" class="switch-badge">{{ arpDisconnected }}</HoverTip>
        </Transition>
      </template>
    </PageSwitch>

    <div class="header-bar-right">
      <template v-if="idle"></template>
      <template v-else-if="page !== 'arp'">
        <RefreshClock
          :statuses="statuses"
          :stream-state="streamState"
          :refreshing="refreshing"
          :updated-at="updatedAt"
          @refresh="$emit('refresh')"
        />
      </template>
      <span v-else class="arp-live" :class="`phase-${arpPhase}`">
        <span
          class="state-dot"
          :class="{ 'dot-up': arpPhase === 'live', 'dot-down': arpPhase === 'failed' }"
        ></span>{{ liveText }}
      </span>
      <!-- Last, at the right edge: the same place on every page, and on the public page. -->
      <LangSwitch />
    </div>
  </header>
</template>

<style scoped>
.switch-badge {
  min-width: 16px;
  padding: 0 var(--space-xs);
  border-radius: var(--radius-pill);
  font-size: var(--text-xs);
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

/* In the clock's place and frame: the same height, border, background and width. */
.arp-live {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-xs);
  box-sizing: border-box;
  height: var(--header-control-height);
  min-width: 85px;
  padding: 0 var(--space-md);
  background: var(--color-bg-slot);
  border: 1px solid var(--color-border-guest);
  border-radius: var(--radius-md);
  font-size: var(--text-2xs);
  font-weight: 600;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--color-text-dim);
}
/* The public view: the page switch keeps its place; on a narrow screen it has a row of its own, given back. */
.header-bar-pages.is-idle {
  visibility: hidden;
}
@media (max-width: 900px) {
  .header-bar-pages.is-idle {
    display: none;
  }
}

.phase-live { color: var(--color-state-up); }
.phase-failed { color: var(--color-state-down); }

</style>
