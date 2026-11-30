<script setup lang="ts">
import { t } from '../i18n'
import type { PowerView, ProxmoxView, TrueNasView, WanView } from '../presentation/panels'

/** The Home page's band of information panels; each one appears only when its source runs. */
defineProps<{
  wan: WanView | null
  proxmox: ProxmoxView | null
  truenas: TrueNasView | null
  power: PowerView | null
}>()

/* Arc gauge: three quarters of... two thirds of a circle, open at the bottom. */
const R = 46
const C = 2 * Math.PI * R
const ARC = (C * 2) / 3
const GAUGE_COLORS = ['var(--panel-up)', 'var(--panel-blue)', 'var(--panel-violet)']
const arc = (pct: number) => `${(ARC * Math.max(0, Math.min(100, pct))) / 100} ${C}`

/* Battery ring around its node. */
const RING = 2 * Math.PI * 26
const ring = (soc: number) => `${(RING * Math.max(0, Math.min(100, soc))) / 100} ${RING}`
</script>

<template>
  <div v-if="wan || proxmox || truenas || power" class="panels">
    <section v-if="wan" class="panel panel-wan" :aria-label="t().panels.wan">
      <header class="ph">
        <h2 class="pt">{{ t().panels.wan }}</h2>
        <span class="badge truncate" :class="`tone-${wan.badge.tone}`" :title="wan.badge.title"><i></i>{{ wan.badge.text }}</span>
      </header>
      <div class="rates">
        <div>
          <div class="lbl lbl-rx">{{ t().panels.rx }}</div>
          <div class="big">{{ wan.rx.value }}<small>{{ wan.rx.unit }}</small></div>
        </div>
        <div>
          <div class="lbl lbl-tx">{{ t().panels.tx }}</div>
          <div class="big">{{ wan.tx.value }}<small>{{ wan.tx.unit }}</small></div>
        </div>
      </div>
      <svg class="wan-chart" viewBox="0 0 296 78" preserveAspectRatio="none" aria-hidden="true">
        <line x1="0" y1="77.5" x2="296" y2="77.5" class="axis" />
        <template v-if="wan.chart">
          <path :d="wan.chart.rx.area" class="area-rx" />
          <path :d="wan.chart.rx.line" class="line-rx" />
          <path :d="wan.chart.tx.area" class="area-tx" />
          <path :d="wan.chart.tx.line" class="line-tx" />
        </template>
      </svg>
      <footer class="foot">
        <span>{{ wan.uptime }}</span>
      </footer>
    </section>

    <section v-if="proxmox" class="panel panel-proxmox" :aria-label="t().panels.proxmox">
      <header class="ph">
        <h2 class="pt">{{ t().panels.proxmox }}</h2>
        <span class="badge truncate" :class="`tone-${proxmox.badge.tone}`" :title="proxmox.badge.title"><i></i>{{ proxmox.badge.text }}</span>
      </header>
      <div class="gauges">
        <div v-for="(g, k) in proxmox.gauges" :key="g.label" class="gauge">
          <svg width="120" height="98" viewBox="0 0 120 98" role="img" :aria-label="`${g.label} ${g.pct}%`">
            <circle cx="60" cy="58" :r="R" class="track" :stroke-dasharray="`${ARC} ${C}`" transform="rotate(150 60 58)" />
            <circle
              cx="60" cy="58" :r="R" class="value" :stroke="GAUGE_COLORS[k]"
              :stroke-dasharray="arc(g.pct)" transform="rotate(150 60 58)"
            />
            <text x="60" y="66" text-anchor="middle" class="gv">{{ g.pct }}%</text>
          </svg>
          <div class="gn">{{ g.label }}</div>
          <div class="gs truncate">{{ g.sub }}</div>
          <svg v-if="g.spark" class="gspark" width="108" height="24" viewBox="0 0 108 24" aria-hidden="true">
            <path :d="g.spark" :stroke="GAUGE_COLORS[k]" />
          </svg>
          <div v-else class="gspark"></div>
        </div>
      </div>
    </section>

    <section v-if="truenas" class="panel panel-truenas" :aria-label="t().panels.truenas">
      <header class="ph">
        <h2 class="pt">{{ t().panels.truenas }}</h2>
        <span class="badge truncate" :class="`tone-${truenas.badge.tone}`" :title="truenas.badge.title"><i></i>{{ truenas.badge.text }}</span>
      </header>
      <div class="pools">
        <div v-for="p in truenas.pools" :key="p.name" class="pool">
          <div class="pool-top"><b>{{ p.name }}</b><span class="pc">{{ p.pct }} %</span></div>
          <div class="bar" role="meter" :aria-valuenow="p.pct" aria-valuemin="0" aria-valuemax="100" :aria-label="p.name">
            <i :class="`fill-${p.tone}`" :style="{ width: `${Math.min(100, p.pct)}%` }"></i>
          </div>
          <div class="sub">{{ p.sub }}<template v-if="p.problem"> · <span class="problem">{{ p.problem }}</span></template></div>
        </div>
      </div>
      <footer class="foot"><span>{{ truenas.scrub }}</span></footer>
    </section>

    <section v-if="power" class="panel panel-power" :aria-label="t().panels.power">
      <header class="ph">
        <h2 class="pt">{{ t().panels.power }}</h2>
        <span v-if="power.badge" class="badge truncate" :class="`tone-${power.badge.tone}`" :title="power.badge.title"><i></i>{{ power.badge.text }}</span>
      </header>
      <svg class="flow" viewBox="0 0 368 158" role="img" :aria-label="t().panels.powerFlows">
        <g fill="none" stroke-width="2" stroke-linecap="round">
          <path d="M184 53 V79" :class="['spoke', 'c-pv', power.flows.pv && `run-${power.flows.pv}`]" />
          <path d="M81 79 H184" :class="['spoke', 'c-grid', power.flows.grid && `run-${power.flows.grid}`]" />
          <path d="M287 79 H184" :class="['spoke', 'c-load', power.flows.load && `run-${power.flows.load}`]" />
          <path d="M184 105 V79" :class="['spoke', 'c-bat', power.flows.battery && `run-${power.flows.battery}`]" />
        </g>
        <g text-anchor="middle">
          <g v-if="power.pv !== null">
            <circle cx="184" cy="27" r="26" class="node n-pv" />
            <text x="184" y="24" class="nl">{{ t().panels.sun }}</text><text x="184" y="38" class="nv">{{ power.pv }}</text>
          </g>
          <g v-if="power.grid !== null">
            <circle cx="52" cy="79" r="29" class="node n-grid" :class="{ 'is-down': power.gridDown }" />
            <text x="52" y="76" class="nl">{{ t().panels.grid }}</text>
            <text x="52" y="91" class="nv" :class="{ 'is-dim': power.gridDown }">{{ power.grid }}</text>
          </g>
          <g v-if="power.load !== null">
            <circle cx="316" cy="79" r="29" class="node n-load" />
            <text x="316" y="76" class="nl">{{ t().panels.home }}</text><text x="316" y="91" class="nv">{{ power.load }}</text>
          </g>
          <g v-if="power.soc !== null">
            <circle cx="184" cy="131" r="26" class="node n-bat" />
            <circle cx="184" cy="131" r="26" class="soc" :stroke-dasharray="ring(power.soc)" transform="rotate(-90 184 131)" />
            <text x="184" y="128" class="nl">{{ t().panels.battery }}</text><text x="184" y="142" class="nv">{{ power.soc }} %</text>
          </g>
        </g>
      </svg>
      <footer class="foot">
        <span class="note">{{ power.runtime }}</span><span>{{ power.battery }}</span>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.panels {
  --panel-up: var(--color-state-up);
  --panel-down: var(--color-state-down);
  --panel-warn: var(--color-text-accent);
  --panel-blue: oklch(0.72 0.12 235);
  --panel-violet: oklch(0.72 0.13 300);
  --panel-amber: oklch(0.8 0.15 80);
  --panel-track: oklch(0.27 0.01 250);
  --panel-node: var(--color-bg-spine);
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(330px, 1fr));
  gap: var(--space-lg);
  margin-bottom: var(--space-xl);
  font-family: var(--font-sans);
}
@media (min-width: 1500px) {
  .panels {
    grid-template-columns: minmax(300px, 330px) minmax(400px, 1fr) minmax(300px, 330px) minmax(360px, 400px);
  }
}
@media (max-width: 420px) {
  .panels {
    grid-template-columns: 1fr;
  }
}

.panel {
  background: var(--color-bg-tile);
  border: 1px solid var(--color-border-tile);
  border-radius: 10px;
  padding: var(--space-xl) var(--space-xl);
  height: 232px;
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.ph {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-md);
  margin-bottom: var(--space-md);
}
.pt {
  margin: 0;
  font-size: var(--text-md);
  font-weight: 600;
  color: var(--color-text-secondary);
  letter-spacing: 0.01em;
  white-space: nowrap;
}
.badge {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  display: flex;
  align-items: center;
  gap: var(--space-xs);
  min-width: 0;
}
.badge i {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
  box-shadow: 0 0 0 3px color-mix(in oklch, currentColor 18%, transparent);
}
.tone-up { color: var(--panel-up); }
.tone-warn { color: var(--panel-warn); }
.tone-down { color: var(--panel-down); }
.tone-unknown { color: var(--color-text-dim); }

.lbl {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--color-text-muted);
}
.lbl-rx { color: var(--panel-blue); }
.lbl-tx { color: var(--panel-violet); }
.big {
  font-size: var(--text-display);
  font-weight: 600;
  line-height: 1;
  color: var(--color-text-primary);
}
.big small {
  font-size: var(--text-sm);
  font-weight: 400;
  color: var(--color-text-muted);
  margin-left: var(--space-2xs);
  font-family: var(--font-mono);
}
.rates {
  display: flex;
  gap: var(--space-3xl);
  align-items: flex-end;
}
.wan-chart {
  display: block;
  width: 100%;
  height: 78px;
  margin-top: var(--space-lg);
}
.axis { stroke: var(--color-border-tile); }
.area-rx { fill: var(--panel-blue); opacity: 0.16; }
.area-tx { fill: var(--panel-violet); opacity: 0.2; }
.line-rx, .line-tx { fill: none; stroke-width: 1.5; vector-effect: non-scaling-stroke; }
.line-rx { stroke: var(--panel-blue); }
.line-tx { stroke: var(--panel-violet); }

.foot {
  margin-top: auto;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--color-text-muted);
  display: flex;
  justify-content: space-between;
  gap: var(--space-md);
}
.note {
  font-family: var(--font-sans);
  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--panel-warn);
}

.gauges {
  display: flex;
  justify-content: space-around;
  align-items: center;
  flex: 1;
}
.gauge { text-align: center; flex: 1 1 0; min-width: 0; }
.gauge svg { display: block; margin: 0 auto; max-width: 100%; height: auto; }
.track, .value { fill: none; stroke-width: 9; stroke-linecap: round; }
.track { stroke: var(--panel-track); }
.value { transition: stroke-dasharray 0.6s ease; }
.gv { font-size: var(--text-display-sm); font-weight: 600; fill: var(--color-text-primary); font-family: var(--font-sans); }
.gn { font-size: var(--text-sm); font-weight: 600; color: var(--color-text-secondary); margin-top: -6px; }
.gs { font-family: var(--font-mono); font-size: var(--text-xs); color: var(--color-text-muted); margin-top: var(--space-2xs); }
.gauge .gspark { display: block; margin: var(--space-sm) auto 0; height: 24px; max-width: 100%; }
.gs { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gspark path { fill: none; stroke-width: 1.4; opacity: 0.75; }

.pools {
  overflow-y: auto;
  min-height: 0;
}
.pool { margin-bottom: var(--space-lg); }
.pool-top {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  margin-bottom: var(--space-xs);
}
.pool b { font-weight: 600; font-size: var(--text-md); color: var(--color-text-primary); }
.pc { font-family: var(--font-mono); font-size: var(--text-sm); color: var(--color-text-secondary); }
.bar { height: 8px; border-radius: 9px; background: var(--panel-track); overflow: hidden; }
.bar i { display: block; height: 100%; border-radius: 9px; transition: width 0.6s ease; }
.fill-ok { background: var(--panel-blue); }
.fill-warn { background: var(--panel-warn); }
.fill-down { background: var(--panel-down); }
.sub { font-family: var(--font-mono); font-size: var(--text-xs); color: var(--color-text-muted); margin-top: var(--space-xs); }
.problem { color: var(--panel-down); }

.flow {
  display: block;
  width: 100%;
  max-width: 368px;
  height: auto;
  margin: -8px auto 0;
  flex: 1;
  min-height: 0;
}
.flow text { font-family: var(--font-sans); }
.spoke { stroke: var(--panel-track); stroke-dasharray: 2 5; }
.spoke.run-in, .spoke.run-out { stroke-dasharray: 3 5; animation: flow-run 1.2s linear infinite; }
.spoke.run-out { animation-direction: reverse; }
.c-pv.run-in, .c-pv.run-out { stroke: var(--panel-amber); }
.c-grid.run-in, .c-grid.run-out { stroke: var(--color-text-secondary); }
.c-load.run-in, .c-load.run-out { stroke: var(--panel-blue); }
.c-bat.run-in, .c-bat.run-out { stroke: var(--panel-up); }
@keyframes flow-run {
  to { stroke-dashoffset: -16; }
}
@media (prefers-reduced-motion: reduce) {
  .spoke.run-in, .spoke.run-out {
    stroke-dasharray: none;
  }
}
.node { fill: var(--panel-node); stroke-width: 2; }
.n-pv { stroke: var(--panel-amber); }
.n-grid { stroke: var(--color-text-secondary); }
.n-grid.is-down { stroke: var(--color-text-empty); stroke-dasharray: 3 4; }
.n-load { stroke: var(--panel-blue); }
.n-bat { stroke: var(--panel-track); }
.soc { fill: none; stroke: var(--panel-up); stroke-width: 2.5; stroke-linecap: round; }
.nl { font-size: var(--text-xs); fill: var(--color-text-muted); }
.nv { font-size: var(--text-sm); font-weight: 600; fill: var(--color-text-primary); }
.nv.is-dim { fill: var(--color-text-muted); }
</style>
