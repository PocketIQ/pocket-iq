// Mirrors CONTRACT.md. If you change one, change the other.
import type { PhotoGeometry } from './geometry'

export type BallType = 'cue' | 'eight' | 'solid' | 'stripe'

export interface Ball {
  id: number | null // 1-15, null for the cue ball or when unknown
  type: BallType
  x: number // table coords, 0..table.width
  y: number // table coords, 0..table.height
  confidence: number // 0..1
}

export interface AnalyzeResponse {
  table: { width: number; height: number }
  ball_radius: number
  balls: Ball[]
}

// ---------------------------------------------------------------- games (8-ball)
export type Group = 'solid' | 'stripe' | null // null = table still open

export interface Player {
  name: string
  group: Group
}

export interface ShotEvent {
  t: number
  player: string
  pocketed: number[]
  scratch: boolean
  result: 'continues' | 'turn passes' | 'won' | 'lost'
  intended: IntendedShot | null // the shot they went for
  made: boolean | null // whether its target went in
  coached: boolean
  photo: number // the photo that showed this shot's result
  advice: { target_ball: number | null; pocket: string | null; made: boolean } | null
}

/** One pocketed ball, in the order they went in. */
export interface GutterEntry {
  ball: number // 1-15
  by: 0 | 1 | null // index into players it counts for; null = no one (the break, or not counted)
  member: string | null // team mode: which teammate (the app sets it; the game only knows sides)
  photo: number | null // the photo whose shot pocketed it; null = added by hand
  open: boolean // the table was still open, so it can't be the wrong group's ball
}

export interface Game {
  id: string
  players: [Player, Player]
  turn: 0 | 1
  winner: 0 | 1 | null
  balls: Record<string, 'on' | 'sunk'> // "cue", "1".."15"
  history: ShotEvent[]
  gutter: GutterEntry[]
  // The latest photo's layout (what the correction editor shows); null before the first photo
  layout: { n: number; balls: Ball[]; intended: IntendedShot | null } | null
}

export interface GameAnalyzeResponse extends AnalyzeResponse {
  missing: string[] // in play, not seen now or in the previous photo: probably hidden
  rejected: Ball[] // detections that matched no ball still in play
  shot: ShotEvent | null // the shot this photo revealed; null for the first photo or no change
  game: Game
  // Not saved yet: `game` is what it would be with this photo. Confirming the layout saves it
  pending?: boolean
  // Fresh photos only: where the table's edges were found in it (see geometry.ts)
  geometry?: PhotoGeometry
}

/** One ball in a corrected layout: its identity is trusted as given. */
export interface LayoutBall {
  id: number | null // null = cue ball
  type?: BallType // send 'cue' for the cue ball
  x: number
  y: number
}

export interface IntendedShot {
  target: number
  pocket: string
  kind: 'direct' | 'bank'
  cut_angle: number
}

/** Spin and power numbers (CONTRACT.md "Spin and power"). */
export interface ShotPhysics {
  planned: boolean // true: power and spin were picked for position
  power: number // 0 (barely moving) .. 1 (hard break)
  spin: { x: number; y: number } // each -1..1; x: left/right english, y: draw (-) / follow (+)
  cue_path: { x: number; y: number }[] // cue ball start -> contact -> where it stops
  cue_stop: { x: number; y: number }
  object_path: { x: number; y: number }[]
  scratch: boolean
  next_shot?: { target_ball: number; pocket: string; cut_angle: number } | null
}
