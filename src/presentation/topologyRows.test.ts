import { describe, expect, it } from 'vitest'
import type { TopologyEdge, TopologyGroup, TopologyNode } from '../domain/topology'
import { CARD_WIDTH, MAX_BLOCK_WIDTH, MAX_GROUP_ROW_WIDTH, ROW_STEP, assignRows, layerRows, toElkGraph, type ElkGroupInput } from './topologyLayout'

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
  it('puts each device one band below the one it hangs from, a group under its common upstream', () => {
    const nodes = [
      node('r', 'router', { switchLike: true, depth: 0 }),
      node('sw', 'switch', { switchLike: true, depth: 1 }),
      node('ap', 'access-point', { switchLike: true, depth: 1 }),
      node('srv', 'server', { depth: 2 }),
      node('cam1', 'camera', { depth: 2 }),
      node('cam2', 'camera', { depth: 1 }), // on Wi-Fi from the AP: shallower than its group
      node('pc', 'client', { depth: 2 }),
    ]
    const edges = [edge('a', 'r', 'sw'), edge('b', 'r', 'ap'), edge('c', 'sw', 'srv'), edge('d', 'sw', 'cam1'), edge('e', 'ap', 'pc'), edge('f', 'ap', 'cam2')]
    const groups = [{ ...group('cams', ['cam1', 'cam2']), upstreamId: 'sw' }]
    const { rows } = layerRows({ nodes, edges, groups })
    expect(rows.get('dr')).toBe(0)
    expect(rows.get('dsw')).toBe(1)
    expect(rows.get('dap')).toBe(1)
    expect(rows.get('dsrv')).toBe(2)
    expect(rows.get('dpc')).toBe(2)
    expect(rows.get('gcams')).toBe(2)
  })

  it('wraps a block wider than its parent onto more rows of the band, servers first', () => {
    const kids = ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7']
    const nodes = [
      node('ap', 'access-point', { switchLike: true, depth: 0 }),
      node('srv', 'server', { depth: 1, name: 'zz-server' }),
      ...kids.map((id) => node(id, 'client', { depth: 1 })),
      node('deep', 'switch', { switchLike: true, depth: 2 }),
    ]
    const edges = [...kids.map((id) => edge(`e${id}`, 'ap', id)), edge('es', 'ap', 'srv'), edge('ed', 'k1', 'deep')]
    const { rows } = layerRows({ nodes, edges, groups: [] })
    const perRow = Math.floor((MAX_BLOCK_WIDTH + 20) / (CARD_WIDTH + 20))
    expect(rows.get('dsrv')).toBe(1)
    const kidRows = kids.map((id) => rows.get(`d${id}`)!)
    expect(Math.max(...kidRows)).toBe(1 + Math.floor(kids.length / perRow))
    // The next band starts below the whole block.
    expect(rows.get('ddeep')).toBe(Math.max(...kidRows) + 1)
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

})

describe('cable direction', () => {
  it('runs every cable from the shallower device down (fixture)', async () => {
    const { rawInventory } = await import('../__fixtures__')
    const { topologyPayload } = await import('../__fixtures__/topology')
    const { normalizeInventory } = await import('../domain/normalize')
    const { buildTopologyGraph } = await import('../domain/topology')
    const g = buildTopologyGraph(topologyPayload, normalizeInventory(rawInventory).devices)
    const depth = new Map(g.nodes.map((n) => [n.id, n.depth]))
    expect(g.edges.length).toBeGreaterThan(0)
    for (const e of g.edges) expect(depth.get(e.sourceDevice)!).toBeLessThanOrEqual(depth.get(e.targetDevice)!)
  })
})
