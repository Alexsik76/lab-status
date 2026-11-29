import { describe, expect, it } from 'vitest'
import { curveAt, curveControls, curveHandle, curvePath, curvePolyline } from './curves'

const s = { x: 10, y: 0 }
const e = { x: 110, y: 200 }

describe('curves', () => {
  it('leaves the start downwards and enters the end from above', () => {
    const [c1, c2] = curveControls(s, e)
    expect(c1).toEqual({ x: 10, y: 100 })
    expect(c2).toEqual({ x: 110, y: 100 })
    expect(curveHandle({ x: 0, y: 0 }, { x: 50, y: 10 })).toBe(24)
    expect(curvePath(s, e)).toBe('M10,0 C10,100 110,100 110,200')
  })

  it('passes through both ends', () => {
    expect(curveAt(s, e, 0)).toEqual(s)
    expect(curveAt(s, e, 1)).toEqual(e)
  })

  it('splits into steps of equal arc length ending at the end point', () => {
    const pts = curvePolyline(s, e, 7)
    expect(pts[0]).toEqual(s)
    expect(pts.at(-1)).toEqual(e)
    for (let i = 1; i < pts.length - 1; i++) {
      expect(Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y)).toBeCloseTo(7, 0)
    }
  })
})
