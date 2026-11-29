import { describe, expect, it } from 'vitest'
import type { TopologyEdge, TopologyGroup, TopologyNode } from '../domain/topology'
import { CARD_WIDTH, MAX_GROUP_ROW_WIDTH, ROW_STEP, assignRows, layerRows, toElkGraph, type ElkGroupInput } from './topologyLayout'

function node(id: string, roleSlug: string | null, extra: Partial<TopologyNode> = {}): TopologyNode {
  return {
    id,
    name: `dev-${id}`,
    roleSlug,
    model: null,
    ip: null,
    icon: null,
    platform: null,
    offline: false,
    switchLike: false,
    isMachine: false,
    hasMetrics: false,
    depth: 0,
    ports: [],
    ...extra,
  }
}

function edge(id: string, source: string, target: string): TopologyEdge {
  return {
    id,
    source: `${source}-${id}`,
    target: `${target}-${id}`,
    sourceDevice: source,
    targetDevice: target,
    cableType: null,
    style: { kind: 'unknown', vlan: null },
    speed: null,
  }
}

function group(id: string, memberIds: string[]): TopologyGroup {
  return { id, definitionId: id, label: id, roleSlug: null, upstreamId: null, vlan: null, memberIds }
}

describe('assignRows', () => {
  const unit = (key: string, tier: number, width = 100, order = 0) => ({ key, tier, width, order, name: key })

  it('puts tiers one below the other and skips empty tiers', () => {
    const rows = assignRows([unit('iot', 4), unit('router', 0), unit('server', 2)], [], 10_000)
    expect(Object.fromEntries(rows)).toEqual({ router: 0, server: 1, iot: 2 })
  })

  it('stacks a chain inside one tier: a switch behind a switch takes the next row', () => {
    const rows = assignRows([unit('core', 1), unit('edge', 1), unit('ap', 1), unit('pc', 3)], [['core', 'edge']], 10_000)
    expect(Object.fromEntries(rows)).toEqual({ core: 0, ap: 0, edge: 1, pc: 2 })
  })

  it('ignores links between tiers and survives a cycle', () => {
    const rows = assignRows([unit('a', 2), unit('b', 2), unit('c', 3)], [['a', 'b'], ['b', 'a'], ['a', 'c']], 10_000)
    expect(new Set([rows.get('a'), rows.get('b')])).toEqual(new Set([0, 1]))
    expect(rows.get('c')).toBe(2)
  })

  it('wraps a row wider than the limit in order, a too wide unit keeping a row of its own', () => {
    const rows = assignRows(
      [unit('c', 3, 100, 2), unit('a', 3, 100, 0), unit('b', 3, 100, 1), unit('wide', 3, 900, 3), unit('d', 4)],
      [],
      230,
    )
    expect(Object.fromEntries(rows)).toEqual({ a: 0, b: 0, c: 1, wide: 2, d: 3 })
  })
})

describe('layerRows', () => {
  it('places a group in the tier of its highest member', () => {
    const nodes = [node('r', 'router'), node('cam', 'camera'), node('hub', 'iot'), node('pc', 'client'), node('nvr', 'server')]
    const { rows } = layerRows({ nodes, edges: [], groups: [group('cams', ['cam', 'nvr'])] })
    expect(rows.get('dr')).toBe(0)
    expect(rows.get('gcams')).toBe(1)
    expect(rows.get('dpc')).toBe(2)
    expect(rows.get('dhub')).toBe(3)
  })

  it('wraps the members of a wide group and holds the rows with invisible links', () => {
    const ids = ['1', '2', '3', '4', '5', '6']
    const nodes = [node('sw', 'switch'), ...ids.map((id) => node(id, 'camera'))]
    const edges = ids.map((id) => edge(`e${id}`, 'sw', id))
    const groups = [group('cams', ids)]
    const perRow = Math.floor((MAX_GROUP_ROW_WIDTH + 20) / (CARD_WIDTH + 20))
    const { inner } = layerRows({ nodes, edges, groups })
    expect(ids.map((id) => inner.get(`d${id}`))).toEqual(ids.map((_, i) => Math.floor(i / perRow)))

    const elk = toElkGraph({ nodes, edges, groups, vlans: [], hasTrunk: false, hasUnknown: true, speeds: [] } as never)
    const wrapped = ids.filter((id) => inner.get(`d${id}`)! > 0)
    expect(elk.edges.filter((e) => e.id.startsWith('w')).map((e) => e.targets[0])).toEqual(wrapped.map((id) => `d${id}`))
    const top = elk.children.find((c) => c.id === 'dsw')!
    const cams = elk.children.find((c) => c.id === 'gcams') as ElkGroupInput
    expect(top.y).toBe(0)
    expect(cams.y).toBe(ROW_STEP)
  })

  it('takes a Wi-Fi card tier from its builder', () => {
    const nodes = [node('ap', 'access-point'), node('cam', null, { kind: 'wifi-client', tier: 4 }), node('phone', null, { kind: 'wifi-client' })]
    const { rows } = layerRows({ nodes, edges: [], groups: [] })
    expect(rows.get('dphone')).toBe(1)
    expect(rows.get('dcam')).toBe(2)
  })
})

describe('cable direction', () => {
  it('runs every cable from the higher tier down (fixture)', async () => {
    const { rawInventory } = await import('../__fixtures__')
    const { topologyPayload } = await import('../__fixtures__/topology')
    const { normalizeInventory } = await import('../domain/normalize')
    const { buildTopologyGraph, nodeTier } = await import('../domain/topology')
    const g = buildTopologyGraph(topologyPayload, normalizeInventory(rawInventory).devices)
    const tier = new Map(g.nodes.map((n) => [n.id, nodeTier(n)]))
    expect(g.edges.length).toBeGreaterThan(0)
    for (const e of g.edges) expect(tier.get(e.sourceDevice)!).toBeLessThanOrEqual(tier.get(e.targetDevice)!)
  })
})
