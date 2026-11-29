import type { Point } from './topologyLayout'

/**
 * Smooth links: a cable is drawn as one cubic curve from the port it leaves (downwards) to the
 * port it enters (from above), whatever route ELK found, like the links of a tree diagram.
 * Pure; `TopologyCables` draws them.
 */

const fmt = (n: number) => String(Math.round(n * 10) / 10)

/** How far the curve leaves each end vertically: half the drop, at least 24. */
export function curveHandle(start: Point, end: Point): number {
  return Math.max(24, Math.abs(end.y - start.y) / 2)
}

/** The control points of the curve from `start` (leaving downwards) to `end` (entering from above). */
export function curveControls(start: Point, end: Point): [Point, Point] {
  const k = curveHandle(start, end)
  return [
    { x: start.x, y: start.y + k },
    { x: end.x, y: end.y - k },
  ]
}

/** The curve as an SVG path. */
export function curvePath(start: Point, end: Point): string {
  const [c1, c2] = curveControls(start, end)
  return `M${fmt(start.x)},${fmt(start.y)} C${fmt(c1.x)},${fmt(c1.y)} ${fmt(c2.x)},${fmt(c2.y)} ${fmt(end.x)},${fmt(end.y)}`
}

/** A point of the curve at t in [0, 1]. */
export function curveAt(start: Point, end: Point, t: number): Point {
  const [c1, c2] = curveControls(start, end)
  const u = 1 - t
  const a = u * u * u
  const b = 3 * u * u * t
  const c = 3 * u * t * t
  const d = t * t * t
  return { x: a * start.x + b * c1.x + c * c2.x + d * end.x, y: a * start.y + b * c1.y + c * c2.y + d * end.y }
}

/**
 * The curve as a polyline of segments `step` long (by arc length, the last one shorter): a
 * wavy line laid along it puts one half-wave on each segment.
 */
export function curvePolyline(start: Point, end: Point, step: number): Point[] {
  const fine: Point[] = []
  const samples = 200
  for (let i = 0; i <= samples; i++) fine.push(curveAt(start, end, i / samples))
  const out: Point[] = [fine[0]]
  let carried = 0
  for (let i = 1; i < fine.length; i++) {
    let a = fine[i - 1]
    const b = fine[i]
    let len = Math.hypot(b.x - a.x, b.y - a.y)
    while (carried + len >= step) {
      const r = (step - carried) / len
      const p = { x: a.x + (b.x - a.x) * r, y: a.y + (b.y - a.y) * r }
      out.push(p)
      len -= step - carried
      a = p
      carried = 0
    }
    carried += len
  }
  const last = fine[fine.length - 1]
  // End exactly on the port: a step that lands within half a unit of it becomes the end point.
  if (Math.hypot(last.x - out[out.length - 1].x, last.y - out[out.length - 1].y) > 0.5) out.push(last)
  else out[out.length - 1] = last
  return out
}
