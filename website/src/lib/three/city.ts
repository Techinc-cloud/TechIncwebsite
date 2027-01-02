/**
 * Assembles the world: decides where everything goes, and hands the placements to
 * the instancing batch. Nothing here builds a mesh per building.
 *
 * There are no authored 3D models in this project. Every structure is generated
 * from a seed, so the layout is identical on every load and the download is a few
 * kilobytes of code rather than megabytes of GLTF.
 */

import {
  CircleGeometry,
  Color,
  Euler,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
} from 'three'

import {
  PLACES,
  ROAD_INSET,
  ROLLING,
  ROUTES,
  LAND_CELLS,
  landAt,
  levelPad,
  resetLand,
  roadDistance,
  seaDistance,
  surveyLand,
} from './ground'
import { PropBatch, bakePieces, type Leaves } from './instancing'
import {
  ASCENT,
  CORE,
  DERELICT,
  DISTRICTS,
  GROUND_SIZE,
  LAKE,
  LANDMARKS,
  OUTPOSTS,
  PYLON_LINES,
  SEA,
  type Mix,
} from './layout'
import { PYLON_HEIGHT, TURBINE_HEIGHT, box, type Piece, type PropName } from './props'
import { rng, type Rng } from './rng'
import { LOOKS, type MatKey } from './surfaces'

/** Carriageway is 7m; this is how far from its centreline nothing may be built. */
const ROAD_HALF = 5
const UP = new Vector3(0, 1, 0)
const at = (x: number, z: number, yaw: number, scale = 1, y = 0): Matrix4 =>
  new Matrix4().compose(
    new Vector3(x, y, z),
    new Quaternion().setFromAxisAngle(UP, yaw),
    new Vector3(scale, scale, scale),
  )

/* -------------------------------------------------------------------------- */
/*  Siting                                                                     */
/* -------------------------------------------------------------------------- */

interface Rect {
  x: number
  z: number
  hx: number
  hz: number
}

/** Props light enough to stand among buildings wherever there is a gap. */
const SMALL: ReadonlySet<PropName> = new Set<PropName>([
  'palm', 'tree', 'frangipani', 'tuktuk', 'bus', 'truck', 'kade', 'brokenPipe',
])

/** A gentle per-building wash, so repeats of a prototype never match exactly. */
const wash = (r: Rng): Color => {
  const v = r.range(0.88, 1.06)
  return new Color(v * r.range(0.98, 1.03), v, v * r.range(0.95, 1.02))
}

interface Site {
  at: Vector3
  radius: number
  seed: number
  mix: Mix[]
}

/**
 * Scatter a prop mix on a disc, largest first, rejecting overlaps.
 *
 * Overlap uses each prototype's measured footprint, turned with the building, so
 * long sheds can sit close side by side. Spacing relaxes as attempts run out.
 *
 * @returns how many props found no room, so the self-check can hold it at zero.
 */
function layOut(batch: PropBatch, site: Site, taken: Rect[], ruined = false): number {
  const r = rng(site.seed)
  let dropped = 0
  const area = (p: PropName) => {
    const { hx, hz } = batch.prototype(p)
    return SMALL.has(p) ? hx * hz * 0.001 : hx * hz
  }
  for (const { prop, count } of [...site.mix].sort((a, b) => area(b.prop) - area(a.prop))) {
    const small = SMALL.has(prop)
    for (let i = 0; i < count; i++) {
      const proto = batch.prototype(prop, i)
      let spot: (Rect & { yaw: number }) | null = null
      for (let attempt = 0; attempt < 500 && !spot; attempt++) {
        const quarter = r.int(0, 3)
        // Ruins sit at any angle; everything else keeps to the street grid.
        const yaw = ruined || small ? r.range(0, Math.PI * 2) : quarter * (Math.PI / 2)
        const turned = quarter % 2 === 1
        const loose = ruined || small ? Math.max(proto.hx, proto.hz) : 0
        const hx = loose || (turned ? proto.hz : proto.hx)
        const hz = loose || (turned ? proto.hx : proto.hz)
        const angle = r.range(0, Math.PI * 2)
        const reach = Math.max(4, site.radius * 1.02 - Math.min(hx, hz) * (small ? 0 : 0.8))
        const dist = Math.sqrt(r()) * reach
        const x = site.at.x + Math.cos(angle) * dist
        const z = site.at.z + Math.sin(angle) * dist
        const gap = small ? 0.2 : attempt < 250 ? 3 : 0.8
        // Canopies may overhang a building's edge; trunks may not stand in one.
        const k = prop === 'palm' || prop === 'tree' ? 0.35 : 1
        if (taken.some((p) => Math.abs(p.x - x) < p.hx + hx * k + gap && Math.abs(p.z - z) < p.hz + hz * k + gap)) continue
        if (roadDistance(x, z) < ROAD_HALF + Math.min(hx, hz) * k) continue
        if (seaDistance(x, z) < Math.max(hx, hz) * k + 14) continue
        spot = { x, z, hx: hx * k, hz: hz * k, yaw }
      }
      if (!spot) {
        dropped++
        continue
      }
      taken.push(spot)
      const m = at(spot.x, spot.z, spot.yaw)
      if (ruined) m.multiply(new Matrix4().makeRotationFromEuler(new Euler(r.range(-0.03, 0.03), 0, r.range(-0.03, 0.03))))
      batch.place(prop, i, m, ruined ? new Color(0.62, 0.57, 0.5) : wash(r))
    }
  }
  return dropped
}

/* -------------------------------------------------------------------------- */
/*  Countryside                                                                */
/* -------------------------------------------------------------------------- */

export interface Hub {
  at: Vector3
  yaw: number
  scale: number
}

/** Villages, paddy, tea slopes, palms and turbines on the ground between places. */
function countryside(batch: PropBatch, taken: Rect[]): Hub[] {
  const r = rng(9901)
  const free = (x: number, z: number, pad: number) =>
    PLACES.every((p) => Math.hypot(x - p.at.x, z - p.at.z) > p.radius * 1.12 + pad) &&
    roadDistance(x, z) > ROAD_HALF + 3 + pad &&
    seaDistance(x, z) > pad + 18 &&
    !taken.some((t) => Math.abs(t.x - x) < t.hx + pad && Math.abs(t.z - z) < t.hz + pad)

  /** Rejection-sample `want` clear spots and hand each to `put`. */
  const sow = (want: number, pad: number, reach: number, put: (x: number, z: number, i: number) => void) => {
    for (let tries = 0, done = 0; tries < want * 40 && done < want; tries++) {
      const x = r.range(-reach, reach)
      const z = r.range(-reach, reach)
      if (!free(x, z, pad)) continue
      taken.push({ x, z, hx: pad, hz: pad })
      put(x, z, done++)
    }
  }

  sow(7, 40, 620, (x, z, i) => {
    levelPad(x, z, 44)
    batch.place('teaHill', i, at(x, z, r.range(0, 6), r.range(0.9, 1.15)))
  })
  sow(14, 32, 600, (x, z, i) => {
    levelPad(x, z, 34)
    batch.place('paddyField', i, at(x, z, r.range(0, 6)))
  })

  const hubs: Hub[] = []
  sow(12, 14, 640, (x, z) => {
    const yaw = r.range(-0.3, 0.3)
    const scale = r.range(0.85, 1.25)
    levelPad(x, z, 5)
    batch.place('windTurbine', 0, at(x, z, yaw, scale))
    const hub = new Vector3(0, TURBINE_HEIGHT, -1.6).multiplyScalar(scale).applyAxisAngle(UP, yaw)
    hubs.push({ at: hub.add(new Vector3(x, 0, z)), yaw, scale })
  })

  // Villages: a few houses round a yard, shaded by palms.
  sow(20, 24, 560, (x, z) => {
    const spin = r.range(0, Math.PI * 2)
    const n = r.int(3, 5)
    levelPad(x, z, 32)
    for (let h = 0; h < n; h++) {
      const a = spin + (h / n) * Math.PI * 2
      batch.place('house', r.int(0, 2), at(x + Math.cos(a) * 14, z + Math.sin(a) * 14, -a - Math.PI / 2), wash(r))
    }
    for (let t = 0; t < 7; t++) {
      const a = r.range(0, Math.PI * 2)
      const d = r.chance(0.3) ? r.range(0, 5) : r.range(22, 30)
      const name = r.chance(0.7) ? 'palm' : 'tree'
      batch.place(name, t, at(x + Math.cos(a) * d, z + Math.sin(a) * d, a, r.range(0.8, 1.15)), wash(r))
    }
  })

  // Everything that needs level ground is down; the rest stands on the slopes.
  surveyLand()

  // Groves, loosely clumped.
  sow(230, 8, 690, (x, z) => {
    const coconut = r.chance(0.42)
    for (let t = 0, n = r.int(3, 6); t < n; t++) {
      const name = coconut ? 'palm' : 'tree'
      const variant = r.int(0, 2)
      const px = x + r.range(-9, 9)
      const pz = z + r.range(-9, 9)
      const yaw = r.range(0, 6)
      // Rooted in the rolling ground, a little deep so no trunk shows its foot.
      batch.place(name, variant, at(px, pz, yaw, r.range(0.75, 1.2), landAt(px, pz) - 0.55), wash(r))
    }
  })

  // The shore: leaning palms behind the sand, canoes drawn up on it.
  for (let i = 0; i < 130; i++) {
    const a = r.range(Math.PI * 0.42, Math.PI * 1.08)
    const d = SEA.radius + r.range(17, 42)
    const x = SEA.at.x + Math.cos(a) * d
    const z = SEA.at.z + Math.sin(a) * d
    if (OUTPOSTS.some((o) => Math.hypot(x - o.at.x, z - o.at.z) < o.radius * 1.1)) continue
    batch.place('palm', i, at(x, z, r.range(0, 6), r.range(0.8, 1.15)), wash(r))
    if (i % 9 === 0) {
      const s = SEA.radius + 8
      batch.place('oruwa', i, at(SEA.at.x + Math.cos(a) * s, SEA.at.z + Math.sin(a) * s, -a))
    }
  }

  // Horizon hills, overlapping into one ridge, everywhere but out to sea.
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2
    const d = r.range(1350, 1650)
    const x = Math.cos(a) * d
    const z = Math.sin(a) * d
    if (seaDistance(x, z) < 440) continue
    batch.place('hill', i, at(x, z, r.range(0, 6), r.range(3, 4.6)), wash(r))
  }
  return hubs
}

/* -------------------------------------------------------------------------- */
/*  Ground                                                                     */
/* -------------------------------------------------------------------------- */

/** Open country: a displaced grid in the middle, flat sheets out to the haze. */
function land(rolling: boolean): Piece[] {
  const sheet = (x0: number, z0: number, x1: number, z1: number, cells = 1): PlaneGeometry => {
    const geo = new PlaneGeometry(x1 - x0, z1 - z0, cells, cells)
    geo.rotateX(-Math.PI / 2)
    geo.translate((x0 + x1) / 2, -0.35, (z0 + z1) / 2)
    return geo
  }
  const far = GROUND_SIZE / 2
  const near = ROLLING
  const middle = sheet(-near, -near, near, near, rolling ? LAND_CELLS : 1)
  if (rolling) {
    const pos = middle.attributes.position!
    for (let i = 0; i < pos.count; i++) pos.setY(i, pos.getY(i) + landAt(pos.getX(i) * 0.99999, pos.getZ(i) * 0.99999))
    middle.computeVertexNormals()
  }
  return [
    middle,
    sheet(-far, -far, far, -near),
    sheet(-far, near, far, far),
    sheet(-far, -near, -near, near),
    sheet(near, -near, far, near),
  ].map((geo) => ({ geo, mat: 'grass' as const }))
}

/** All the ground as one mesh: country, sea, sand, aprons, roads. */
function terrain(hinterland: boolean): Piece[] {
  const sites = hinterland ? [...DISTRICTS, ...OUTPOSTS] : DISTRICTS
  // ROUTES lists the district roads first.
  const routes = hinterland ? ROUTES : ROUTES.slice(0, DISTRICTS.length)
  /** @param ragged How far the rim wanders, so settled ground has no drawn edge. */
  const disc = (c: Vector3, rad: number, y: number, mat: MatKey, seg = 64, tint?: number, ragged = 0): Piece => {
    const geo = new CircleGeometry(rad, seg)
    const pos = geo.attributes.position!
    for (let i = 1; i < pos.count; i++) {
      const a = Math.atan2(pos.getY(i), pos.getX(i)) + c.x
      const k = 1 + ragged * (Math.sin(a * 3) * 0.5 + Math.sin(a * 5 + 1) * 0.3 + Math.sin(a * 11 + 2) * 0.2)
      pos.setXY(i, pos.getX(i) * k, pos.getY(i) * k)
    }
    geo.rotateX(-Math.PI / 2)
    geo.translate(c.x, y, c.z)
    return { geo, mat, tint }
  }
  const out: Piece[] = [
    ...land(hinterland),
    disc(SEA.at, SEA.radius + 16, -0.15, 'sand', 200),
    // Above the aprons, so the coast cuts the port's concrete into a quay.
    disc(SEA.at, SEA.radius, 0.1, 'sea', 200),
    disc(LAKE.at, LAKE.radius + 2.5, -0.12, 'laterite', 72, undefined, 0.14),
    disc(LAKE.at, LAKE.radius, 0, 'water', 72, undefined, 0.14),
    disc(DERELICT.at, DERELICT.radius * 1.15, 0, 'laterite', 48, 0x8d7f69, 0.12),
    // The tower stands in a moat, as the real one stands beside its lake.
    disc(CORE.at, 74, 0, 'plate', 96),
    disc(CORE.at, 60, 0.07, 'water', 96),
    disc(CORE.at, 44, 0.14, 'lawn', 96),
  ]
  const apron = new Color()
  for (const s of sites) {
    const tint = s.ground
      ? LOOKS[s.ground][1]
      : apron.set(s.accent).lerp(new Color(LOOKS.plate[1]), 0.78).getHex()
    // Worn earth first, then the made ground, each with its own wandering edge.
    out.push(disc(s.at, s.radius * 1.17, -0.08, 'laterite', 72, 0xa48a64, 0.1))
    out.push(disc(s.at, s.radius * 1.08, 0.04, s.ground ?? 'plate', 72, tint, 0.07))
  }
  for (const { from, to } of routes) {
    const dir = new Vector3().subVectors(to, from)
    const len = dir.length()
    const geo = new PlaneGeometry(7, len - ROAD_INSET * 2)
    const uv = geo.attributes.uv!
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) - 0.5) * 7, uv.getY(i) * len)
    geo.rotateX(-Math.PI / 2)
    geo.rotateY(Math.atan2(dir.x, dir.z))
    geo.translate((from.x + to.x) / 2, 0.22, (from.z + to.z) / 2)
    out.push({ geo, mat: 'road' })
  }
  return out
}

/* -------------------------------------------------------------------------- */
/*  One-off structures                                                         */
/* -------------------------------------------------------------------------- */

/** The five NXTGEN phases as a climbing row of roof gardens. */
function ascent(batch: PropBatch): { pieces: Piece[]; anchors: Vector3[] } {
  const pieces: Piece[] = []
  const anchors: Vector3[] = []
  for (let i = 0; i < ASCENT.count; i++) {
    const p = ASCENT.start.clone().addScaledVector(ASCENT.step, i)
    const s = ASCENT.size
    pieces.push(box(s * 0.84, p.y, s * 0.84, p.x, p.y / 2, p.z, 'facade'))
    pieces.push(box(s, 0.6, s, p.x, p.y + 0.3, p.z, 'light'))
    pieces.push(box(s * 0.9, 0.3, s * 0.9, p.x, p.y + 0.7, p.z, 'lawn'))
    const top = p.y + 0.85
    for (const [dx, dz] of [[-9, -9], [9, -8], [-8, 9]] as const) {
      batch.place('frangipani', i, at(p.x + dx, p.z + dz, i, 1.1, top))
    }
    anchors.push(new Vector3(p.x, top + 0.4, p.z))
  }
  return { pieces, anchors }
}

/** Transmission lines from the utility: towers in the batch, wires as pieces. */
function pylons(batch: PropBatch): Piece[] {
  const wires: Piece[] = []
  for (const line of PYLON_LINES) {
    const dir = new Vector3().subVectors(line.to, line.from)
    const yaw = Math.atan2(dir.x, dir.z)
    const side = new Vector3(Math.cos(yaw), 0, -Math.sin(yaw))
    const towers: Vector3[] = []
    for (let i = 0; i < line.count; i++) {
      const t = 0.3 + 0.4 * (i / (line.count - 1))
      const p = line.from.clone().addScaledVector(dir, t)
      towers.push(p)
      // Cross-arms lie along local X, square to the run.
      batch.place('pylon', 0, at(p.x, p.z, yaw))
    }
    for (let i = 0; i < towers.length - 1; i++) {
      // Each arm carries a wire at the foot of its outer insulators.
      for (const [y, reach] of [[PYLON_HEIGHT * 0.78 - 2.4, 10.1], [PYLON_HEIGHT * 0.94 - 2.4, 7.8]] as const) {
        for (const s of [-1, 1]) {
          const point = (t: number) =>
            new Vector3()
              .lerpVectors(towers[i]!, towers[i + 1]!, t)
              .addScaledVector(side, s * reach)
              .setY(y - Math.sin(Math.PI * t) * 2.2)
          for (let k = 0; k < 4; k++) {
            const a = point(k / 4)
            const b = point((k + 1) / 4)
            const wire = box(0.1, a.distanceTo(b), 0.1, 0, 0, 0, 'ink')
            const q = new Quaternion().setFromUnitVectors(UP, b.clone().sub(a).normalize())
            wire.geo.applyMatrix4(new Matrix4().compose(a.add(b).multiplyScalar(0.5), q, new Vector3(1, 1, 1)))
            wires.push(wire)
          }
        }
      }
    }
  }
  return wires
}

/** Lamps down both sides of every road: the strongest scale cue there is. */
function lamps(batch: PropBatch): Vector3[] {
  const heads: Vector3[] = []
  for (const { from, to } of ROUTES) {
    const dir = new Vector3().subVectors(to, from)
    const len = dir.length()
    const unit = dir.normalize()
    const yaw = Math.atan2(unit.x, unit.z)
    const n = Math.floor((len - 68) / 34)
    for (let i = 0; i <= n; i++) {
      const along = 34 + ((len - 68) * i) / Math.max(1, n)
      for (const s of [-1, 1]) {
        const x = from.x + unit.x * along - unit.z * s * 4.6
        const z = from.z + unit.z * along + unit.x * s * 4.6
        // The arm reaches along local +Z; turn it over the carriageway.
        const placed = at(x, z, yaw + (s * Math.PI) / 2)
        batch.place('streetLamp', 0, placed)
        heads.push(new Vector3(0, 8, 2.1).applyMatrix4(placed))
      }
    }
  }
  return heads
}

/* -------------------------------------------------------------------------- */
/*  Entry                                                                      */
/* -------------------------------------------------------------------------- */

/** Where the conduits meet the tower, and each district. */
export const CORE_ANCHOR = new Vector3(0, CORE.height * 0.66, 0)

export interface CityOptions {
  /** Outposts, countryside, lamps and pylons. Off on the lite tier. */
  hinterland: boolean
  /** 0-1 share of the greenery. */
  flora: number
  shadows: boolean
  /** Cut-out leaves. Without them, trees are solid shapes: cheaper, no less present. */
  leaves?: Leaves
}

export function buildCity(material: MeshStandardMaterial, { hinterland, flora, shadows, leaves }: CityOptions) {
  resetLand()
  const batch = new PropBatch(leaves)
  const taken: Rect[] = []
  let dropped = 0

  batch.place('lotusTower', 0, at(CORE.at.x, CORE.at.z, 0))
  for (const d of DISTRICTS) dropped += layOut(batch, d, taken)
  dropped += layOut(batch, DERELICT, taken, true)

  const { pieces, anchors } = ascent(batch)
  let hubs: Hub[] = []
  let lampHeads: Vector3[] = []
  if (hinterland) {
    for (const o of OUTPOSTS) {
      for (const f of o.fixed ?? []) {
        const proto = batch.prototype(f.prop)
        const x = o.at.x + f.dx
        const z = o.at.z + f.dz
        batch.place(f.prop, 0, at(x, z, f.yaw))
        const reach = Math.min(proto.hx, proto.hz, 16)
        taken.push({ x, z, hx: reach, hz: reach })
      }
      dropped += layOut(batch, o, taken)
    }
    for (const l of LANDMARKS) batch.place(l.prop, 0, at(l.at.x, l.at.z, l.yaw))
    pieces.push(...pylons(batch))
    lampHeads = lamps(batch)
    hubs = countryside(batch, taken)
  }

  const city = batch.build(material, flora, shadows)
  const ground = new Mesh(bakePieces(terrain(hinterland)), material)
  ground.receiveShadow = shadows
  const extras = new Mesh(bakePieces(pieces), material)
  extras.castShadow = extras.receiveShadow = shadows
  city.group.add(ground, extras)

  return {
    group: city.group,
    hubs,
    /** Below every reflection: the mirror leaves it out. */
    ground,
    /** Where each street lamp's light comes from. */
    lamps: lampHeads,
    /** Conduit anchors for the NXTGEN ramps. */
    ascent: anchors,
    setFlora: city.setFlora,
    dropped,
    dispose() {
      city.dispose()
      ground.geometry.dispose()
      extras.geometry.dispose()
    },
  }
}
