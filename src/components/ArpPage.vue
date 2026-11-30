<script setup lang="ts">
import { t } from '../i18n'
import { computed, ref } from 'vue'
import { compareAddresses, countViews, matchesView, type ArpRows, type ArpView } from '../domain/arp'
import type { ArpPhase } from '../composables/useArp'
import NoticeBanner from './NoticeBanner.vue'

const props = defineProps<{
  rows: ArpRows
  phase: ArpPhase
  errorMessage: string | null
}>()

const VIEWS: readonly ArpView[] = ['all', 'unknown', 'active', 'disconnected']

const view = ref<ArpView>('all')
const counts = computed(() => countViews(props.rows.values()))
const visible = computed(() =>
  [...props.rows.values()]
    .filter((row) => matchesView(row, view.value))
    .sort((a, b) => compareAddresses(a.address, b.address)),
)
</script>

<template>
  <section class="arp-page">
    <header class="arp-header">
      <nav class="arp-views" :aria-label="t().arp.viewsLabel">
        <button
          v-for="v in VIEWS"
          :key="v"
          type="button"
          class="view-btn"
          :class="{ 'is-active': view === v }"
          @click="view = v"
        >
          {{ t().arp.views[v] }} <span class="view-count">{{ counts[v] }}</span>
        </button>
      </nav>
    </header>

    <NoticeBanner v-if="errorMessage">
      {{ errorMessage }}<template v-if="rows.size">{{ t().arp.lastTable }}</template>
    </NoticeBanner>

    <div class="arp-table-wrap">
      <table class="arp-table">
        <thead>
          <tr>
            <th></th>
            <th>{{ t().arp.columns.address }}</th>
            <th>{{ t().arp.columns.mac }}</th>
            <th>{{ t().arp.columns.interface }}</th>
            <th>{{ t().arp.columns.status }}</th>
            <th>{{ t().arp.columns.netbox }}</th>
            <th>{{ t().arp.columns.port }}</th>
            <th>{{ t().arp.columns.description }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in visible" :key="row.id" :class="[`presence-${row.presence}`, { 'is-unknown': !row.netbox }]">
            <td>
              <span
                class="state-dot"
                :class="{ 'dot-up': row.presence === 'active', 'dot-ring-down': row.presence === 'disconnected' }"
                :title="row.presence"
              ></span>
            </td>
            <td class="mono">{{ row.address }}</td>
            <td class="mono dim">
              {{ row.mac || '—' }}<span v-if="row.macSource === 'lease'" class="flag" :title="t().arp.leaseMacTitle">lease</span>
            </td>
            <td class="dim">{{ row.interface }}</td>
            <td class="mono">
              {{ row.status || '—' }}<span v-if="row.dhcp" class="flag" :title="t().arp.dhcpTitle">dhcp</span>
            </td>
            <td>
              <template v-if="row.netbox">
                <a v-if="row.netbox.url" :href="row.netbox.url" target="_blank" rel="noopener" class="nb-name">{{ row.netbox.name }}</a>
                <span v-else class="nb-name">{{ row.netbox.name }}</span>
                <span class="nb-kind">{{ row.netbox.kind === 'vm' ? 'vm' : row.netbox.role ?? t().arp.device }}</span>
              </template>
              <template v-else>
                <span class="unknown-label">{{ t().arp.unknown }}</span>
                <span v-if="row.lease?.name" class="lease-name" :title="t().arp.leaseNameTitle">{{ row.lease.name }}</span>
              </template>
            </td>
            <td class="mono dim">{{ row.netbox?.interface ?? '' }}</td>
            <td class="dim">{{ row.netbox?.description ?? '' }}</td>
          </tr>
          <tr v-if="!visible.length">
            <td colspan="8" class="empty">{{ phase === 'loading' ? t().arp.waiting : t().arp.empty }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.arp-page {
  display: flex;
  flex-direction: column;
  gap: var(--space-lg);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.arp-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--space-lg);
}

.arp-views {
  display: flex;
  gap: var(--space-xs);
  flex-wrap: wrap;
}

.view-btn {
  background: var(--color-bg-spine);
  border: 1px solid var(--color-border-guest);
  border-radius: var(--radius-sm);
  padding: var(--space-2xs) var(--space-md);
  color: var(--color-text-muted);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  cursor: pointer;
  transition: color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;
}

.view-btn:hover { background: var(--color-bg-hover-dim); }
.view-btn.is-active { color: var(--color-text-title); border-color: var(--color-border-btn-hover); }
.view-count { color: var(--color-text-dim); margin-left: var(--space-2xs); }

.arp-table-wrap {
  overflow-x: auto;
  background: var(--color-bg-tile);
  border: 1px solid var(--color-border-tile);
  border-radius: var(--radius-lg);
}

.arp-table {
  width: 100%;
  border-collapse: collapse;
}

.arp-table th {
  text-align: left;
  font-weight: 500;
  color: var(--color-text-dim);
  padding: var(--space-sm) var(--space-md);
  border-bottom: 1px solid var(--color-border-spine);
  white-space: nowrap;
}

.arp-table td {
  padding: var(--space-xs) var(--space-md);
  border-bottom: 1px solid var(--color-border-tile);
  white-space: nowrap;
}

.arp-table tbody tr:hover { background: var(--color-bg-spine); }
.mono { font-family: var(--font-mono); color: var(--color-text-primary); }
.dim { color: var(--color-text-muted); }

.presence-disconnected td { color: var(--color-state-stopped); }

.flag {
  margin-left: var(--space-xs);
  font-size: var(--text-2xs);
  color: var(--color-text-dim);
}

.nb-name { color: var(--color-text-host); }
a.nb-name:hover { text-decoration: underline; }
.nb-kind { margin-left: var(--space-xs); font-size: var(--text-2xs); color: var(--color-text-dim); }

.unknown-label {
  font-size: var(--text-2xs);
  font-weight: 600;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--color-text-accent);
}

.lease-name {
  margin-left: var(--space-xs);
  color: var(--color-text-secondary);
}

.empty {
  text-align: center;
  color: var(--color-text-empty);
  padding: var(--space-2xl);
}
</style>
