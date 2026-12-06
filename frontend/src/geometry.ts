// Photo geometry for the table-edge editor: points, lines and the 4-point homography.
// The table's edges in the photo are the felt outline vision.py fits: where the cushion's
// cloth meets the wooden rail, CUSHION units outside the playing area.

export type Pt = [number, number]
/** The outline's corners in photo px: top-left, top-right, bottom-right, bottom-left. */
export type Corners = [Pt, Pt, Pt, Pt]

/** What a photo's reading says about where the table is (finish_photo's `geometry`). */
export interface PhotoGeometry {
  size: [number, number] // the photo's px, as Python saw it
  corners: Corners
}

export const CUSHION = 20 // vision.CUSHION_WIDTH
const TABLE_W = 1000
const TABLE_H = 500

/** The outline's corners in table units (vision.outline_table_corners). */
export const OUTLINE: Corners = [
  [-CUSHION, -CUSHION],
  [TABLE_W + CUSHION, -CUSHION],
  [TABLE_W + CUSHION, TABLE_H + CUSHION],
  [-CUSHION, TABLE_H + CUSHION],
]

export const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]]
export const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]]
export const scale = (a: Pt, k: number): Pt => [a[0] * k, a[1] * k]
export const lerp = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
export const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** Where the lines through a1-a2 and b1-b2 cross; null if (nearly) parallel. */
export function intersect(a1: Pt, a2: Pt, b1: Pt, b2: Pt): Pt | null {
  const d1 = sub(a2, a1)
  const d2 = sub(b2, b1)
  const den = d1[0] * d2[1] - d1[1] * d2[0]
  if (Math.abs(den) < 1e-9 * (Math.hypot(...d1) * Math.hypot(...d2) || 1)) return null
  const w = sub(b1, a1)
  const t = (w[0] * d2[1] - w[1] * d2[0]) / den
  return add(a1, scale(d1, t))
}

/** The point on the line through a-b nearest p, and how far p is from it. */
export function nearestOnLine(p: Pt, a: Pt, b: Pt): { at: Pt; d: number } {
  const d = sub(b, a)
  const len2 = d[0] * d[0] + d[1] * d[1] || 1
  const t = ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / len2
  const at = add(a, scale(d, t))
  return { at, d: dist(p, at) }
}

export type Matrix = number[] // 3x3, row-major

/** The homography taking each of `from` onto `to` (4 points each). */
export function homography(from: Corners, to: Corners): Matrix | null {
  // h33 = 1: 8 unknowns, 2 equations per point
  const A: number[][] = []
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i]
    const [u, v] = to[i]
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u])
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v])
  }
  // Gaussian elimination with partial pivoting
  for (let c = 0; c < 8; c++) {
    let p = c
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r
    if (Math.abs(A[p][c]) < 1e-12) return null
    ;[A[c], A[p]] = [A[p], A[c]]
    for (let r = 0; r < 8; r++) {
      if (r === c) continue
      const k = A[r][c] / A[c][c]
      for (let j = c; j < 9; j++) A[r][j] -= k * A[c][j]
    }
  }
  return [...A.map((row, i) => row[8] / A[i][i]), 1]
}

export function apply(m: Matrix, [x, y]: Pt): Pt {
  const w = m[6] * x + m[7] * y + m[8]
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w]
}

/** A convex quad going clockwise on screen (y down), like the table's corners. */
export function isClockwiseConvex(c: Corners): boolean {
  for (let i = 0; i < 4; i++) {
    const a = c[i]
    const b = c[(i + 1) % 4]
    const d = c[(i + 2) % 4]
    const cross = (b[0] - a[0]) * (d[1] - b[1]) - (b[1] - a[1]) * (d[0] - b[0])
    if (!(cross > 0)) return false
  }
  return true
}

/** Edge i runs corners[i] -> corners[i + 1]: top, right, bottom, left. */
export type Edge = [Pt, Pt]

/** Two grab points on each edge, a quarter of the way in from its ends, clear of the pockets. */
export function edgesFromCorners(c: Corners): [Edge, Edge, Edge, Edge] {
  return [0, 1, 2, 3].map(i => {
    const a = c[i]
    const b = c[(i + 1) % 4]
    return [lerp(a, b, 0.25), lerp(a, b, 0.75)] as Edge
  }) as [Edge, Edge, Edge, Edge]
}

/** Corner i is where edge i - 1 meets edge i. Null if two neighbors are parallel. */
export function cornersFromEdges(e: [Edge, Edge, Edge, Edge]): Corners | null {
  const out: Pt[] = []
  for (let i = 0; i < 4; i++) {
    const prev = e[(i + 3) % 4]
    const p = intersect(prev[0], prev[1], e[i][0], e[i][1])
    if (!p) return null
    out.push(p)
  }
  return out as Corners
}
