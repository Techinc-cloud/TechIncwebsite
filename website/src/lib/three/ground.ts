/**
 * The lie of the land: where things may stand, and how high the ground is there.
 *
 * Open country rolls; anything built on stays level. The height is a plain
 * function evaluated while the city is generated, so displaced terrain costs
 * nothing per frame. The lite tier, which has no open country, stays flat.
 */

import { Vector3 } from 'three'

import {
  ASCENT,
  CORE,
  DERELICT,
  DISTRICTS,
  LAKE,
  LANDMARKS,
  OUTPOSTS,
  PYLON_LINES,
  SEA,
} from './layout'

export interface Route {
  from: Vector3
  to: Vector3
}

/** Every road: the core to each department, each department to its outpost. */
export const ROUTES: Route[] = [
  ...DISTRICTS.map((d) => ({ from: CORE.at, to: d.at })),
  ...OUTPOSTS.map((o) => ({ from: DISTRICTS[o.servedBy]!.at, to: o.at })),
]

/** Roads stop this far short of the centre of whatever they serve. */
export const ROAD_INSET = 28

const lineDistance = (lines: Route[], inset: number, x: number, z: number): number => {
  let best = Infinity
  for (const { from, to } of lines) {
    const dx = to.x - from.x
    const dz = to.z - from.z
    const len = Math.hypot(dx, dz)
    const end = inset / len
    const t = ((x - from.x) * dx + (z - from.z) * dz) / (len * len)
    const k = Math.min(1 - end, Math.max(end, t))
    best = Math.min(best, Math.hypot(x - from.x - dx * k, z - from.z - dz * k))
  }
  return best
}

export const roadDistance = (x: number, z: number): number => lineDistance(ROUTES, ROAD_INSET, x, z)

export const seaDistance = (x: number, z: number): number =>
  Math.hypot(x - SEA.at.x, z - SEA.at.z) - SEA.radius

/** Everything with an address. */
export const PLACES: { at: Vector3; radius: number }[] = [
  { at: CORE.at, radius: 84 },
  { at: DERELICT.at, radius: DERELICT.radius * 1.2 },
  { at: LAKE.at, radius: LAKE.radius + 4 },
  ...DISTRICTS,
  ...OUTPOSTS,
  ...LANDMARKS.map((l) => ({ at: l.at, radius: l.clear })),
  ...Array.from({ length: ASCENT.count }, (_, i) => ({
    at: ASCENT.start.clone().addScaledVector(ASCENT.step, i),
    radius: ASCENT.size * 0.7,
  })),
]

/** Level pads for what the countryside adds. Refilled by every build. */
let pads: [x: number, z: number, r: number][] = []
let grid: Float32Array | null = null
export const resetLand = (): void => {
  pads = []
  grid = null
}
export const levelPad = (x: number, z: number, r: number): void => void pads.push([x, z, r])

/** Metres to the nearest thing that needs level ground; negative inside it. */
export function openness(x: number, z: number): number {
  let d = Math.min(roadDistance(x, z) - 6, lineDistance(PYLON_LINES, 0, x, z) - 6, seaDistance(x, z) - 46)
  for (const p of PLACES) d = Math.min(d, Math.hypot(x - p.at.x, z - p.at.z) - p.radius * 1.3)
  for (const [px, pz, r] of pads) d = Math.min(d, Math.hypot(x - px, z - pz) - r)
  return d
}

/** Rolling country reaches this far from the centre; beyond it is flat to the haze. */
export const ROLLING = 800
export const MAX_HEIGHT = 8

const ease = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Height of the ground. Zero on anything built. */
function groundAt(x: number, z: number): number {
  const rim = Math.max(Math.abs(x), Math.abs(z))
  if (rim > ROLLING - 20) return 0
  const swell =
    3.4 +
    2.2 * Math.sin(x * 0.021 + 1.3) * Math.cos(z * 0.018) +
    1.5 * Math.sin((x + z) * 0.034 + 2) +
    0.8 * Math.sin(x * 0.052 - z * 0.047)
  if (swell <= 0) return 0
  return Math.min(swell, MAX_HEIGHT) * ease(2, 48, openness(x, z)) * ease(ROLLING - 20, ROLLING - 140, rim)
}

/** Cells across the terrain mesh. */
export const LAND_CELLS = 110

/** Measure the land once every level pad is in, so mesh, trees, grass and feet agree. */
export function surveyLand(): void {
  const n = LAND_CELLS + 1
  grid = new Float32Array(n * n)
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++)
      grid[j * n + i] = groundAt((i / LAND_CELLS - 0.5) * ROLLING * 2, (j / LAND_CELLS - 0.5) * ROLLING * 2)
}

/** Height of the land as drawn, between the mesh's own corners. Zero until surveyed. */
export function landAt(x: number, z: number): number {
  if (!grid) return 0
  const n = LAND_CELLS + 1
  const u = (x / (ROLLING * 2) + 0.5) * LAND_CELLS
  const v = (z / (ROLLING * 2) + 0.5) * LAND_CELLS
  if (u < 0 || v < 0 || u >= LAND_CELLS || v >= LAND_CELLS) return 0
  const i = Math.floor(u)
  const j = Math.floor(v)
  const at = (di: number, dj: number) => grid![(j + dj) * n + i + di]!
  const a = at(0, 0) + (at(1, 0) - at(0, 0)) * (u - i)
  const b = at(0, 1) + (at(1, 1) - at(0, 1)) * (u - i)
  return a + (b - a) * (v - j)
}
