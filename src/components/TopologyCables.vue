<script setup lang="ts">
import { computed } from 'vue'
import type { TopologyEdge } from '../domain/topology'
import { cableWidth, styleColor, trunkWidths, type Point } from '../presentation/topologyLayout'
import { curvePath, curvePolyline } from '../presentation/curves'
import { WAVE_HALF, wavyPath } from '../presentation/wavy'

/** The cables under the cards: smooth curves from port to port (ELK places the cards). */
const props = defineProps<{
  edges: readonly TopologyEdge[]
  routes: ReadonlyMap<string, Point[]>
  width: number
  height: number
  /** Hover trace: the traced cables (null when nothing is traced); drawn last, so on top. */
  traced?: ReadonlySet<string> | null
  /** Edges laid out but not drawn: the Wi-Fi lines of clients that are not connected now. */
  hidden?: ReadonlySet<string> | null
}>()

/** Wi-Fi line stroke. */
const WIFI_WIDTH = 1.5
/** Zigbee line: bead diameter and spacing. */
const ZIGBEE_BEAD = 3.4
const ZIGBEE_BEAD_GAP = 8

const cables = computed(() =>
  props.edges.flatMap((edge) => {
    const points = props.routes.get(edge.id)
    if (!points || props.hidden?.has(edge.id)) return []
    const route = points.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(' ')
    const start = points[0]
    const end = points[points.length - 1]
    if (edge.medium === 'wifi') {
      // The wave laid along the curve: one half-wave per step of the polyline.
      const d = wavyPath(curvePolyline(start, end, WAVE_HALF * 1.001))
      return [{ edge, d, width: WIFI_WIDTH, core: 0, color: styleColor(edge.style), route }]
    }
    if (edge.medium === 'zigbee') {
      // Beads: round dots along the curve (a dash of almost nothing, round caps).
      return [{ edge, d: curvePath(start, end), width: ZIGBEE_BEAD, core: 0, color: styleColor(edge.style), route }]
    }
    const trunk = edge.style.kind === 'trunk' ? trunkWidths(edge.speed) : null
    const width = trunk ? trunk.outer : cableWidth(edge.speed)
    return [{ edge, d: curvePath(start, end), width, core: trunk?.core ?? 0, color: styleColor(edge.style), route }]
  }),
)

/** Traced cables after the others: SVG paints in document order. */
const ordered = computed(() => {
  const t = props.traced
  if (!t?.size) return cables.value.map((c) => ({ ...c, isTraced: false }))
  const marked = cables.value.map((c) => ({ ...c, isTraced: t.has(c.edge.id) }))
  return [...marked.filter((c) => !c.isTraced), ...marked.filter((c) => c.isTraced)]
})
</script>

<template>
  <svg
    class="topo-cables"
    :class="{ 'is-tracing': !!traced?.size }"
    :width="width"
    :height="height"
    :viewBox="`0 0 ${width} ${height}`"
    aria-hidden="true"
  >
    <g
      v-for="c in ordered"
      :key="c.edge.id"
      :class="[`cable kind-${c.edge.style.kind}`, `medium-${c.edge.medium ?? 'cable'}`, { 'is-traced': c.isTraced }]"
      :style="{ '--cable-color': c.color }"
      :data-cable="c.edge.id"
      :data-route="c.route"
    >
      <path
        :d="c.d"
        :stroke="c.color"
        :stroke-width="c.width"
        :stroke-dasharray="c.edge.medium === 'zigbee' ? `0.01 ${ZIGBEE_BEAD_GAP}` : undefined"
      />
      <path v-if="c.edge.style.kind === 'trunk' && !c.edge.medium?.match(/wifi|zigbee/)" :d="c.d" class="core" :stroke-width="c.core" />
    </g>
  </svg>
</template>

<style scoped>
.topo-cables {
  position: absolute;
  inset: 0 auto auto 0;
  overflow: visible;
  pointer-events: none;
}
path {
  fill: none;
  stroke-linejoin: round;
}
.medium-wifi path,
.medium-zigbee path {
  stroke-linecap: round;
}
.core {
  stroke: var(--color-bg-page);
}

/* Hover trace: traced cables glow in their own colour, the others fade to 25 %. */
.cable {
  transition: opacity 0.15s ease, filter 0.15s ease;
}
.is-tracing .cable:not(.is-traced) {
  opacity: 0.25;
}
.cable.is-traced {
  filter: drop-shadow(0 0 3px var(--cable-color));
}
@media (prefers-reduced-motion: reduce) {
  .cable {
    transition: none;
  }
}
</style>
