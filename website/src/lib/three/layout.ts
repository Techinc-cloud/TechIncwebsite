/**
 * World layout and camera flight path.
 *
 * The world is a Sri Lankan city and its hinterland seen from the air: Colombo
 * towers round a lotus-shaped core, a port on the coast, tea slopes and paddy
 * between the districts.
 *
 * The world tells the story in five beats:
 *
 *   01 BEFORE       a DERELICT YARD to the north-west — a business with no
 *                   system at all: off-grid, unlit, unwired, nobody walking
 *   02 DEPARTMENTS  six DISTRICTS ringing the core, each a recognisable kind of
 *                   company — construction, warehousing, manufacturing,
 *                   accounts, sales, people — each tinted, each still separate
 *   03 THE CORE     the lotus tower at world origin: Frappe, one database
 *   04 WIRING       the conduits light in sequence, one department at a time
 *   05 AFTER        the same city as beat 02, seen from above, fully connected
 *
 * An ASCENT beyond the ring carries the five NXTGEN phases, visible from the
 * final overhead.
 *
 * KEYFRAMES is the single source of truth for the flight. Its length and order
 * must match the stage list rendered by components/sections/Journey.astro.
 */

import { CatmullRomCurve3, Vector3 } from 'three'

import type { PropName } from './props'
import type { MatKey } from './surfaces'

/* -------------------------------------------------------------------------- */
/*  Places                                                                     */
/* -------------------------------------------------------------------------- */

export interface Mix {
  prop: PropName
  count: number
}

export interface District {
  key: string
  label: string
  /** Which camera stage frames this district. Two districts share each stage. */
  stage: string
  at: Vector3
  /** Footprint radius for prop scatter. */
  radius: number
  seed: number
  /** Prop mix, resolved against the library in city.ts. */
  mix: Mix[]
  /** Height the conduit terminates at. */
  anchorHeight: number
  /**
   * Faint district tint for the paving. The conduit takes the same hue at full
   * strength.
   */
  accent: number
  /** Ground finish of the apron. Tinted paving when omitted. */
  ground?: MatKey
  /** How many people walk this district. */
  crowd: number
}

export const CORE = { at: new Vector3(0, 0, 0), height: 46 }

export const DISTRICTS: District[] = [
  {
    key: 'construction',
    label: 'Construction & Projects',
    stage: 'departments',
    at: new Vector3(-196, 0, 52),
    radius: 60,
    ground: 'laterite',
    seed: 6449,
    anchorHeight: 15,
    accent: 0xe2b184, // terracotta — work in progress
    crowd: 22,
    mix: [
      { prop: 'crane', count: 3 },
      { prop: 'scaffoldFrame', count: 4 },
      { prop: 'siteHuts', count: 2 },
      { prop: 'containerStack', count: 1 },
      { prop: 'palletYard', count: 2 },
      { prop: 'truck', count: 3 },
      { prop: 'tuktuk', count: 3 },
      { prop: 'palm', count: 8 },
    ],
  },
  {
    key: 'warehousing',
    label: 'Warehousing & Distribution',
    stage: 'departments',
    at: new Vector3(96, 0, -150),
    radius: 64,
    seed: 3163,
    anchorHeight: 13,
    accent: 0xbfd6ae, // sage — movement and flow
    crowd: 20,
    mix: [
      { prop: 'warehouse', count: 4 },
      { prop: 'containerStack', count: 4 },
      { prop: 'rackRow', count: 3 },
      { prop: 'gantryCrane', count: 1 },
      { prop: 'palletYard', count: 2 },
      { prop: 'truck', count: 6 },
      { prop: 'palm', count: 6 },
    ],
  },
  {
    key: 'manufacturing',
    label: 'Manufacturing',
    stage: 'departments',
    at: new Vector3(-78, 0, -168),
    radius: 66,
    seed: 2087,
    anchorHeight: 14,
    accent: 0xe3cb98, // warm sand — heat and process
    crowd: 24,
    mix: [
      { prop: 'sawtoothFactory', count: 3 },
      { prop: 'teaFactory', count: 1 },
      { prop: 'chimney', count: 2 },
      { prop: 'siloCluster', count: 1 },
      { prop: 'tank', count: 2 },
      { prop: 'conveyor', count: 1 },
      { prop: 'truck', count: 4 },
      { prop: 'tree', count: 8 },
      { prop: 'palm', count: 8 },
    ],
  },
  {
    key: 'accounts',
    label: 'Finance & Accounts',
    stage: 'departments',
    at: new Vector3(188, 0, 18),
    radius: 56,
    seed: 1041,
    anchorHeight: 16,
    accent: 0xb4cfe4, // cool blue — the ledger
    crowd: 18,
    mix: [
      { prop: 'roundTower', count: 1 },
      { prop: 'landmarkTower', count: 2 },
      { prop: 'colonialBlock', count: 1 },
      { prop: 'officeTower', count: 5 },
      { prop: 'plaza', count: 1 },
      { prop: 'tuktuk', count: 6 },
      { prop: 'tree', count: 8 },
      { prop: 'palm', count: 16 },
    ],
  },
  {
    key: 'sales',
    label: 'Sales & CRM',
    stage: 'departments',
    at: new Vector3(152, 0, 168),
    radius: 56,
    seed: 4271,
    anchorHeight: 17,
    accent: 0xcbb9e4, // violet — the pipeline
    crowd: 24,
    mix: [
      { prop: 'landmarkTower', count: 1 },
      { prop: 'officeTower', count: 5 },
      { prop: 'storefrontRow', count: 2 },
      { prop: 'plaza', count: 1 },
      { prop: 'kade', count: 3 },
      { prop: 'bus', count: 2 },
      { prop: 'tuktuk', count: 8 },
      { prop: 'palm', count: 16 },
      { prop: 'tree', count: 6 },
    ],
  },
  {
    key: 'people',
    label: 'HR & Payroll',
    stage: 'departments',
    at: new Vector3(-58, 0, 182),
    radius: 60,
    ground: 'lawn',
    seed: 5393,
    anchorHeight: 12,
    accent: 0xa9dcd4, // teal — people
    crowd: 34,
    mix: [
      { prop: 'campusBlock', count: 2 },
      { prop: 'pavilion', count: 1 },
      { prop: 'house', count: 5 },
      { prop: 'plaza', count: 1 },
      { prop: 'frangipani', count: 14 },
      { prop: 'palm', count: 18 },
      { prop: 'tree', count: 10 },
    ],
  },
]

/* -------------------------------------------------------------------------- */
/*  Outposts — the outer ring                                                  */
/* -------------------------------------------------------------------------- */

export interface Outpost {
  key: string
  label: string
  at: Vector3
  radius: number
  seed: number
  accent: number
  /** How many people walk it. */
  crowd: number
  /** Shown in explore mode once you are standing inside its footprint. */
  blurb: string
  mix: Mix[]
  /** Hand-placed pieces, offset from `at`, laid before the random mix. */
  fixed?: { prop: PropName; dx: number; dz: number; yaw: number }[]
  /** Ground finish of the apron. Tinted paving when omitted. */
  ground?: MatKey
  /** Index of the DISTRICT this outpost is served by, for its access road. */
  servedBy: number
}

/**
 * Six places beyond the department ring.
 *
 * The six DISTRICTS are the departments inside one company — that is the story
 * the scroll tells, and nothing may be added to them without breaking the "six
 * places, six versions of the truth" beat the copy is built on.
 *
 * These are something else: the industries we implement for, as places. They sit
 * outside the ring, carry no conduits (they are not departments of the same
 * company), and exist for two reasons. From above they give the model a horizon,
 * so the ring reads as the centre of somewhere rather than as an object floating
 * on a blank plane. On foot and in the air they are the reason to travel — an
 * explorer who can cross the map in ten seconds needs somewhere at the far end
 * of it worth arriving at.
 *
 * Positions are checked against every district, the derelict yard and the ascent
 * for footprint clearance, and all fit inside the ±560 shadow frustum.
 */
export const OUTPOSTS: Outpost[] = [
  {
    key: 'port',
    label: 'The port — import & export',
    at: new Vector3(352, 0, -300),
    radius: 92,
    ground: 'concrete',
    seed: 3301,
    accent: 0xc9dced,
    crowd: 26,
    servedBy: 1, // warehousing
    blurb:
      'Purchase Orders arriving as steel. Landed cost is freight, duty and clearing allocated back to the item, not absorbed into overhead.',
    // Cranes along the quay, boom out over the water; the ship lies alongside.
    fixed: [
      { prop: 'quayCrane', dx: -45, dz: -31, yaw: (3 * Math.PI) / 4 },
      { prop: 'quayCrane', dx: -7, dz: 7, yaw: (3 * Math.PI) / 4 },
      { prop: 'quayCrane', dx: 31, dz: 45, yaw: (3 * Math.PI) / 4 },
      { prop: 'shipHull', dx: 27, dz: -27, yaw: -Math.PI / 4 },
      { prop: 'lighthouse', dx: 66, dz: 70, yaw: 0 },
    ],
    mix: [
      { prop: 'containerStack', count: 12 },
      { prop: 'warehouse', count: 2 },
      { prop: 'gantryCrane', count: 2 },
      { prop: 'truck', count: 8 },
      { prop: 'palm', count: 8 },
    ],
  },
  {
    key: 'retail',
    label: 'The high street — retail & e-commerce',
    at: new Vector3(-372, 0, 96),
    radius: 68,
    seed: 5527,
    accent: 0xead6d6,
    crowd: 44,
    servedBy: 0, // nearest: a road from sales would cut through people
    blurb:
      'One stock position across counter, warehouse and web. The POS sale and the online order write the same Stock Ledger Entry.',
    mix: [
      { prop: 'storefrontRow', count: 5 },
      { prop: 'colonialBlock', count: 1 },
      { prop: 'plaza', count: 1 },
      { prop: 'kade', count: 6 },
      { prop: 'tuktuk', count: 14 },
      { prop: 'bus', count: 3 },
      { prop: 'tree', count: 10 },
      { prop: 'palm', count: 18 },
    ],
  },
  {
    key: 'health',
    label: 'The hospital — healthcare',
    at: new Vector3(-268, 0, 330),
    radius: 66,
    ground: 'lawn',
    seed: 7717 ^ 0x11,
    accent: 0xd4e6e0,
    crowd: 38,
    servedBy: 5, // people
    blurb:
      'Pharmacy stock with expiry control, and clinical billing that reaches finance without a second system in between.',
    mix: [
      { prop: 'hospitalBlock', count: 1 },
      { prop: 'campusBlock', count: 1 },
      { prop: 'officeTower', count: 2 },
      { prop: 'house', count: 3 },
      { prop: 'tuktuk', count: 5 },
      { prop: 'tree', count: 12 },
      { prop: 'palm', count: 18 },
    ],
  },
  {
    key: 'campus',
    label: 'The campus — education',
    at: new Vector3(60, 0, 392),
    radius: 78,
    ground: 'lawn',
    seed: 6151,
    accent: 0xdde3cd,
    crowd: 52,
    servedBy: 5, // people
    blurb:
      'Admissions, fee schedules and staff payroll on one platform, so the arrears report and the ledger agree by construction.',
    mix: [
      { prop: 'cricketGround', count: 1 },
      { prop: 'clockHall', count: 1 },
      { prop: 'campusBlock', count: 2 },
      { prop: 'pavilion', count: 1 },
      { prop: 'tree', count: 20 },
      { prop: 'palm', count: 18 },
      { prop: 'frangipani', count: 10 },
    ],
  },
  {
    key: 'energy',
    label: 'The utility — power & process',
    at: new Vector3(-130, 0, -372),
    radius: 72,
    ground: 'laterite',
    seed: 4409,
    accent: 0xe4dfc8,
    crowd: 14,
    servedBy: 2, // manufacturing
    blurb:
      'Assets with maintenance schedules, meters and consumption booked against cost centres rather than estimated at year end.',
    mix: [
      { prop: 'solarField', count: 6 },
      { prop: 'tank', count: 4 },
      { prop: 'pipeRack', count: 2 },
      { prop: 'chimney', count: 3 },
      { prop: 'siteHuts', count: 2 },
      { prop: 'teaFactory', count: 1 },
      { prop: 'tree', count: 10 },
      { prop: 'palm', count: 8 },
    ],
  },
  {
    key: 'depot',
    label: 'The depot — fleet & field service',
    at: new Vector3(398, 0, 66),
    radius: 64,
    seed: 2963,
    accent: 0xdcd9e6,
    crowd: 20,
    servedBy: 3, // accounts
    blurb:
      'Vehicles as Assets, jobs as Maintenance Visits, parts issued from stock. The van that leaves here bills from the same record.',
    mix: [
      { prop: 'waterTower', count: 1 },
      { prop: 'fuelStation', count: 1 },
      { prop: 'warehouse', count: 2 },
      { prop: 'bus', count: 9 },
      { prop: 'truck', count: 6 },
      { prop: 'tuktuk', count: 8 },
      { prop: 'siteHuts', count: 1 },
      { prop: 'palm', count: 10 },
    ],
  },
]

/**
 * Pylon runs across the open ground.
 *
 * Each is a straight line of towers from the utility outpost toward a district.
 * A line of identical objects receding into the distance is the cheapest way to
 * give a large empty plane a sense of scale, which a random scatter never does.
 */
export const PYLON_LINES: { from: Vector3; to: Vector3; count: number }[] = [
  { from: new Vector3(-130, 0, -372), to: new Vector3(-78, 0, -168), count: 5 },
  { from: new Vector3(-130, 0, -372), to: new Vector3(96, 0, -150), count: 7 },
]

/**
 * The derelict yard: the same prop library, deliberately mis-organised.
 * Scattered off-grid, unwired, and — pointedly — nobody walking in it.
 */
export const DERELICT = {
  at: new Vector3(-306, 0, -268),
  radius: 62,
  seed: 7717,
  mix: [
    { prop: 'warehouse', count: 2 },
    { prop: 'storefrontRow', count: 1 },
    { prop: 'house', count: 4 },
    { prop: 'officeTower', count: 1 },
    { prop: 'containerStack', count: 1 },
    { prop: 'brokenPipe', count: 5 },
    { prop: 'tree', count: 8 },
  ] satisfies Mix[],
}

/** Five roof gardens climbing away to the south-east: the NXTGEN phases. */
export const ASCENT = {
  start: new Vector3(258, 6.8, 200),
  step: new Vector3(26, 6.8, 46),
  count: 5,
  size: 30,
}

/** The ocean is one great disc, so the coast past the port is a natural curve.
 *  Its edge runs through the port's position, along the quay. */
export const SEA = { at: new Vector3(719, 0, -667), radius: 519 }

/** A city lake between the finance district and the port road. */
export const LAKE = { at: new Vector3(268, 0, -98), radius: 40 }

/** One-off landmarks in open country. */
export const LANDMARKS: { prop: PropName; at: Vector3; yaw: number; clear: number }[] = [
  { prop: 'stupa', at: new Vector3(-292, 0, 212), yaw: 0, clear: 36 },
  { prop: 'rockFortress', at: new Vector3(-560, 0, -96), yaw: 0.5, clear: 82 },
]

/** Big enough that its edge is always beyond the far end of the fog. */
export const GROUND_SIZE = 8000

/* -------------------------------------------------------------------------- */
/*  Camera keyframes                                                           */
/* -------------------------------------------------------------------------- */

export interface Keyframe {
  key: string
  pos: [number, number, number]
  look: [number, number, number]
  fov?: number
  /** 0 day, 1 dusk. The city lights up as it is connected. */
  dusk: number
}

/**
 * One keyframe per scroll stage: six frames, being the hero plus five stages.
 *
 * The two district stops each sit back far enough to hold *both* districts of
 * their pair in frame, aimed at the midpoint between them. Each is offset
 * perpendicular to the conduit routes — a camera sitting on a route flies
 * through the tube and fills the frame with a white bar.
 */
export const KEYFRAMES: Keyframe[] = [
  // 00 — establishing. Whole site, model low in frame so the headline owns the
  // upper half.
  { key: 'origin', pos: [262, 300, 412], look: [0, 96, 0], fov: 38, dusk: 0 },

  // 01 — BEFORE. Down among the derelict yard: off-grid, unlit, unwired.
  { key: 'problem', pos: [-222, 74, -178], look: [-306, 10, -268], fov: 44, dusk: 0.1 },

  // 02 — DEPARTMENTS. High and wide over the whole ring, so all six read at
  // once as separate, tinted, unconnected places. The core is deliberately not
  // the subject yet.
  { key: 'departments', pos: [-16, 330, 396], look: [-4, 6, 6], fov: 40, dusk: 0.25 },

  // 03 — THE CORE. Drop in beside the tower.
  { key: 'core', pos: [92, 62, 102], look: [0, 31, 0], fov: 40, dusk: 0.6 },

  // 04 — WIRING. Pull back to mid-height on the opposite side, where the
  // conduits leaving the core are the dominant shape in frame.
  { key: 'connected', pos: [-104, 158, -66], look: [40, 10, 40], fov: 46, dusk: 1 },

  // 05 — AFTER. A true overhead: the same city as stage 02, now fully lit.
  { key: 'unified', pos: [96, 392, 356], look: [-8, 0, 24], fov: 34, dusk: 0.9 },
]

export const STAGE_KEYS = KEYFRAMES.map((k) => k.key)
export const STAGE_COUNT = KEYFRAMES.length

/* -------------------------------------------------------------------------- */
/*  Curves                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * `centripetal` parameterisation matters here. The keyframes are unevenly
 * spaced — the climb to the 392-unit overhead is several times a district hop —
 * and uniform Catmull-Rom overshoots badly on uneven spacing, which would swing
 * the camera through the ground.
 */
export function buildCameraCurves(): { path: CatmullRomCurve3; lookAt: CatmullRomCurve3 } {
  return {
    path: new CatmullRomCurve3(
      KEYFRAMES.map((k) => new Vector3(...k.pos)),
      false,
      'centripetal',
      0.5,
    ),
    lookAt: new CatmullRomCurve3(
      KEYFRAMES.map((k) => new Vector3(...k.look)),
      false,
      'centripetal',
      0.5,
    ),
  }
}

/**
 * Which stage a progress value sits in, and how far through it.
 *
 * The curve is sampled with `getPoint(u)`, not `getPointAt(u)`. `getPointAt`
 * normalises by arc length, giving constant camera *speed* — which would mean
 * each stage of copy covered a different amount of the story. `getPoint` gives
 * every segment an equal share of u, so one stage of scroll is always exactly
 * one stage of narrative, and speed varies instead. That varying speed is what
 * makes the long moves feel like flight.
 */
export function stageAt(progress: number): { index: number; local: number } {
  const span = 1 / (STAGE_COUNT - 1)
  const raw = Math.max(0, Math.min(0.999999, progress)) / span
  const index = Math.floor(raw)
  return { index, local: raw - index }
}

/**
 * Which keyframe's *copy* should be showing — which is not the same question as
 * which curve segment the camera is on.
 *
 * `stageAt` answers the camera's question: six keyframes make five segments, so
 * it returns 0–4 and the final keyframe is only ever a segment's endpoint. Used
 * for the copy that would mean the last beat never becomes current — you would
 * reach the closing overhead with the previous stage still highlighted.
 *
 * The narrative question is "which keyframe am I at", so this rounds to the
 * nearest one. Every beat gets an equal share of the scroll, including the last.
 */
export function narrativeStage(progress: number): number {
  const p = Math.max(0, Math.min(1, progress))
  return Math.round(p * (STAGE_COUNT - 1))
}

export function fovAt(progress: number): number {
  const { index, local } = stageAt(progress)
  const a = KEYFRAMES[index]?.fov ?? 38
  const b = KEYFRAMES[Math.min(index + 1, STAGE_COUNT - 1)]?.fov ?? a
  return a + (b - a) * local
}

/**
 * How lit a district's conduit should be at this progress, 0→1.
 *
 * Keyed on the district's *stage*, not its own name, so both districts in a pair
 * light together — which is exactly the point being made: Buying, Manufacturing
 * and Stock are one flow, not three separate features.
 *
 * Lighting starts slightly before arrival so the pulse leads the viewer in, and
 * once lit a conduit stays lit — so by the overhead the whole network is glowing
 * at once, which is the payoff the copy promises.
 */
export const WIRING_STAGE = 'connected'

/**
 * How lit district `index` of `total` should be at this progress, 0→1.
 *
 * All six conduits belong to the wiring stage, but they light *in sequence*
 * across it rather than together — you watch the departments join one at a time,
 * which is the beat the copy is describing. Each gets its own slice of the stage
 * with a slight overlap, so the wiring reads as a continuous sweep rather than
 * six separate switches.
 *
 * Lighting begins a little before the camera arrives, so the first pulse leads
 * the viewer in; and once lit a conduit stays lit, so by the final overhead the
 * whole network is glowing at once. That is the payoff the last stage promises.
 */
export function conduitLevel(index: number, total: number, progress: number): number {
  const stageIndex = STAGE_KEYS.indexOf(WIRING_STAGE)
  if (stageIndex < 0) return 0

  const span = 1 / (STAGE_COUNT - 1)
  // Begin just before the stage starts; finish just before it ends.
  const stageStart = (stageIndex - 0.85) * span
  const stageEnd = (stageIndex - 0.05) * span

  const slice = (stageEnd - stageStart) / total
  const from = stageStart + slice * index
  // 1.9 slices each, so consecutive districts overlap and the sweep is smooth.
  const to = from + slice * 1.9

  if (progress <= from) return 0
  if (progress >= to) return 1
  return (progress - from) / (to - from)
}

export function duskAt(progress: number): number {
  const { index, local } = stageAt(progress)
  const a = KEYFRAMES[index]!.dusk
  return a + (KEYFRAMES[index + 1]!.dusk - a) * local
}

/** How much colour is drained from the picture: all of it belongs to the "before" stage. */
export function drainAt(progress: number): number {
  const away = Math.abs(progress * (STAGE_COUNT - 1) - STAGE_KEYS.indexOf('problem'))
  return Math.max(0, 1 - away) * 0.45
}
