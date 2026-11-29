import type { Container, Guest } from '../domain/model'

export interface MachineUnit {
  id: string
  isGuest: boolean
  isAppGroup: boolean
  guest?: Guest
  apps?: Container[]
  est: number
  /** Width in container-tile columns (1..MAX_UNIT_SPAN); the widest unit takes the whole row. */
  span: number
}

/** Container tiles per full row of a machine; a unit that needs this many takes the whole row. */
export const MAX_UNIT_SPAN = 6

/** Tile columns a unit asks for: one per container, at least one, at most a full row. */
export function unitSpan(containerCount: number): number {
  return Math.min(MAX_UNIT_SPAN, Math.max(1, containerCount))
}

export function countGuestContainers(g: Guest): number {
  return g.standalone.length + g.stacks.reduce((sum, s) => sum + s.containers.length, 0)
}

/**
 * Units of a machine (guests, then the group of apps attached straight to it), widest first,
 * then tallest. `span` sets the unit's share of a row and `est` is the estimated height; CSS
 * wraps the units into rows, so a unit with a full row of containers stands alone and the
 * smaller ones share the rows below it.
 */
export function orderMachineUnits(guests: Guest[], apps: Container[]): MachineUnit[] {
  const sortedGuests = [...guests].sort((a, b) => {
    const diff = countGuestContainers(b) - countGuestContainers(a)
    if (diff !== 0) return diff
    return a.name.localeCompare(b.name)
  })

  const units: MachineUnit[] = []

  for (const g of sortedGuests) {
    const multiStacks = g.stacks.filter((s) => s.containers.length > 1)
    const singleStacks = g.stacks.filter((s) => s.containers.length === 1)

    const multiStackWeight = multiStacks.reduce(
      (sum, s) => sum + Math.ceil(s.containers.length / 2) * 1.4 + 0.5,
      0,
    )
    const singleCells = singleStacks.length + g.standalone.length
    const singleWeight =
      Math.ceil(singleCells / 2) * 1.4 + Math.ceil(singleStacks.length / 2) * 0.5

    const est = 1 + multiStackWeight + singleWeight
    units.push({
      id: g.id,
      isGuest: true,
      isAppGroup: false,
      guest: g,
      est: Math.max(1.2, est),
      span: unitSpan(countGuestContainers(g)),
    })
  }

  if (apps.length > 0) {
    units.push({
      id: 'machine-apps',
      isGuest: false,
      isAppGroup: true,
      apps,
      est: Math.ceil(apps.length / 2) * 1.4,
      span: unitSpan(apps.length),
    })
  }

  // Stable sort: equal sizes keep the guests' order (container count, then name).
  return units.sort((a, b) => b.span - a.span || b.est - a.est)
}
