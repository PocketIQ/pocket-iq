import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  add,
  apply,
  cornersFromEdges,
  dist,
  edgesFromCorners,
  homography,
  isClockwiseConvex,
  lerp,
  nearestOnLine,
  OUTLINE,
  sub,
  type Corners,
  type Edge,
  type PhotoGeometry,
  type Pt,
} from './geometry'

type Edges = [Edge, Edge, Edge, Edge]

const HANDLE_HIT_PX = 30 // how close a finger has to land to grab a handle
const LINE_HIT_PX = 24 // ... or a line
const LOUPE_PX = 132 // the zoomed preview's size
const LOUPE_ZOOM = 4 // how much bigger it shows things than the photo on screen
const LOUPE_LIFT_PX = 96 // drawn this far above the finger, so the finger doesn't hide it
const EDGE_NAMES = ['far rail', 'right rail', 'near rail', 'left rail']

type Drag = {
  pointerId: number
  edge: number
  handle: 0 | 1 | null // null: the whole line slides
  from: Pt // pointer, photo px, when the drag started
  start: Edges
}

/** A line through a-b, drawn a bit past both corners so it shows through the pockets. */
function extended(a: Pt, b: Pt, by = 0.06): [Pt, Pt] {
  return [lerp(a, b, -by), lerp(a, b, 1 + by)]
}

/** The photo with the four edges over it. Used full size and inside the zoomed preview. */
function Overlay({ url, size, edges, corners, active, px }: {
  url: string
  size: [number, number]
  edges: Edges
  corners: Corners | null
  active: number | null
  px: number // photo px per CSS px, to keep marks the same size on screen
}) {
  const toPhoto = corners && homography(OUTLINE, corners)
  // Checks: the side pockets sit at the long rails' true middles, and the playing area's
  // edge (the cushion noses) sits a cushion's width inside the outline.
  const marks = toPhoto ? [apply(toPhoto, [500, -20]), apply(toPhoto, [500, 520])] : []
  const inner = toPhoto ? ([[0, 0], [1000, 0], [1000, 500], [0, 500]] as Pt[]).map(p => apply(toPhoto, p)) : []
  return (
    <>
      <image href={url} x={0} y={0} width={size[0]} height={size[1]} preserveAspectRatio="none" />
      {inner.length > 0 && (
        <polygon
          points={inner.map(p => p.join(',')).join(' ')}
          fill="none"
          stroke="#fde047"
          strokeOpacity={0.7}
          strokeWidth={1}
          strokeDasharray="4 4"
          vectorEffect="non-scaling-stroke"
        />
      )}
      {edges.map((e, i) => {
        const a = corners ? corners[i] : e[0]
        const b = corners ? corners[(i + 1) % 4] : e[1]
        const [p, q] = extended(a, b)
        const on = active === i
        return (
          <g key={i}>
            <line x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} stroke="#000" strokeOpacity={0.6} strokeWidth={4} vectorEffect="non-scaling-stroke" />
            <line x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} stroke={on ? '#fde047' : '#22d3ee'} strokeWidth={on ? 2 : 1.5} vectorEffect="non-scaling-stroke" />
          </g>
        )
      })}
      {marks.map((m, i) => (
        <circle key={i} cx={m[0]} cy={m[1]} r={7 * px} fill="none" stroke="#f472b6" strokeWidth={2} vectorEffect="non-scaling-stroke" />
      ))}
      {corners?.map((c, i) => (
        <circle key={i} cx={c[0]} cy={c[1]} r={3 * px} fill="#22d3ee" />
      ))}
    </>
  )
}

/**
 * Line up the table's edges on the photo. The table's corners are cut away by the
 * pockets, so instead of corners there are 4 lines, one per rail, each with two handles;
 * a line can also be slid whole. The corners are where the lines cross.
 */
export function EdgeEditor({ url, geometry, corners: initial, onApply, onCancel }: {
  url: string
  geometry: PhotoGeometry
  corners: Corners
  onApply: (corners: Corners) => void
  onCancel: () => void
}) {
  const [edges, setEdges] = useState<Edges>(() => edgesFromCorners(initial))
  const [drag, setDrag] = useState<Drag | null>(null)
  const [finger, setFinger] = useState<{ client: Pt; focus: Pt } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [px, setPx] = useState(1) // photo px per CSS px
  const svg = useRef<SVGSVGElement>(null)

  const corners = useMemo(() => cornersFromEdges(edges), [edges])
  const [w, h] = geometry.size

  // Show the table and a margin around it, not the whole photo: it's bigger that way.
  const [view] = useState(() => {
    const xs = initial.map(c => c[0])
    const ys = initial.map(c => c[1])
    const m = 0.08 * Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
    const x0 = Math.max(0, Math.min(...xs) - m)
    const y0 = Math.max(0, Math.min(...ys) - m)
    const x1 = Math.min(w, Math.max(...xs) + m)
    const y1 = Math.min(h, Math.max(...ys) + m)
    return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) }
  })

  useLayoutEffect(() => {
    const el = svg.current
    if (!el) return
    const measure = () => {
      const m = el.getScreenCTM()
      if (m && m.a > 0) setPx(1 / m.a)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // The page behind shouldn't scroll while lining up
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [])

  function toPhoto(clientX: number, clientY: number): Pt {
    const m = svg.current?.getScreenCTM()
    if (!m) return [clientX, clientY]
    const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse())
    return [p.x, p.y]
  }

  function onPointerDown(e: React.PointerEvent<SVGSVGElement>) {
    if (drag) return
    const p = toPhoto(e.clientX, e.clientY)
    // A handle first, then the nearest line
    let best: { edge: number; handle: 0 | 1 | null; d: number } | null = null
    edges.forEach((edge, i) =>
      edge.forEach((q, k) => {
        const d = dist(p, q) / px
        if (d < HANDLE_HIT_PX && (!best || d < best.d)) best = { edge: i, handle: k as 0 | 1, d }
      }),
    )
    if (!best) {
      edges.forEach((edge, i) => {
        const d = nearestOnLine(p, edge[0], edge[1]).d / px
        if (d < LINE_HIT_PX && (!best || d < best.d)) best = { edge: i, handle: null, d }
      })
    }
    if (!best) return
    const { edge, handle } = best
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* synthetic events have no pointer to capture */
    }
    setError(null)
    setDrag({ pointerId: e.pointerId, edge, handle, from: p, start: edges })
    setFinger({ client: [e.clientX, e.clientY], focus: handle == null ? nearestOnLine(p, ...edges[edge]).at : edges[edge][handle] })
  }

  function onPointerMove(e: React.PointerEvent<SVGSVGElement>) {
    if (!drag || e.pointerId !== drag.pointerId) return
    const p = toPhoto(e.clientX, e.clientY)
    const move = sub(p, drag.from)
    const start = drag.start[drag.edge]
    const moved: Edge =
      drag.handle == null
        ? [add(start[0], move), add(start[1], move)]
        : drag.handle === 0
          ? [add(start[0], move), start[1]]
          : [start[0], add(start[1], move)]
    if (dist(moved[0], moved[1]) < 10 * px) return // the two handles can't meet
    const next = [...edges] as Edges
    next[drag.edge] = moved
    setEdges(next)
    const focus = drag.handle == null ? nearestOnLine(add(drag.from, move), ...moved).at : moved[drag.handle]
    setFinger({ client: [e.clientX, e.clientY], focus })
  }

  function onPointerUp(e: React.PointerEvent<SVGSVGElement>) {
    if (!drag || e.pointerId !== drag.pointerId) return
    setDrag(null)
    setFinger(null)
  }

  function done() {
    if (!corners || !isClockwiseConvex(corners)) {
      setError('Those lines don’t make a table shape. Put each one on its own rail.')
      return
    }
    onApply(corners)
  }

  // The zoomed preview: centered on what's being moved, above the finger
  let loupe = null
  if (finger) {
    const span = (LOUPE_PX * px) / LOUPE_ZOOM // photo px across the preview
    const [fx, fy] = finger.focus
    const left = Math.min(Math.max(finger.client[0] - LOUPE_PX / 2, 4), innerWidth - LOUPE_PX - 4)
    const above = finger.client[1] - LOUPE_LIFT_PX - LOUPE_PX
    const top = above >= 4 ? above : finger.client[1] + LOUPE_LIFT_PX / 2 // no room above: below
    loupe = (
      <div
        className="pointer-events-none fixed z-[80] overflow-hidden rounded-full border-2 border-white bg-black shadow-xl"
        style={{ left, top, width: LOUPE_PX, height: LOUPE_PX }}
        aria-hidden="true"
      >
        <svg viewBox={`${fx - span / 2} ${fy - span / 2} ${span} ${span}`} width={LOUPE_PX} height={LOUPE_PX}>
          <Overlay url={url} size={geometry.size} edges={edges} corners={corners} active={drag?.edge ?? null} px={px / LOUPE_ZOOM} />
          <path
            d={`M${fx - span / 10} ${fy}H${fx + span / 10}M${fx} ${fy - span / 10}V${fy + span / 10}`}
            stroke="#fff"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      </div>
    )
  }

  const handles = edges.flatMap((edge, i) => edge.map((p, k) => ({ p, i, k })))

  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-black text-white" role="dialog" aria-label="Line up the table’s edges">
      <div className="px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2 text-sm [@media(max-height:500px)]:pt-2 [@media(max-height:500px)]:pb-1">
        <p className="font-semibold">Line up the table’s edges</p>
        <p className="text-white/75 [@media(max-height:500px)]:hidden">
          Drag each blue line onto the edge where the cloth meets the wooden rail. Grab a dot to tilt a line, or the
          line to slide it. The pink circles should land on the side pockets, and the dashed line on the cushions’ edge.
          <span className="landscape:hidden"> Turn your phone sideways for a bigger view.</span>
        </p>
        <p className="hidden text-white/75 [@media(max-height:500px)]:block">
          Blue lines on the cloth’s outer edge, pink circles on the side pockets.
        </p>
      </div>
      <div className="relative min-h-0 flex-1">
        <svg
          ref={svg}
          viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
          preserveAspectRatio="xMidYMid meet"
          className="absolute inset-0 size-full touch-none select-none"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <Overlay url={url} size={geometry.size} edges={edges} corners={corners} active={drag?.edge ?? null} px={px} />
          {handles.map(({ p, i, k }) => (
            <circle
              key={`${i}-${k}`}
              cx={p[0]}
              cy={p[1]}
              r={9 * px}
              fill={drag?.edge === i ? '#fde047' : '#22d3ee'}
              fillOpacity={0.35}
              stroke={drag?.edge === i ? '#fde047' : '#22d3ee'}
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            >
              <title>{EDGE_NAMES[i]}</title>
            </circle>
          ))}
        </svg>
      </div>
      {error && (
        <p role="alert" className="mx-4 mb-2 rounded-lg bg-red-900/90 px-3 py-2 text-sm">
          {error}
        </p>
      )}
      <div className="grid grid-cols-3 gap-2 px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] [@media(max-height:500px)]:mx-auto [@media(max-height:500px)]:w-full [@media(max-height:500px)]:max-w-md [@media(max-height:500px)]:pb-2">
        <button
          type="button"
          onClick={() => {
            setEdges(edgesFromCorners(geometry.corners))
            setError(null)
          }}
          className="rounded-xl bg-white/10 py-3 text-sm [@media(max-height:500px)]:py-2 font-semibold active:bg-white/20"
        >
          Reset
        </button>
        <button type="button" onClick={onCancel} className="rounded-xl bg-white/10 py-3 text-sm [@media(max-height:500px)]:py-2 font-semibold active:bg-white/20">
          Cancel
        </button>
        <button type="button" onClick={done} className="rounded-xl bg-emerald-700 py-3 text-sm [@media(max-height:500px)]:py-2 font-semibold active:bg-emerald-800">
          Apply
        </button>
      </div>
      {loupe}
    </div>
  )
}
