/**
 * Procedural prop library: a working Sri Lankan landscape.
 *
 * Each builder returns a list of geometry pieces tagged with a finish from
 * surfaces.ts, in metres, with its base at y = 0. instancing.ts bakes a few
 * variants of each and stamps them across the world, so detail here costs memory
 * once per variant rather than once per building.
 *
 * Detail that is *shape* lives here (roof pitches, arcades, fronds). Detail that
 * is *surface* (tiles, window panes, corrugation) is drawn by the shader.
 */

import {
  Box3,
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  ConeGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  LatheGeometry,
  Matrix4,
  Shape,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three'

import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

import type { Rng } from './rng'
import { LEAF, isBayed, type MatKey } from './surfaces'

export interface Piece {
  geo: BufferGeometry
  mat: MatKey
  /** Overrides the finish's own colour, keeping its surface. */
  tint?: number
}

export type Prop = (r: Rng) => Piece[]

/* -------------------------------------------------------------------------- */
/*  Primitive helpers                                                          */
/* -------------------------------------------------------------------------- */

/** Axis-aligned box, positioned by its centre. */
export function box(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  mat: MatKey,
): Piece {
  const geo = new BoxGeometry(w, h, d)
  geo.translate(x, y, z)
  // Faces come in the order +x, -x, +y, -y, +z, -z, four vertices each.
  const uv = geo.attributes.uv!
  for (let i = 0; i < 24; i++) {
    const face = i >> 2
    const across = face < 2 ? d : w
    const up = face === 2 || face === 3 ? d : h
    uv.setXY(i, uv.getX(i) * bays(across, mat), uv.getY(i) * up)
  }
  return { geo, mat }
}

/** Facade widths round to whole window bays; everything else is true metres. */
const bays = (width: number, mat: MatKey): number =>
  isBayed(mat) ? Math.max(1, Math.round(width / 3)) * 3 : width

/** Scale a primitive's 0-1 uvs to metres. */
function metric(geo: BufferGeometry, u: number, v: number): BufferGeometry {
  const uv = geo.attributes.uv!
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * u, uv.getY(i) * v)
  return geo
}

function cyl(
  rt: number,
  rb: number,
  h: number,
  x: number,
  y: number,
  z: number,
  mat: MatKey,
  seg = 16,
): Piece {
  const geo = metric(
    new CylinderGeometry(rt, rb, h, seg),
    bays(Math.PI * 2 * Math.max(rt, rb), mat),
    h,
  )
  geo.translate(x, y, z)
  return { geo, mat }
}

function cone(r: number, h: number, x: number, y: number, z: number, mat: MatKey, seg = 16): Piece {
  const geo = metric(new ConeGeometry(r, h, seg), Math.PI * 2 * r, h)
  geo.translate(x, y, z)
  return { geo, mat }
}

function sphere(r: number, x: number, y: number, z: number, mat: MatKey, seg = 12): Piece {
  const geo = new SphereGeometry(r, seg, Math.max(6, seg / 2))
  geo.translate(x, y, z)
  return { geo, mat }
}

/** Rotate a piece in place about its own origin, then translate. */
function xform(p: Piece, m: Matrix4): Piece {
  p.geo.applyMatrix4(m)
  return p
}

const rotX = (a: number) => new Matrix4().makeRotationX(a)
const rotY = (a: number) => new Matrix4().makeRotationY(a)
const rotZ = (a: number) => new Matrix4().makeRotationZ(a)
const move = (x: number, y: number, z: number) => new Matrix4().makeTranslation(x, y, z)

/* -------------------------------------------------------------------------- */
/*  Buildings                                                                  */
/* -------------------------------------------------------------------------- */

/** Silo cluster with conical caps and a linking gantry. */
export const siloCluster: Prop = (r) => {
  const out: Piece[] = []
  const n = r.int(3, 5)
  const rad = r.range(2.4, 3.6)
  const h = r.range(14, 22)
  const pitch = rad * 2.25

  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * pitch
    out.push(cyl(rad, rad, h, x, h / 2, 0, 'zinc', 18))
    out.push(cone(rad * 1.06, rad * 1.1, x, h + rad * 0.55, 0, 'zinc', 18))
    // Banding rings, which is what makes a cylinder read as a silo.
    for (let b = 1; b <= 3; b++) {
      const ring = new TorusGeometry(rad * 1.02, 0.16, 6, 18)
      ring.applyMatrix4(rotX(Math.PI / 2))
      ring.translate(x, (h / 4) * b, 0)
      out.push({ geo: ring, mat: 'mid' })
    }
  }
  // Gantry across the tops.
  const span = pitch * (n - 1) + rad * 2
  out.push(box(span, 0.9, 1.8, 0, h + rad * 1.3, 0, 'mid'))
  out.push(box(span, 0.25, 2.4, 0, h + rad * 1.9, 0, 'light'))
  return out
}

/**
 * Wind turbine mast, footing and nacelle.
 *
 * `height` is optional and, when given, overrides the random draw — the scatter
 * needs to know where the nacelle ended up so it can hang a turning rotor on it,
 * and inferring that from the RNG stream afterwards is not possible.
 */
export const windTurbine =
  (height?: number): Prop =>
  (r) => {
  const out: Piece[] = []
  const h = height ?? r.range(24, 38)

  out.push(cyl(1.5, 2.4, 0.8, 0, 0.4, 0, 'light', 16))
  out.push(cyl(0.52, 1.1, h, 0, h / 2, 0, 'shell', 14))

  // Nacelle.
  const nac = new CapsuleGeometry(1.0, 2.6, 6, 10)
  nac.applyMatrix4(rotZ(Math.PI / 2))
  nac.translate(0, h, 0.4)
  out.push({ geo: nac, mat: 'light' })
  out.push(sphere(0.75, 0, h, -1.2, 'light', 10))

  // Blades are deliberately absent here — they are drawn by the animated layer
  // in city.ts as an InstancedMesh so they can actually turn. `buildScatter`
  // records each turbine's hub position for that.
  return out
}

/** Warehouse racking rows — open steel frames with pallets. */
export const rackRow: Prop = (r) => {
  const out: Piece[] = []
  const bays = r.int(4, 7)
  const levels = r.int(3, 4)
  const bw = 4.2
  const bh = 3.0
  const d = 2.6
  const len = bays * bw

  // Uprights.
  for (let i = 0; i <= bays; i++) {
    const x = -len / 2 + i * bw
    for (const z of [-d / 2, d / 2]) {
      out.push(box(0.32, bh * levels, 0.32, x, (bh * levels) / 2, z, 'blue'))
    }
  }
  // Beams and pallets.
  for (let l = 1; l <= levels; l++) {
    const y = l * bh
    for (const z of [-d / 2, d / 2]) {
      out.push(box(len, 0.26, 0.3, 0, y, z, 'blue'))
    }
    for (let i = 0; i < bays; i++) {
      if (r.chance(0.28)) continue
      const x = -len / 2 + bw * (i + 0.5)
      const ph = r.range(1.2, 2.0)
      out.push(box(bw * 0.78, ph, d * 0.9, x, y + ph / 2 + 0.2, 0, r.pick(['timber', 'laterite', 'lime', 'boxGrey'] as const)))
    }
  }
  return out
}

/** Horizontal storage tank on saddles. */
export const tank: Prop = (r) => {
  const out: Piece[] = []
  const rad = r.range(2.6, 4.0)
  const len = r.range(12, 20)

  const body = new CylinderGeometry(rad, rad, len, 20)
  body.applyMatrix4(rotZ(Math.PI / 2))
  body.translate(0, rad + 1.4, 0)
  out.push({ geo: body, mat: 'shell' })

  for (const s of [-1, 1]) {
    out.push(sphere(rad, (s * len) / 2, rad + 1.4, 0, 'light', 14))
    out.push(box(rad * 1.6, 1.4, rad * 2.1, (s * len) / 3, 0.7, 0, 'mid'))
  }
  // Access ladder and a top valve.
  out.push(box(0.5, rad + 1.4, 0.2, -len / 2 + 1.5, (rad + 1.4) / 2, rad * 0.9, 'mid'))
  out.push(cyl(0.4, 0.4, 1.4, len * 0.1, rad * 2 + 2.0, 0, 'mid', 8))
  return out
}

/** Tower crane — mast, jib, counter-jib, hook block. */
export const crane: Prop = (r) => {
  const out: Piece[] = []
  const h = r.range(28, 42)
  const jib = r.range(20, 30)

  out.push(box(4.4, 1.2, 4.4, 0, 0.6, 0, 'yellow'))
  // Lattice mast: four legs plus cross-bracing.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      out.push(box(0.36, h, 0.36, sx * 1.5, h / 2, sz * 1.5, 'yellow'))
    }
  }
  const braces = Math.floor(h / 3.4)
  for (let i = 1; i < braces; i++) {
    const y = (h / braces) * i
    out.push(box(3.3, 0.22, 0.22, 0, y, 1.5, 'yellow'))
    out.push(box(3.3, 0.22, 0.22, 0, y, -1.5, 'yellow'))
    out.push(box(0.22, 0.22, 3.3, 1.5, y, 0, 'yellow'))
  }

  // Slewing unit, jib and counter-jib.
  const rot = rotY(r.range(0, Math.PI * 2))
  const top: Piece[] = []
  top.push(box(4.2, 2.2, 4.2, 0, h + 1.1, 0, 'yellow'))
  top.push(box(jib, 0.9, 1.5, jib / 2 + 2, h + 2.6, 0, 'yellow'))
  top.push(box(jib, 0.25, 2.2, jib / 2 + 2, h + 3.4, 0, 'yellow'))
  top.push(box(jib * 0.34, 0.8, 1.4, -(jib * 0.34) / 2 - 2, h + 2.6, 0, 'yellow'))
  top.push(box(3.4, 2.4, 2.6, -(jib * 0.34) - 2, h + 2.4, 0, 'shell'))
  // A-frame and hoist rope.
  top.push(box(0.3, 5.0, 0.3, 0, h + 5.2, 0, 'yellow'))
  const trolley = jib * r.range(0.4, 0.8) + 2
  top.push(box(1.6, 0.8, 1.6, trolley, h + 2.1, 0, 'yellow'))
  const rope = r.range(8, 20)
  top.push(box(0.14, rope, 0.14, trolley, h + 1.7 - rope / 2, 0, 'yellow'))
  top.push(box(1.8, 1.0, 1.8, trolley, h + 1.7 - rope, 0, 'dark'))
  top.forEach((p) => out.push(xform(p, rot)))
  return out
}

/** Site huts / portable offices, stacked two high. */
export const siteHuts: Prop = (r) => {
  const out: Piece[] = []
  const n = r.int(2, 4)
  const w = 8.0
  const h = 2.9
  const d = 3.2
  for (let i = 0; i < n; i++) {
    const z = (i - (n - 1) / 2) * (d + 0.4)
    const stack = r.chance(0.4) ? 2 : 1
    for (let s = 0; s < stack; s++) {
      out.push(box(w, h, d, 0, h / 2 + s * h, z, s ? 'boxGrey' : 'boxBlue'))
      out.push(box(w * 0.18, h * 0.66, 0.3, -w * 0.28, h * 0.33 + s * h, z + d / 2, 'dark'))
      out.push(box(w * 0.3, h * 0.34, 0.3, w * 0.2, h * 0.52 + s * h, z + d / 2, 'glass'))
    }
    if (stack === 2) {
      out.push(box(1.2, h, 0.3, w / 2 - 0.8, h * 1.5, z + d / 2 + 0.3, 'mid'))
    }
  }
  return out
}

/** Chimney stack with banding. */
export const chimney: Prop = (r) => {
  const out: Piece[] = []
  const h = r.range(22, 34)
  const rb = r.range(1.6, 2.4)
  out.push(cyl(rb * 0.62, rb, h, 0, h / 2, 0, 'concrete', 16))
  // Aviation bands.
  for (const t of [0.8, 0.92]) {
    const at = rb * (1 - 0.38 * t) * 1.02
    out.push(cyl(at * 0.98, at * 1.02, h * 0.06, 0, h * t, 0, 'red', 16))
  }
  out.push(cyl(rb * 0.72, rb * 0.72, 1.0, 0, h, 0, 'light', 16))
  out.push(cyl(rb * 0.58, rb * 0.58, 0.8, 0, h - 0.2, 0, 'dark', 16))
  for (let i = 1; i <= 3; i++) {
    const ring = new TorusGeometry(rb * (1 - (i / 4) * 0.35) * 1.04, 0.14, 6, 16)
    ring.applyMatrix4(rotX(Math.PI / 2))
    ring.translate(0, (h / 4) * i, 0)
    out.push({ geo: ring, mat: 'mid' })
  }
  return out
}

/* -------------------------------------------------------------------------- */
/*  Industrial dressing                                                        */
/* -------------------------------------------------------------------------- */

/** Elevated pipe rack — the thing that makes a plant look like a plant. */
export const pipeRack: Prop = (r) => {
  const out: Piece[] = []
  const len = r.range(24, 44)
  const h = r.range(5, 8)
  const bays = Math.max(3, Math.round(len / 8))

  // Portal frames.
  for (let i = 0; i <= bays; i++) {
    const x = -len / 2 + (len / bays) * i
    out.push(box(0.7, h, 0.7, x, h / 2, -2.2, 'mid'))
    out.push(box(0.7, h, 0.7, x, h / 2, 2.2, 'mid'))
    out.push(box(0.7, 0.6, 5.1, x, h, 0, 'mid'))
  }
  // Pipe runs at two levels, different diameters so it reads as plant rather
  // than as a fence.
  for (const [y, radius, offsets] of [
    [h + 0.9, 0.5, [-1.6, -0.4, 0.8, 1.9]],
    [h - 1.6, 0.34, [-1.2, 0.2, 1.5]],
  ] as [number, number, number[]][]) {
    for (const z of offsets) {
      const g = new CylinderGeometry(radius, radius, len, 10)
      g.applyMatrix4(rotZ(Math.PI / 2))
      g.translate(0, y, z)
      out.push({ geo: g, mat: 'light' })
    }
  }
  return out
}

/** Covered belt conveyor on trestles, running at a slight incline. */
export const conveyor: Prop = (r) => {
  const out: Piece[] = []
  const len = r.range(26, 42)
  const lo = 2.5
  const hi = r.range(9, 14)
  const rise = Math.atan2(hi - lo, len)

  // The belt housing, tilted.
  const housing = new BoxGeometry(Math.hypot(len, hi - lo), 1.9, 2.6)
  housing.applyMatrix4(rotZ(rise))
  housing.translate(0, (lo + hi) / 2, 0)
  out.push({ geo: housing, mat: 'zincGreen' })

  const hood = new BoxGeometry(Math.hypot(len, hi - lo) * 0.98, 0.4, 3.1)
  hood.applyMatrix4(rotZ(rise))
  hood.translate(0, (lo + hi) / 2 + 1.1, 0)
  out.push({ geo: hood, mat: 'zinc' })

  // Trestles stepping up under it.
  const legs = 4
  for (let i = 0; i <= legs; i++) {
    const t = i / legs
    const x = -len / 2 + len * t
    const y = lo + (hi - lo) * t
    out.push(box(0.6, y, 0.6, x, y / 2, -1.0, 'mid'))
    out.push(box(0.6, y, 0.6, x, y / 2, 1.0, 'mid'))
  }
  // Discharge hopper at the high end.
  out.push(cone(2.4, 3.4, len / 2 + 1.2, hi - 1.2, 0, 'shell', 10))
  return out
}

/** Rail-mounted gantry crane straddling a container lane. */
export const gantryCrane: Prop = (r) => {
  const out: Piece[] = []
  const span = r.range(22, 30)
  const h = r.range(14, 19)

  for (const s of [-1, 1]) {
    // A-frame legs.
    out.push(box(1.1, h, 1.1, (s * span) / 2, h / 2, -3, 'orange'))
    out.push(box(1.1, h, 1.1, (s * span) / 2, h / 2, 3, 'orange'))
    out.push(box(2.6, 0.8, 8, (s * span) / 2, 0.4, 0, 'orange'))
    // Cross-brace.
    out.push(box(1.4, 0.5, 6, (s * span) / 2, h * 0.55, 0, 'orange'))
  }
  // Bridge beam and trolley.
  out.push(box(span + 3, 1.8, 2.4, 0, h + 0.9, 0, 'orange'))
  out.push(box(span + 3, 0.5, 3.4, 0, h + 1.9, 0, 'shell'))
  const trolley = r.range(-span * 0.3, span * 0.3)
  out.push(box(3, 1.6, 3, trolley, h - 0.6, 0, 'orange'))
  // Spreader on its ropes.
  const drop = r.range(4, 9)
  out.push(box(0.16, drop, 0.16, trolley - 1, h - 1.4 - drop / 2, 0, 'orange'))
  out.push(box(0.16, drop, 0.16, trolley + 1, h - 1.4 - drop / 2, 0, 'orange'))
  out.push(box(6.4, 0.8, 2.6, trolley, h - 1.4 - drop, 0, 'dark'))
  return out
}

/** Pallet yard: low stacks with a wrapped-load look. */
export const palletYard: Prop = (r) => {
  const out: Piece[] = []
  const cols = r.int(3, 5)
  const rows = r.int(2, 4)
  for (let x = 0; x < cols; x++) {
    for (let z = 0; z < rows; z++) {
      if (r.chance(0.18)) continue
      const px = (x - (cols - 1) / 2) * 4.4
      const pz = (z - (rows - 1) / 2) * 4.0
      const stack = r.int(1, 3)
      for (let i = 0; i < stack; i++) {
        // Pallet, then the load sitting on it.
        out.push(box(3.4, 0.3, 3.0, px, 0.15 + i * 1.9, pz, 'timber'))
        out.push(box(3.1, 1.4, 2.7, px, 1.0 + i * 1.9, pz, r.pick(['lime', 'timber', 'boxGrey', 'laterite'] as const)))
      }
    }
  }
  return out
}

/** Rooftop-style solar array on a low frame. */
export const solarField: Prop = (r) => {
  const out: Piece[] = []
  const cols = r.int(4, 7)
  const rows = r.int(2, 3)
  const tilt = -0.42
  for (let x = 0; x < cols; x++) {
    for (let z = 0; z < rows; z++) {
      const px = (x - (cols - 1) / 2) * 5.2
      const pz = (z - (rows - 1) / 2) * 6.4
      const panel = new BoxGeometry(4.6, 0.18, 4.4)
      panel.applyMatrix4(rotX(tilt))
      panel.translate(px, 2.0, pz)
      out.push({ geo: panel, mat: 'glass' })
      out.push(box(0.3, 1.5, 0.3, px - 1.8, 0.75, pz + 1.4, 'mid'))
      out.push(box(0.3, 2.4, 0.3, px + 1.8, 1.2, pz - 1.4, 'mid'))
    }
  }
  return out
}

/* -------------------------------------------------------------------------- */
/*  Outpost props — the outer ring beyond the six departments                   */
/* -------------------------------------------------------------------------- */

/**
 * Ship-to-shore container crane.
 *
 * The tallest thing in the world after the core, and deliberately so: it is what
 * tells you where the port is from anywhere else on the map, including from the
 * air. The cantilevered boom reaching out over the water is the whole silhouette,
 * so it gets the length rather than the legs.
 */
export const quayCrane: Prop = (r) => {
  const out: Piece[] = []
  const h = r.range(38, 48)
  const gauge = r.range(16, 20)
  const boom = r.range(38, 46)
  const back = boom * 0.42

  // Portal legs on rails, braced. Four legs, not two, or it reads as a gantry.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      out.push(box(1.5, h, 1.5, (sx * gauge) / 2, h / 2, (sz * gauge) / 2, 'blue'))
    }
    out.push(box(2.2, h * 0.5, gauge + 1.5, (sx * gauge) / 2, h * 0.62, 0, 'blue'))
    out.push(box(3.6, 1, gauge + 4, (sx * gauge) / 2, 0.5, 0, 'blue'))
  }
  // Rails running under it, so it reads as a machine that travels the quay.
  for (const sz of [-1, 1]) {
    out.push(box(gauge + 26, 0.4, 1.2, 0, 0.2, (sz * gauge) / 2, 'dark'))
  }

  // Machine house at the top, then the boom out over the water on +Z and the
  // counterweighted back-reach on -Z.
  out.push(box(gauge + 3, 5, gauge * 0.8, 0, h + 2.5, 0, 'shell'))
  out.push(box(4.4, 3.4, boom, 0, h + 1.7, boom / 2 + gauge * 0.3, 'blue'))
  out.push(box(4.4, 3, back, 0, h + 1.7, -back / 2 - gauge * 0.3, 'blue'))
  out.push(box(7, 4.5, 6, 0, h + 1.5, -back - gauge * 0.3, 'dark'))

  // Stay cables from an apex mast down to both ends of the boom.
  const apex = h + 16
  out.push(cyl(0.4, 0.6, 13, 0, h + 9, 0, 'blue', 8))
  for (const [z, len] of [
    [boom + gauge * 0.3, boom],
    [-back - gauge * 0.3, back],
  ] as const) {
    const span = Math.hypot(z, apex - (h + 3))
    const stay = box(0.3, span, 0.3, 0, 0, 0, 'blue')
    xform(stay, rotX(Math.atan2(z, apex - (h + 3))))
    stay.geo.translate(0, (h + 3 + apex) / 2, z / 2)
    out.push(stay)
    void len
  }

  // Trolley part-way out the boom, with the spreader hanging under it.
  const tz = r.range(boom * 0.35, boom * 0.85) + gauge * 0.3
  out.push(box(4, 2, 4, 0, h - 0.4, tz, 'blue'))
  const drop = r.range(10, 26)
  for (const sx of [-1, 1]) {
    out.push(box(0.16, drop, 0.16, sx * 1.4, h - 1.4 - drop / 2, tz, 'blue'))
  }
  out.push(box(6.4, 1.2, 3, 0, h - 1.4 - drop, tz, 'dark'))
  return out
}

/** Fixed, because the wires in city.ts have to meet the insulators. */
export const PYLON_HEIGHT = 30

/**
 * Lattice transmission pylon.
 *
 * Placed in runs across the open ground rather than singly — a line of pylons
 * gives the empty middle distance a direction and a sense of scale, which a
 * scatter of unrelated objects never does.
 */
export const pylon: Prop = () => {
  const out: Piece[] = []
  const h = PYLON_HEIGHT
  const base = 6.5
  const waist = 2.2

  // Four tapering legs with X-bracing between them.
  const steps = 7
  for (const [sx, sz] of [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1],
  ] as const) {
    for (let i = 0; i < steps; i++) {
      const t0 = i / steps
      const t1 = (i + 1) / steps
      const s0 = (base + (waist - base) * t0) / 2
      const s1 = (base + (waist - base) * t1) / 2
      const seg = h / steps
      // One short box per segment, tilted to follow the taper. Tilting each
      // segment inward is what makes the legs read as a continuous batter rather
      // than a stack of offset posts.
      const lean = Math.atan2(s0 - s1, seg)
      const leg = box(0.42, seg * 1.06, 0.42, 0, 0, 0, 'mid')
      xform(leg, rotZ(sx * lean).multiply(rotX(-sz * lean)))
      leg.geo.translate((sx * (s0 + s1)) / 2, h * t0 + seg / 2, (sz * (s0 + s1)) / 2)
      out.push(leg)
    }
  }
  for (let i = 1; i < steps; i++) {
    const t = i / steps
    const s = (base + (waist - base) * t) / 2
    out.push(box(s * 2, 0.3, 0.3, 0, h * t, s, 'mid'))
    out.push(box(s * 2, 0.3, 0.3, 0, h * t, -s, 'mid'))
    out.push(box(0.3, 0.3, s * 2, s, h * t, 0, 'mid'))
    out.push(box(0.3, 0.3, s * 2, -s, h * t, 0, 'mid'))
  }

  // Two cross-arms with insulator strings hanging off them.
  for (const [y, span] of [
    [h * 0.78, 11],
    [h * 0.94, 8.5],
  ] as const) {
    out.push(box(span * 2, 0.45, 0.7, 0, y, 0, 'light'))
    for (const sx of [-1, 0, 1]) {
      if (sx === 0) continue
      out.push(box(0.3, 2.4, 0.3, sx * span * 0.92, y - 1.2, 0, 'mid'))
      out.push(box(0.3, 2.4, 0.3, sx * span * 0.5, y - 1.2, 0, 'mid'))
    }
  }
  out.push(cyl(0.2, 0.28, 3, 0, h + 1.5, 0, 'mid', 6))
  return out
}

/** Street lamp: post, arm, head. Placed in runs along the roads. */
export const streetLamp: Prop = () => [
  cyl(0.16, 0.24, 8.4, 0, 4.2, 0, 'mid', 8),
  box(0.22, 0.22, 2.2, 0, 8.3, 1.1, 'mid'),
  box(1.1, 0.22, 0.5, 0, 8.24, 2.1, 'mid'),
  box(0.95, 0.14, 0.4, 0, 8.06, 2.1, 'lamp'),
  cyl(0.5, 0.6, 0.5, 0, 0.25, 0, 'light', 10),
]

/** Elevated water tank on legs. A silhouette that says "depot" on sight. */
export const waterTower: Prop = (r) => {
  const out: Piece[] = []
  const h = r.range(16, 22)
  const rad = r.range(4.5, 6)

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4
    const x = Math.cos(a) * rad * 0.78
    const z = Math.sin(a) * rad * 0.78
    out.push(box(0.6, h, 0.6, x, h / 2, z, 'concrete'))
  }
  // Two bracing rings.
  for (const t of [0.35, 0.7]) {
    out.push(cyl(rad * 0.82, rad * 0.82, 0.3, 0, h * t, 0, 'concrete', 12))
  }
  out.push(cyl(rad, rad * 0.7, 3, 0, h + 1.5, 0, 'concrete', 16))
  out.push(cyl(rad, rad, 6, 0, h + 6, 0, 'concrete', 16))
  out.push(cyl(rad * 1.04, rad * 1.04, 0.5, 0, h + 4.4, 0, 'concrete', 16))
  out.push(cone(rad * 1.05, 2.6, 0, h + 10.3, 0, 'light', 16))
  out.push(cyl(0.18, 0.22, 2, 0, h + 12.2, 0, 'concrete', 6))
  return out
}

/* -------------------------------------------------------------------------- */
/*  Roofs                                                                      */
/* -------------------------------------------------------------------------- */

type P3 = [number, number, number]

/**
 * A piece from flat polygons, each wound counter-clockwise from outside with its
 * eave as the first edge. uv.x runs along the eave and uv.y up the slope, which
 * is what lays tile courses the right way round on every pitch.
 */
function facets(polys: P3[][], mat: MatKey): Piece {
  const pos: number[] = []
  const nor: number[] = []
  const uv: number[] = []
  const index: number[] = []
  for (const poly of polys) {
    const [a, b, c] = poly.map((p) => new Vector3(...p)) as [Vector3, Vector3, Vector3]
    const along = b.clone().sub(a).normalize()
    const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize()
    const up = n.clone().cross(along)
    const base = pos.length / 3
    for (const p of poly) {
      const d = new Vector3(...p).sub(a)
      pos.push(...p)
      nor.push(n.x, n.y, n.z)
      uv.push(d.dot(along), d.dot(up))
    }
    for (let i = 1; i < poly.length - 1; i++) index.push(base, base + i, base + i + 1)
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3))
  geo.setAttribute('normal', new Float32BufferAttribute(nor, 3))
  geo.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geo.setIndex(index)
  return { geo, mat }
}

interface RoofSpec {
  w: number
  d: number
  /** Eave height. */
  y: number
  rise: number
  over?: number
  mat?: MatKey
  x?: number
  z?: number
  /** Gable ends in this finish; hipped when omitted. */
  gable?: MatKey
}

/** Pitched roof with its ridge along the longer side, over a dark timber soffit. */
function roof({ w, d, y, rise, over = 1.1, mat = 'tile', x = 0, z = 0, gable }: RoofSpec): Piece[] {
  const turned = d > w
  const L = (turned ? d : w) / 2 + over
  const S = (turned ? w : d) / 2 + over
  const R = gable ? L : L - S
  const t = y + rise
  const sides: P3[][] = [
    [[-L, y, S], [L, y, S], [R, t, 0], [-R, t, 0]],
    [[L, y, -S], [-L, y, -S], [-R, t, 0], [R, t, 0]],
  ]
  const ends: P3[][] = [
    [[L, y, S], [L, y, -S], [R, t, 0]],
    [[-L, y, -S], [-L, y, S], [-R, t, 0]],
  ]
  const out = [
    facets(sides, mat),
    facets(ends, gable ?? mat),
    box(L * 2, 0.22, S * 2, 0, y - 0.1, 0, 'timber'),
    // Ridge capping.
    box(Math.max(0.6, R * 2), 0.26, 0.5, 0, t, 0, mat),
  ]
  const m = move(x, 0, z).multiply(rotY(turned ? Math.PI / 2 : 0))
  out.forEach((p) => xform(p, m))
  return out
}

/** The Kandyan double pitch: a steep crown breaking to shallow, wide eaves. */
function kandyanRoof(w: number, d: number, y: number, rise: number, mat: MatKey = 'tile'): Piece[] {
  const W = w / 2 + 2
  const D = d / 2 + 2
  const iw = w / 2 - 0.6
  const id = d / 2 - 0.6
  const mid = y + rise * 0.3
  const skirt: P3[][] = [
    [[-W, y, D], [W, y, D], [iw, mid, id], [-iw, mid, id]],
    [[W, y, D], [W, y, -D], [iw, mid, -id], [iw, mid, id]],
    [[W, y, -D], [-W, y, -D], [-iw, mid, -id], [iw, mid, -id]],
    [[-W, y, -D], [-W, y, D], [-iw, mid, id], [-iw, mid, -id]],
  ]
  return [
    facets(skirt, mat),
    box(W * 2, 0.24, D * 2, 0, y - 0.1, 0, 'timber'),
    ...roof({ w: iw * 2, d: id * 2, y: mid, rise: rise * 0.7, over: 0.15, mat }),
  ]
}

/** A row of verandah posts along X. */
function posts(n: number, len: number, h: number, z: number, mat: MatKey, r = 0.16, x = 0): Piece[] {
  return Array.from({ length: n }, (_, i) =>
    cyl(r, r * 1.15, h, x + (i / (n - 1) - 0.5) * len, h / 2, z, mat, 6),
  )
}

/** Masonry arcade: piers with semicircular heads, the colonial street front. */
function arcade(n: number, len: number, h: number, z: number, mat: MatKey, depth = 0.7): Piece[] {
  const step = len / n
  const r = step * 0.36
  const spring = h - r - 0.5
  const out: Piece[] = []
  for (let i = 0; i <= n; i++) {
    out.push(box(step - r * 2, spring, depth, -len / 2 + i * step, spring / 2, z, mat))
  }
  const bay = new Shape()
  bay.moveTo(-step / 2, 0).lineTo(-r, 0).absarc(0, 0, r, Math.PI, 0, true)
  bay.lineTo(step / 2, 0).lineTo(step / 2, h - spring).lineTo(-step / 2, h - spring).closePath()
  for (let i = 0; i < n; i++) {
    const geo = new ExtrudeGeometry(bay, { depth, bevelEnabled: false, curveSegments: 6 })
    geo.translate(-len / 2 + (i + 0.5) * step, spring, z - depth / 2)
    // Extrusions are the one unindexed primitive, and merging needs them to match.
    geo.setIndex([...Array(geo.attributes.position!.count).keys()])
    out.push({ geo, mat })
  }
  return out
}

/** Low wall round a flat roof. */
function parapet(w: number, d: number, top: number, mat: MatKey = 'light', h = 0.9): Piece[] {
  const t = 0.3
  return [
    box(w, h, t, 0, top + h / 2, d / 2 - t / 2, mat),
    box(w, h, t, 0, top + h / 2, -d / 2 + t / 2, mat),
    box(t, h, d - t * 2, w / 2 - t / 2, top + h / 2, 0, mat),
    box(t, h, d - t * 2, -w / 2 + t / 2, top + h / 2, 0, mat),
  ]
}

/** What every flat roof in Colombo carries: water tanks, condensers, a dish. */
function roofClutter(r: Rng, w: number, d: number, top: number): Piece[] {
  const out: Piece[] = []
  for (let i = 0, n = r.int(2, 4); i < n; i++) {
    const x = r.range(-w * 0.32, w * 0.32)
    const z = r.range(-d * 0.32, d * 0.32)
    if (r.chance(0.5)) {
      out.push(cyl(0.75, 0.75, 1.7, x, top + 1.35, z, r.pick(['ink', 'blue', 'green'] as const), 10))
      out.push(box(1.7, 0.5, 1.7, x, top + 0.25, z, 'concrete'))
    } else {
      out.push(box(r.range(1.4, 2.6), 1.1, 1.3, x, top + 0.55, z, 'mid'))
    }
  }
  out.push(box(w * 0.28, 2.8, d * 0.3, -w * 0.2, top + 1.4, d * 0.1, 'concrete'))
  return out
}

/* -------------------------------------------------------------------------- */
/*  Colombo                                                                    */
/* -------------------------------------------------------------------------- */

const floorsTall = (n: number) => n * 3.4

/** Mid-rise city office: shaded ground floor, balconies or curtain wall above. */
export const officeTower: Prop = (r) => {
  const w = r.int(4, 5) * 3
  const d = r.int(4, 5) * 3
  const floors = r.int(5, 11)
  const base = 4.4
  const h = floorsTall(floors)
  const style = r.pick(['facade', 'facadeCool', 'curtainGreen', 'facadeWarm'] as const)
  const out: Piece[] = [
    box(w - 1.6, base, d - 1.6, 0, base / 2, 0, 'glass'),
    box(w + 1.4, 0.5, d + 1.4, 0, base, 0, 'light'),
    box(w, h, d, 0, base + h / 2, 0, style),
    ...parapet(w, d, base + h),
    ...roofClutter(r, w, d, base + h),
  ]
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) out.push(box(0.8, base, 0.8, sx * (w / 2 - 0.4), base / 2, sz * (d / 2 - 0.4), 'light'))
  }
  if (style === 'curtainGreen') {
    // Solid service core on the flank.
    out.push(box(3, h + 3, d * 0.4, -w / 2 - 0.6, base + (h + 3) / 2, 0, 'light'))
  } else {
    for (let f = 1; f < floors; f += 1) {
      out.push(box(w * 0.62, 0.2, 1.5, 0, base + floorsTall(f), d / 2 + 0.7, 'light'))
      out.push(box(w * 0.62, 0.9, 0.08, 0, base + floorsTall(f) + 0.5, d / 2 + 1.4, 'mid'))
    }
  }
  return out
}

/** Echelon Square: a tall ribbed shaft on a podium, stepped at the crown. */
export const landmarkTower: Prop = (r) => {
  const w = 15
  const floors = r.int(17, 21)
  const h = floorsTall(floors)
  const glass = r.pick(['curtainBlue', 'glass'] as const)
  const out: Piece[] = [
    box(24, 8, 24, 0, 4, 0, 'facade'),
    ...parapet(24, 24, 8),
    box(w, h, w * 0.72, 0, 8 + h / 2, 0, glass),
    box(w * 0.72, h, w, 0, 8 + h / 2, 0, glass),
    box(w * 0.62, 5, w * 0.62, 0, h + 10.5, 0, 'light'),
    box(w * 0.4, 3, w * 0.4, 0, h + 14.5, 0, glass),
    cyl(0.12, 0.3, 11, 0, h + 21, 0, 'mid', 6),
  ]
  // Pale ribs run the full height at every change of plane.
  const a = w / 2
  const b = w * 0.36
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      out.push(box(0.9, h + 2, 0.9, sx * a, 9 + h / 2, sz * b, 'light'))
      out.push(box(0.9, h + 2, 0.9, sx * b, 9 + h / 2, sz * a, 'light'))
    }
  }
  return out
}

/** The cylindrical bank headquarters on the Fort waterfront. */
export const roundTower: Prop = () => {
  const h = floorsTall(18)
  const out: Piece[] = [
    cyl(15, 15, 5, 0, 2.5, 0, 'facade', 28),
    cyl(15.4, 15.4, 0.6, 0, 5.2, 0, 'light', 28),
    cyl(8.6, 8.6, h, 0, 5 + h / 2, 0, 'facadeCool', 28),
    cyl(9.4, 9.4, 2.4, 0, h + 5.4, 0, 'light', 28),
    cyl(5, 5.6, 3.4, 0, h + 8.2, 0, 'glass', 20),
  ]
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2
    out.push(box(0.5, h, 0.9, Math.cos(a) * 8.9, 5 + h / 2, Math.sin(a) * 8.9, 'light'))
  }
  return out
}

/** Fort's red-brick commercial palace: white trim, arcaded street, corner domes. */
export const colonialBlock: Prop = () => {
  const w = 30
  const d = 18
  const h = 13.6
  const out: Piece[] = [
    box(w, h, d, 0, h / 2, 0, 'brick'),
    box(w + 0.8, 0.6, d + 0.8, 0, 5.2, 0, 'lime'),
    box(w + 1, 0.8, d + 1, 0, h + 0.2, 0, 'lime'),
    ...parapet(w, d, h + 0.6, 'lime', 1.2),
    ...arcade(9, w, 5, d / 2 + 2.2, 'lime'),
    box(w, 0.4, 3, 0, 5.2, d / 2 + 1.3, 'lime'),
  ]
  // Tall white-framed windows on both upper floors.
  for (let i = 0; i < 9; i++) {
    const x = (i - 4) * (w / 9)
    for (const y of [7.5, 11.2]) {
      for (const s of [-1, 1]) {
        out.push(box(1.9, 2.5, 0.2, x, y, s * (d / 2 + 0.05), 'lime'))
        out.push(box(1.3, 2, 0.2, x, y, s * (d / 2 + 0.14), 'ink'))
      }
    }
  }
  for (const sx of [-1, 1]) {
    const x = sx * (w / 2 - 2)
    out.push(cyl(2.7, 2.7, h + 3.4, x, (h + 3.4) / 2, d / 2 - 1, 'brick', 14))
    out.push(cyl(3.1, 3.1, 0.6, x, h + 3.4, d / 2 - 1, 'lime', 14))
    const dome = new SphereGeometry(2.7, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2)
    dome.translate(x, h + 3.6, d / 2 - 1)
    out.push({ geo: metric(dome, 16, 4), mat: 'lime' })
    out.push(cone(0.3, 2.4, x, h + 7.2, d / 2 - 1, 'gold', 6))
  }
  // Central pediment.
  out.push(...roof({ w: 8, d: 3, y: h + 1.4, rise: 2.4, over: 0.2, mat: 'lime', z: d / 2 - 1.2, gable: 'lime' }))
  return out
}

/** Pettah shophouses: narrow painted fronts, tiled roofs, awnings and signs. */
export const storefrontRow: Prop = (r) => {
  const out: Piece[] = []
  const units = r.int(5, 7)
  const uw = 6
  const d = 13
  const walls = ['lime', 'ochre', 'rose', 'mint', 'blueWash'] as const
  const signs = ['red', 'yellow', 'blue', 'green', 'orange'] as const
  for (let i = 0; i < units; i++) {
    const x = (i - (units - 1) / 2) * uw
    const h = 7 + r.int(0, 2) * 1.1
    const wall = walls[(i + r.int(0, 2)) % walls.length]!
    out.push(box(uw - 0.1, h, d, x, h / 2, 0, wall))
    // Open shop mouth, with goods stacked in the dark.
    out.push(box(uw - 1.2, 2.9, 0.3, x, 1.5, d / 2, 'ink'))
    for (let g = 0; g < 3; g++) {
      out.push(box(1, r.range(0.6, 1.3), 0.9, x + (g - 1) * 1.4, 0.5, d / 2 + 0.7, r.pick(signs)))
    }
    const awning = box(uw - 0.5, 0.12, 2.6, 0, 0, 0, r.pick(['zincRust', 'zincBlue', 'zinc', 'zincGreen'] as const))
    out.push(xform(awning, move(x, 3.5, d / 2 + 1.2).multiply(rotX(0.24))))
    out.push(box(uw - 0.7, 1, 0.2, x, 4.4, d / 2 + 0.12, r.pick(signs)))
    if (r.chance(0.5)) out.push(box(0.16, 2, 1.3, x + uw * 0.36, 5.6, d / 2 + 0.8, r.pick(signs)))
    // Shuttered upper windows.
    for (const sx of [-1, 1]) {
      out.push(box(1.5, 1.8, 0.16, x + sx * 1.35, 6.1, d / 2 + 0.04, 'timber'))
      out.push(box(0.6, 1.5, 0.2, x + sx * 1.35, 6.1, d / 2 + 0.06, 'ink'))
    }
    if (r.chance(0.72)) {
      const old = r.chance(0.35)
      out.push(...roof({ w: uw - 0.1, d, y: h, rise: 2.3, over: 0.35, x, mat: old ? 'tileOld' : 'tile', gable: wall }))
    } else {
      out.push(box(uw, 1, 0.3, x, h + 0.5, d / 2 - 0.1, wall))
      out.push(cyl(0.7, 0.7, 1.5, x + 1, h + 0.9, -2, 'ink', 10))
    }
  }
  out.push(box(units * uw + 1, 0.24, 4.4, 0, 0.12, d / 2 + 2.1, 'plate'))
  return out
}

/** Ward blocks crossing under tiled roofs, with a pillared arrival porch. */
export const hospitalBlock: Prop = () => {
  const arm = 39
  const wing = 12
  const h = floorsTall(4)
  const out: Piece[] = [
    box(arm, h, wing, 0, h / 2, 0, 'facade'),
    box(wing, h, arm, 0, h / 2, 0, 'facade'),
    ...roof({ w: arm, d: wing, y: h, rise: 3.6 }),
    ...roof({ w: wing, d: arm, y: h, rise: 3.6 }),
    box(18, 0.5, 9, 0, 4.6, arm / 2 + 4.6, 'light'),
    box(20, 0.2, 13, 0, 0.1, arm / 2 + 6, 'plate'),
    box(7, 1.6, 0.3, 0, 5.8, arm / 2 + 8.8, 'blue'),
    ...posts(5, 16, 4.5, arm / 2 + 8.6, 'light', 0.28),
  ]
  return out
}

/* -------------------------------------------------------------------------- */
/*  Houses, schools, gardens                                                   */
/* -------------------------------------------------------------------------- */

/** Village house: lime walls, deep verandah, one big tiled roof. */
export const house: Prop = (r) => {
  const w = r.range(9, 12)
  const d = r.range(7, 8.5)
  const wall = r.pick(['lime', 'ochre', 'mint', 'rose'] as const)
  return [
    box(w + 1, 0.4, d + 3.4, 0, 0.2, 1, 'laterite'),
    box(w, 3.1, d, 0, 1.9, 0, wall),
    box(1.2, 2.2, 0.16, 0, 1.5, d / 2 + 0.04, 'timber'),
    box(1.5, 1.2, 0.16, -w * 0.3, 2, d / 2 + 0.04, 'ink'),
    box(1.5, 1.2, 0.16, w * 0.3, 2, d / 2 + 0.04, 'ink'),
    ...posts(5, w * 0.94, 3.2, d / 2 + 2.3, 'timber', 0.12),
    ...roof({ w: w + 0.6, d: d + 4, y: 3.4, rise: 2.7, over: 0.7, z: 1, mat: r.chance(0.3) ? 'tileOld' : 'tile' }),
  ]
}

/**
 * Courtyard building in the manner of the island's tropical modernism: four
 * tiled wings on slim columns round a reflecting pool and a frangipani.
 */
export const campusBlock: Prop = (r) => {
  const w = r.range(30, 34)
  const d = r.range(24, 27)
  const t = 6.5
  const h = 6.8
  const out: Piece[] = [
    box(w + 2, 0.3, d + 2, 0, 0.15, 0, 'plate'),
    box(w, h, t, 0, h / 2, -d / 2 + t / 2, 'facade'),
    box(w, h, t, 0, h / 2, d / 2 - t / 2, 'facade'),
    box(t, h, d - t * 2, -w / 2 + t / 2, h / 2, 0, 'facade'),
    box(t, h, d - t * 2, w / 2 - t / 2, h / 2, 0, 'facade'),
    box(w - t * 2 - 7, 0.3, d - t * 2 - 5, 0, 0.3, 0, 'water'),
    ...posts(9, w - 2, h, d / 2 + 1.4, 'timber', 0.16),
    ...roof({ w, d: t + 2.4, y: h, rise: 2.8, z: d / 2 - t / 2 + 0.6 }),
    ...roof({ w, d: t, y: h, rise: 2.5, z: -d / 2 + t / 2 }),
    ...roof({ w: t, d: d - t, y: h, rise: 2.4, x: -w / 2 + t / 2 }),
    ...roof({ w: t, d: d - t, y: h, rise: 2.4, x: w / 2 - t / 2 }),
  ]
  frangipani(r).forEach((p) => out.push(xform(p, move(w * 0.5 - t - 2.4, 0, 2))))
  return out
}

/** Colonial school hall: long arcade, tiled roof, clock tower over the door. */
export const clockHall: Prop = () => {
  const w = 42
  const d = 12
  const h = 9
  const out: Piece[] = [
    box(w, h, d, 0, h / 2, 0, 'facade'),
    ...arcade(12, w, 4.8, d / 2 + 2.8, 'lime'),
    box(w, 0.4, 3.4, 0, 4.9, d / 2 + 1.5, 'lime'),
    ...roof({ w, d, y: h, rise: 4 }),
    box(6, 17, 6, 0, 8.5, d / 2 + 0.6, 'lime'),
    box(6.8, 0.6, 6.8, 0, 12.4, d / 2 + 0.6, 'lime'),
    box(6.8, 0.6, 6.8, 0, 17, d / 2 + 0.6, 'lime'),
  ]
  kandyanRoof(4.6, 4.6, 17.3, 4.6).forEach((p) => out.push(xform(p, move(0, 0, d / 2 + 0.6))))
  for (const s of [-1, 1]) {
    const dial = cyl(1.5, 1.5, 0.2, 0, 0, 0, 'white', 20)
    out.push(xform(dial, move(0, 14.7, d / 2 + 0.6 + s * 3.05).multiply(rotX(Math.PI / 2))))
  }
  return out
}

/** Assembly pavilion, open-sided, under a Kandyan roof. */
export const pavilion: Prop = () => [
  box(17, 0.8, 13, 0, 0.4, 0, 'plate'),
  box(18.4, 0.4, 14.4, 0, 0.2, 0, 'laterite'),
  ...posts(6, 15, 5, 5.4, 'timber', 0.24),
  ...posts(6, 15, 5, -5.4, 'timber', 0.24),
  ...posts(4, 9, 5, 0, 'timber', 0.24),
  ...kandyanRoof(16, 12, 5, 6.4),
]

/** Paved square with a lotus pond. */
export const plaza: Prop = (r) => {
  const size = r.range(19, 23)
  const out: Piece[] = [
    box(size, 0.3, size, 0, 0.15, 0, 'plate'),
    box(size * 0.52, 0.7, size * 0.52, 0, 0.35, 0, 'concrete'),
    box(size * 0.46, 0.1, size * 0.46, 0, 0.72, 0, 'water'),
  ]
  for (let i = 0; i < 9; i++) {
    const x = r.range(-size * 0.2, size * 0.2)
    const z = r.range(-size * 0.2, size * 0.2)
    out.push(cyl(0.6, 0.6, 0.05, x, 0.82, z, 'palm', 8))
    if (i % 3 === 0) out.push(cone(0.3, 0.5, x, 1.05, z, 'lotusPale', 6))
  }
  for (const s of [-1, 1]) {
    out.push(box(size * 0.3, 0.5, 0.8, 0, 0.55, s * size * 0.38, 'timber'))
    frangipani(r).forEach((p) => out.push(xform(p, move(s * size * 0.38, 0.2, s * size * 0.38))))
  }
  return out
}

/** Cricket ground: oval outfield, strip, rope, sight screens, tiled pavilion. */
export const cricketGround: Prop = () => {
  const disc = (rad: number, y: number, mat: MatKey): Piece => {
    const g = new CylinderGeometry(rad, rad, 0.1, 48)
    g.scale(1.25, 1, 1)
    g.translate(0, y, 0)
    return { geo: metric(g, 1, 1), mat }
  }
  const out: Piece[] = [
    disc(24.6, 0.12, 'white'),
    disc(24.2, 0.18, 'lawn'),
    box(4, 0.06, 20, 0, 0.27, 0, 'laterite'),
    box(13, 5, 0.4, 0, 3, 24.5, 'white'),
    box(13, 5, 0.4, 0, 3, -24.5, 'white'),
    box(8, 4.4, 15, -36, 2.2, 0, 'lime'),
    ...posts(5, 14, 4.4, 0, 'timber', 0.16).map((p) => xform(p, move(-30.6, 0, 0).multiply(rotY(Math.PI / 2)))),
  ]
  kandyanRoof(16, 10, 4.5, 4.6).forEach((p) => out.push(xform(p, move(-35, 0, 0).multiply(rotY(Math.PI / 2)))))
  for (const s of [-1, 1]) {
    for (const x of [-0.3, 0, 0.3]) out.push(box(0.08, 0.8, 0.08, x, 0.6, s * 9, 'white'))
  }
  // Scoreboard.
  out.push(box(0.5, 6, 11, 35, 5, 0, 'ink'), box(0.4, 2, 0.4, 35, 1, -4, 'mid'), box(0.4, 2, 0.4, 35, 1, 4, 'mid'))
  return out
}

/** Roadside kade: a plank stall under sheet roofing with king coconuts out front. */
export const kade: Prop = (r) => {
  const out: Piece[] = [
    box(4.6, 2.7, 3, 0, 1.35, 0, r.pick(['blueWash', 'mint', 'timber'] as const)),
    box(3.6, 1.3, 0.2, 0, 1.8, 1.5, 'ink'),
    box(4.2, 0.9, 0.9, 0, 0.45, 2.1, 'timber'),
    box(4.2, 0.8, 0.14, 0, 3.3, 2.1, r.pick(['red', 'yellow'] as const)),
    xform(box(5.6, 0.1, 5.4, 0, 0, 0, 'zincRust'), move(0, 2.95, 0.9).multiply(rotX(0.1))),
  ]
  for (let i = 0; i < 12; i++) {
    out.push(sphere(0.2, r.range(-1.9, 1.9), 1 + r.range(0, 0.25), 2.1 + r.range(-0.3, 0.3), 'orange', 6))
  }
  return out
}

/* -------------------------------------------------------------------------- */
/*  Industry                                                                   */
/* -------------------------------------------------------------------------- */

/** Godown: long zinc-roofed shed with roller doors and a loading dock. */
export const warehouse: Prop = (r) => {
  const w = r.range(28, 34)
  const d = r.range(16, 20)
  const h = 7.5
  const sheet = r.pick(['zinc', 'zincBlue', 'zincGreen'] as const)
  const out: Piece[] = [
    box(w, 2.4, d, 0, 1.2, 0, 'concrete'),
    box(w - 0.1, h - 2.4, d - 0.1, 0, 2.4 + (h - 2.4) / 2, 0, sheet),
    ...roof({ w, d, y: h, rise: 3.4, over: 0.8, mat: 'zinc', gable: sheet }),
    box(w * 0.9, 1, 3, 0, 0.5, d / 2 + 1.5, 'concrete'),
  ]
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * (w / 5.6)
    out.push(box(3.8, 4.2, 0.24, x, 3, d / 2 + 0.02, i % 2 ? 'boxBlue' : 'boxGrey'))
    out.push(box(4.6, 0.16, 2.4, x, 5.5, d / 2 + 1.1, 'mid'))
    // Ridge ventilators.
    out.push(sphere(0.6, x, h + 3.9, 0, 'mid', 8))
  }
  return out
}

/** Apparel plant: a north-light sawtooth over a long windowed shed. */
export const sawtoothFactory: Prop = (r) => {
  const w = r.int(10, 12) * 3
  const d = r.range(19, 23)
  const h = 6.8
  const teeth = r.int(5, 6)
  const tw = w / teeth
  const out: Piece[] = [box(w, h, d, 0, h / 2, 0, 'facade'), box(w * 0.3, 5, 6, -w * 0.3, 2.5, d / 2 + 3, 'facadeCool')]
  for (let i = 0; i < teeth; i++) {
    const a = -w / 2 + tw * i
    const b = a + tw
    const t = h + 3
    out.push(facets([[[a, h, d / 2], [a, h, -d / 2], [b, t, -d / 2], [b, t, d / 2]].reverse() as P3[]], 'zinc'))
    out.push(facets([[[b, h, d / 2], [b, h, -d / 2], [b, t, -d / 2], [b, t, d / 2]]], 'glass'))
    out.push(facets([[[a, h, d / 2], [b, h, d / 2], [b, t, d / 2]], [[b, h, -d / 2], [a, h, -d / 2], [b, t, -d / 2]]], 'lime'))
  }
  return out
}

/** Hill-country tea factory: four white floors of windows under a green roof. */
export const teaFactory: Prop = () => {
  const w = 36
  const d = 12
  const h = floorsTall(4)
  return [
    box(w + 1, 0.8, d + 1, 0, 0.4, 0, 'concrete'),
    box(w, h, d, 0, h / 2, 0, 'facade'),
    ...roof({ w, d, y: h, rise: 4, over: 0.7, mat: 'zincGreen', gable: 'lime' }),
    // Withering-loft lantern on the ridge.
    box(w * 0.5, 2, 2.6, 0, h + 4, 0, 'lime'),
    ...roof({ w: w * 0.5, d: 2.6, y: h + 5, rise: 1.1, over: 0.4, mat: 'zincGreen', gable: 'lime' }),
    box(11, 6.8, 9, w / 2 + 3, 3.4, 2, 'facade'),
    ...roof({ w: 11, d: 9, y: 6.8, rise: 2.6, over: 0.5, mat: 'zincGreen', x: w / 2 + 3, z: 2 }),
    cyl(0.5, 0.6, 19, w / 2 + 6, 9.5, -4, 'mid', 10),
    box(14, 1.5, 0.2, 0, h - 0.4, d / 2 + 0.2, 'green'),
  ]
}

const BOXES = ['boxRed', 'boxBlue', 'boxGreen', 'boxOrange', 'boxGrey'] as const

/** Stacked shipping containers. */
export const containerStack: Prop = (r) => {
  const out: Piece[] = []
  const cols = r.int(2, 3)
  const rows = r.int(3, 5)
  for (let x = 0; x < cols; x++) {
    for (let z = 0; z < rows; z++) {
      for (let y = 0, n = r.int(1, 4); y < n; y++) {
        out.push(box(6.1, 2.55, 2.44, (x - (cols - 1) / 2) * 6.6, 1.3 + y * 2.6, (z - (rows - 1) / 2) * 2.7, r.pick(BOXES)))
      }
    }
  }
  return out
}

/** Apartment block going up: slabs, columns, bamboo scaffold, green netting. */
export const scaffoldFrame: Prop = (r) => {
  const w = r.range(14, 18)
  const d = r.range(11, 14)
  const floors = r.int(4, 7)
  const fh = 3.3
  const out: Piece[] = []
  for (let f = 0; f <= floors; f++) out.push(box(w, 0.35, d, 0, f * fh + 0.2, 0, 'concrete'))
  for (let i = 0; i < 4; i++) {
    for (const z of [-1, 0, 1]) {
      // Columns run past the top slab, as rebar starters do.
      out.push(box(0.55, floors * fh + 1.4, 0.55, (i / 3 - 0.5) * (w - 1), (floors * fh + 1.4) / 2, z * (d / 2 - 0.6), 'concrete'))
    }
  }
  for (let f = 0; f < floors - 1; f++) {
    if (r.chance(0.7)) out.push(box(w * 0.7, fh - 0.4, 0.2, r.range(-1, 1), f * fh + fh / 2 + 0.2, -d / 2 + 0.5, 'brick'))
  }
  for (let i = 0; i <= 7; i++) {
    out.push(cyl(0.07, 0.08, floors * fh + 2, (i / 7 - 0.5) * (w + 1), (floors * fh + 2) / 2, d / 2 + 1.3, 'timber', 5))
  }
  for (let f = 1; f <= floors; f++) out.push(box(w + 1, 0.1, 1.1, 0, f * fh, d / 2 + 1, 'timber'))
  out.push(box(w * 0.5, fh * 2.2, 0.06, -w * 0.25, fh * (floors - 1.4), d / 2 + 1.45, 'net'))
  return out
}

/** Filling station: flat canopy, pumps and a small shop. */
export const fuelStation: Prop = () => {
  const out: Piece[] = [
    box(25, 0.2, 18, 0, 0.1, 0, 'concrete'),
    box(20, 1.1, 11, 0, 6.2, 0, 'white'),
    box(20.2, 0.5, 11.2, 0, 6.2, 0, 'red'),
    box(8, 3.6, 6, 15, 1.8, 0, 'lime'),
    box(6.6, 2.2, 0.2, 15, 1.7, 3.05, 'ink'),
  ]
  for (const sx of [-1, 1]) {
    out.push(box(0.8, 6, 0.8, sx * 6, 3, 0, 'light'))
    out.push(box(1.6, 0.3, 6, sx * 6, 0.3, 0, 'yellow'))
    for (const sz of [-1, 1]) out.push(box(0.9, 1.9, 0.7, sx * 6, 1.3, sz * 1.8, 'red'))
  }
  return out
}

/** A container ship lying along X, waterline at y = 0. */
export const shipHull: Prop = (r) => {
  const len = 104
  const beam = 17
  const deck = 9
  // Hull in plan: square stern, parallel middle, pointed bow.
  const plan = new Shape()
  plan.moveTo(-len / 2, -beam * 0.42).lineTo(len * 0.32, -beam / 2)
  plan.quadraticCurveTo(len * 0.46, -beam * 0.36, len / 2, 0)
  plan.quadraticCurveTo(len * 0.46, beam * 0.36, len * 0.32, beam / 2).lineTo(-len / 2, beam * 0.42).closePath()
  const slab = (h: number, y: number, mat: MatKey): Piece => {
    const geo = new ExtrudeGeometry(plan, { depth: h, bevelEnabled: false, curveSegments: 6 })
    geo.setIndex([...Array(geo.attributes.position!.count).keys()])
    geo.applyMatrix4(rotX(-Math.PI / 2))
    geo.translate(0, y, 0)
    return { geo, mat }
  }
  const out: Piece[] = [
    slab(1.6, -0.2, 'red'),
    slab(deck - 1.4, 1.4, 'blue'),
    slab(0.3, deck, 'laterite'),
    box(10, 15, beam * 0.78, -len * 0.37, deck + 7.5, 0, 'facade'),
    box(11, 1.6, beam * 0.96, -len * 0.37, deck + 15.4, 0, 'white'),
    box(5, 8, 5, -len * 0.45, deck + 11, 0, 'orange'),
    cyl(0.2, 0.3, 7, -len * 0.37, deck + 19, 0, 'mid', 6),
  ]
  for (let b = 0; b < 9; b++) {
    for (let z = 0; z < 6; z++) {
      for (let y = 0, n = r.int(2, 4); y < n; y++) {
        out.push(box(6.1, 2.55, 2.4, -len * 0.27 + b * 6.9, deck + 1.6 + y * 2.6, (z - 2.5) * 2.55, r.pick(BOXES)))
      }
    }
  }
  return out
}

/* -------------------------------------------------------------------------- */
/*  Landmarks and landscape                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The core: a lotus-bud tower after Colombo's Nelum Kuluna. Slender shaft, a
 * double whorl of petals, a glazed gallery under the dome.
 */
export const lotusTower: Prop = () => {
  const lathe = (pts: [number, number][], mat: MatKey, u: number): Piece => ({
    geo: metric(new LatheGeometry(pts.map(([x, y]) => new Vector2(x, y)), 32), u, 1),
    mat,
  })
  const out: Piece[] = [
    cyl(27, 28, 1, 0, 0.5, 0, 'plate', 48),
    cyl(19, 19, 6.8, 0, 4.4, 0, 'facadeCool', 40),
    cyl(20, 20, 0.6, 0, 8, 0, 'light', 40),
    lathe([[11, 8], [6.4, 11], [4.4, 17], [3.5, 28], [3.2, 44]], 'lime', 24),
    lathe([[3.2, 43], [6, 45], [8.4, 49], [8.8, 53.4]], 'lotus', 24),
    cyl(8.3, 8.8, 3.4, 0, 55, 0, 'curtainBlue', 32),
    cyl(9.3, 9.3, 0.5, 0, 56.8, 0, 'light', 32),
    lathe([[7.8, 57], [7.2, 59.4], [5, 61.6], [1.8, 62.8], [0, 62.9]], 'lotusPale', 24),
    cyl(0.16, 0.7, 11, 0, 67.5, 0, 'gold', 8),
  ]
  // Eight ribs up the shaft, flaring into buttresses at the foot.
  for (let i = 0; i < 8; i++) {
    const turn = rotY((i / 8) * Math.PI * 2)
    out.push(xform(box(0.35, 32, 0.5, 0, 28, 3.6, 'light'), turn))
    out.push(xform(xform(box(0.9, 13, 1.2, 0, 0, 0, 'light'), move(0, 13, 7.4).multiply(rotX(-0.42))), turn))
  }
  for (const [n, at, y, tilt, mat] of [
    [10, 8, 49.8, 0.26, 'lotusPale'],
    [10, 7, 47, 0.46, 'lotus'],
  ] as const) {
    for (let i = 0; i < n; i++) {
      const petal = new SphereGeometry(1, 8, 8)
      petal.scale(2.3, 5.6, 0.6)
      petal.applyMatrix4(move(0, y, at).multiply(rotX(tilt)))
      petal.applyMatrix4(rotY(((i + (mat === 'lotus' ? 0 : 0.5)) / n) * Math.PI * 2))
      out.push({ geo: petal, mat })
    }
  }
  return out
}

/** A whitewashed dagoba on its terrace, with the gilded spire. */
export const stupa: Prop = () => {
  const profile = [
    [15, 0], [15, 1], [14, 1.1], [14, 2.1], [13, 2.2], [13, 3.2],
    [12.2, 3.4], [12.3, 6], [11.6, 9], [9.8, 12], [6.8, 14.2], [3.4, 15.2], [0, 15.4],
  ].map(([x, y]) => new Vector2(x, y))
  const out: Piece[] = [
    box(46, 1, 46, 0, 0.5, 0, 'sand'),
    { geo: metric(new LatheGeometry(profile, 40), 80, 24), mat: 'lime' },
    box(5, 3.4, 5, 0, 16.6, 0, 'lime'),
    box(5.6, 0.5, 5.6, 0, 18.4, 0, 'lime'),
    cone(1.9, 10, 0, 23.6, 0, 'lime', 16),
    cone(0.6, 3.4, 0, 30, 0, 'gold', 10),
  ]
  out[1]!.geo.translate(0, 1, 0)
  // Gate at each cardinal, and a low wall between.
  for (let i = 0; i < 4; i++) {
    const turn = rotY((i * Math.PI) / 2)
    for (const s of [-1, 1]) {
      out.push(xform(box(19, 1.5, 0.6, s * 13.2, 1.7, 22.6, 'lime'), turn))
      out.push(xform(box(1.2, 3, 1.2, s * 3.4, 2.4, 22.6, 'lime'), turn))
    }
  }
  return out
}

/** Southern fort lighthouse on its rampart. */
export const lighthouse: Prop = () => [
  box(16, 4, 16, 0, 2, 0, 'rock'),
  cyl(2.1, 3.3, 22, 0, 15, 0, 'lime', 18),
  cyl(3, 3, 0.5, 0, 26.2, 0, 'lime', 18),
  cyl(1.6, 1.6, 2.6, 0, 27.7, 0, 'glass', 12),
  cone(2, 1.8, 0, 29.9, 0, 'red', 12),
]

/** The great rock: sheer stained gneiss with a flat, wooded summit. */
export const rockFortress: Prop = (r) => {
  const geo = new CylinderGeometry(30, 42, 74, 44, 14)
  const pos = geo.attributes.position!
  const phase = r.range(0, 6)
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    const a = Math.atan2(z, x)
    // Angular lobes with vertical drift: buttresses, not noise.
    const k = 1 + 0.13 * Math.sin(a * 3 + phase + y * 0.02) + 0.06 * Math.sin(a * 7 + y * 0.09) + 0.03 * Math.sin(a * 17 + y * 0.3)
    pos.setXYZ(i, x * k * 1.35, y + 37 + (y > 36 ? Math.sin(x * 0.2) * 1.6 : 0), z * k)
  }
  geo.computeVertexNormals()
  const out: Piece[] = [{ geo: metric(geo, 220, 74), mat: 'rock' }]
  for (let i = 0; i < 26; i++) {
    const a = r.range(0, Math.PI * 2)
    out.push(sphere(r.range(6, 11), Math.cos(a) * r.range(48, 64), r.range(0, 4), Math.sin(a) * r.range(38, 52), 'leafDark', 8))
  }
  for (let i = 0; i < 12; i++) {
    out.push(sphere(r.range(2, 4), r.range(-28, 28), 75, r.range(-18, 18), 'leaf', 7))
  }
  return out
}

/** Forested hill for the horizon. */
export const hill: Prop = (r) => {
  const geo = new SphereGeometry(100, 30, 12, 0, Math.PI * 2, 0, Math.PI / 2)
  const pos = geo.attributes.position!
  const a = r.range(0, 9)
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const z = pos.getZ(i)
    const k = 1 + 0.24 * Math.sin(x * 0.045 + a) * Math.cos(z * 0.05 + a) + 0.1 * Math.sin((x - z) * 0.11)
    pos.setY(i, pos.getY(i) * 0.2 * k - 1)
  }
  geo.computeVertexNormals()
  return [{ geo: metric(geo, 300, 100), mat: 'leafDark' }]
}

/** Tea slope: contour hedges stepping up a knoll, with a path cut through. */
export const teaHill: Prop = (r) => {
  const out: Piece[] = []
  const rings = 11
  const R = r.range(30, 36)
  const rise = r.range(1.2, 1.5)
  for (let i = 0; i < rings; i++) {
    const rad = R * (1 - i / (rings + 1))
    out.push(cyl(rad, rad + 0.6, rise, 0, rise * (i + 0.5), 0, 'laterite', 30))
    const hedge = new TorusGeometry(rad - 0.9, 0.85, 5, 34, Math.PI * 1.94)
    hedge.applyMatrix4(rotX(Math.PI / 2))
    hedge.scale(1, 0.8, 1)
    hedge.translate(0, rise * (i + 1) + 0.25, 0)
    out.push({ geo: metric(hedge, 100, 4), mat: 'tea' })
  }
  out.push(cyl(R / (rings + 1), R / (rings + 1), 0.3, 0, rise * rings, 0, 'tea', 10))
  return out
}

/** Paddy field: bunded plots, some planted, some flooded and waiting. */
export const paddyField: Prop = (r) => {
  const out: Piece[] = [box(52, 0.5, 38, 0, 0.1, 0, 'laterite')]
  for (let x = 0; x < 4; x++) {
    for (let z = 0; z < 3; z++) {
      const wet = r.chance(0.3)
      out.push(
        box(12, wet ? 0.1 : 0.5, 11.6, (x - 1.5) * 12.9, wet ? 0.36 : 0.45, (z - 1) * 12.5, wet ? 'water' : 'paddy'),
      )
    }
  }
  return out
}

/** Coconut palm: a leaning, curving trunk and a crown of drooping fronds. */
export const palm: Prop = (r) => {
  const h = r.range(9, 14)
  const lean = r.range(0.8, 2.6)
  const out: Piece[] = []
  const segs = 5
  const bend = (t: number) => lean * t * t
  for (let i = 0; i < segs; i++) {
    const t0 = i / segs
    const t1 = (i + 1) / segs
    const dx = bend(t1) - bend(t0)
    const seg = h / segs
    const piece = cyl(0.19 - 0.05 * t1, 0.21 - 0.05 * t0, seg * 1.05, 0, 0, 0, 'trunk', 5)
    out.push(xform(piece, move((bend(t0) + bend(t1)) / 2, seg * (i + 0.5), 0).multiply(rotZ(-Math.atan2(dx, seg)))))
  }
  const fronds = 11
  const polys: P3[][] = []
  for (let i = 0; i < fronds; i++) {
    const a = (i / fronds) * Math.PI * 2 + r.range(-0.2, 0.2)
    const len = r.range(3.8, 4.8)
    const lift = r.range(0.3, 1.3)
    const c = Math.cos(a)
    const s = Math.sin(a)
    // Each frond is a folded blade: two strips hanging off a drooping midrib.
    const rib = [0, 0.35, 0.7, 1].map((t) => ({
      o: t * len,
      y: h + lift * Math.sin(t * 2.4) - t * t * 2.7,
      w: [0.12, 0.75, 0.62, 0.05][Math.round(t * 2.9)]!,
    }))
    for (let k = 0; k < 3; k++) {
      const p = rib[k]!
      const q = rib[k + 1]!
      for (const side of [-1, 1]) {
        const edge = (b: typeof p): P3 => [lean + c * b.o - s * b.w * side, b.y - b.w * 0.55, s * b.o + c * b.w * side]
        const mid = (b: typeof p): P3 => [lean + c * b.o, b.y, s * b.o]
        const quad: P3[] = side > 0 ? [edge(p), edge(q), mid(q), mid(p)] : [mid(p), mid(q), edge(q), edge(p)]
        // Both faces, because fronds are seen from above and from the road.
        polys.push(quad, [...quad].reverse())
      }
    }
  }
  out.push(facets(polys, 'palm'))
  for (let i = 0; i < 2; i++) {
    out.push(sphere(0.3, lean + Math.cos(i * 1.6) * 0.35, h - 0.35, Math.sin(i * 1.6) * 0.35, i % 2 ? 'orange' : 'leaf', 5))
  }
  return out
}

/** Rain tree: short trunk, splayed limbs, a wide flat umbrella. */
export const tree: Prop = (r) => {
  const h = r.range(6.5, 9.5)
  const out: Piece[] = [cyl(0.3, 0.5, h * 0.6, 0, h * 0.3, 0, 'timber', 6)]
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + r.range(-0.3, 0.3)
    const o = i === 0 ? 0 : h * r.range(0.26, 0.4)
    const rad = h * r.range(0.24, 0.32)
    const puff = new SphereGeometry(rad, 7, 4)
    puff.scale(1.15, 0.58, 1.15)
    puff.translate(Math.cos(a) * o, h * r.range(0.74, 0.9), Math.sin(a) * o)
    out.push({ geo: metric(puff, 8, 4), mat: i % 2 ? 'leaf' : 'leafDark' })
  }
  return out
}

/** Frangipani: a low forked tree in flower. */
export const frangipani: Prop = (r) => {
  const out: Piece[] = [cyl(0.12, 0.2, 1.7, 0, 0.85, 0, 'trunk', 5)]
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2
    const o = r.range(0.7, 1.3)
    const y = r.range(2.2, 3.1)
    out.push(sphere(r.range(0.6, 0.9), Math.cos(a) * o, y, Math.sin(a) * o, 'leaf', 7))
    out.push(sphere(0.34, Math.cos(a) * o * 1.1, y + 0.55, Math.sin(a) * o * 1.1, 'flower', 5))
  }
  return out
}

/* ---- The same trees with cut-out leaves, for devices that can afford them ---- */

/** Cards from corners, each with its own normal and place on the leaf sheet. */
function sheetOf(quads: { at: [P3, P3, P3, P3]; normal: P3[]; uv: [number, number][] }[], mat: MatKey): Piece {
  const position = quads.flatMap((q) => q.at.flat())
  const normal = quads.flatMap((q) => q.normal.flat())
  const uv = quads.flatMap((q) => q.uv.flat())
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(position, 3))
  geo.setAttribute('normal', new Float32BufferAttribute(normal, 3))
  geo.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geo.setIndex(quads.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((n) => n + i * 4)))
  return { geo, mat }
}

/**
 * A ball of leaf cards. They face every way but are all lit as the rounded crown
 * they belong to, which is what stops a tree looking like a stack of postcards.
 */
function crown(
  r: Rng, n: number, size: number, at: P3, spread: P3, region: readonly [number, number, number, number], mat: MatKey,
): Piece {
  const [u0, v0, u1, v1] = region
  return sheetOf(
    Array.from({ length: n }, (_, i) => {
      // Evenly round the sphere, upper part favoured.
      const y = 1 - 1.45 * ((i + 0.5) / n)
      const a = i * 2.39996 + r.range(-0.3, 0.3)
      const ring = Math.sqrt(Math.max(0, 1 - y * y))
      const out = new Vector3(Math.cos(a) * ring, y, Math.sin(a) * ring)
      const c = new Vector3(at[0] + out.x * spread[0], at[1] + out.y * spread[1], at[2] + out.z * spread[2])
      const face = out.clone().add(new Vector3(r.range(-0.7, 0.7), r.range(-0.2, 0.9), r.range(-0.7, 0.7))).normalize()
      const s = size * r.range(0.8, 1.2)
      const side = new Vector3(-face.z, 0, face.x).normalize().multiplyScalar(s / 2)
      const top = new Vector3().crossVectors(side, face).normalize().multiplyScalar(s / 2)
      const corner = (x: number, z: number): P3 => c.clone().addScaledVector(side, x).addScaledVector(top, z).toArray() as P3
      const lit = out.clone().setY(out.y + 0.35).normalize().toArray() as P3
      return {
        at: [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)],
        normal: [lit, lit, lit, lit],
        uv: [[u0, v1], [u1, v1], [u1, v0], [u0, v0]],
      }
    }),
    mat,
  )
}

const leafyPalm: Prop = (r) => {
  // Identical trunk to `palm`: the same draws from the same seed.
  const trunk = palm(r).filter((p) => p.mat !== 'palm')
  const top = new Vector3()
  const box = new Box3()
  for (const p of trunk) if (p.mat === 'trunk') {
    p.geo.computeBoundingBox()
    if (p.geo.boundingBox!.max.y > top.y) box.copy(p.geo.boundingBox!).getCenter(top).setY(box.max.y)
  }
  const quads: Parameters<typeof sheetOf>[0] = []
  const fronds = 15
  const [u0, v0, u1, v1] = LEAF.frond
  for (let i = 0; i < fronds; i++) {
    const a = i * 2.39996 + r.range(-0.2, 0.2)
    const young = i / fronds
    const len = r.range(4.4, 5.6) * (1 - 0.25 * young)
    const lift = 0.4 + 2.6 * young
    const droop = r.range(3.2, 4.2) * (1 - 0.55 * young)
    const c = Math.cos(a)
    const s = Math.sin(a)
    const rib = [0, 1 / 3, 2 / 3, 1].map((t) => ({ t, o: t * len, y: top.y - 0.15 + lift * t - droop * t * t }))
    const w = 1.05
    for (let k = 0; k < 3; k++) {
      for (const side of [-1, 1]) {
        const mid = (b: (typeof rib)[0]): P3 => [top.x + c * b.o, b.y, top.z + s * b.o]
        const edge = (b: (typeof rib)[0]): P3 => [top.x + c * b.o - s * w * side, b.y - 0.5, top.z + s * b.o + c * w * side]
        const p = rib[k]!
        const q = rib[k + 1]!
        const u = (t: number) => u0 + (u1 - u0) * t
        const centre = (v0 + v1) / 2
        const rim = side < 0 ? v0 : v1
        const n = new Vector3(c * 0.45 - s * 0.35 * side, 1, s * 0.45 + c * 0.35 * side).normalize().toArray() as P3
        quads.push({
          at: [mid(p), mid(q), edge(q), edge(p)],
          normal: [n, n, n, n],
          uv: [[u(p.t), centre], [u(q.t), centre], [u(q.t), rim], [u(p.t), rim]],
        })
      }
    }
  }
  return [...trunk, sheetOf(quads, 'cardPalm')]
}

const leafyTree: Prop = (r) => {
  const h = r.range(6.5, 9.5)
  const out: Piece[] = [cyl(0.16, 0.45, h * 0.78, 0, h * 0.39, 0, 'timber', 6)]
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + r.range(-0.3, 0.3)
    const o = i === 0 ? 0 : h * r.range(0.26, 0.4)
    const rad = h * r.range(0.24, 0.32)
    const at: P3 = [Math.cos(a) * o, h * r.range(0.74, 0.9), Math.sin(a) * o]
    // A dark heart, so there is depth behind the leaves rather than sky.
    const heart = new SphereGeometry(rad * 0.62, 6, 3)
    heart.scale(1.1, 0.5, 1.1)
    heart.translate(...at)
    out.push({ geo: metric(heart, 8, 4), mat: 'leafDark' })
    out.push(crown(r, 14, rad * 1.1, at, [rad * 1.02, rad * 0.5, rad * 1.02], LEAF.spray, i % 2 ? 'cardLeaf' : 'cardLeafDark'))
  }
  return out
}

const leafyFrangipani: Prop = (r) => {
  const out: Piece[] = [cyl(0.12, 0.2, 1.7, 0, 0.85, 0, 'trunk', 5)]
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2
    const o = r.range(0.7, 1.3)
    const at: P3 = [Math.cos(a) * o, r.range(2.2, 3.1), Math.sin(a) * o]
    out.push(sphere(0.42, ...at, 'leafDark', 5))
    out.push(crown(r, 7, 1.5, at, [0.55, 0.45, 0.55], LEAF.blossom, 'cardLeaf'))
  }
  return out
}

/** Outrigger canoe drawn up on the sand. */
export const oruwa: Prop = (r) => {
  const hull = new SphereGeometry(1, 10, 6)
  hull.scale(4.2, 0.7, 0.42)
  hull.translate(0, 0.7, 0)
  return [
    { geo: metric(hull, 8, 2), mat: r.pick(['blue', 'red', 'green'] as const) },
    box(6, 0.14, 0.5, 0, 1.2, 0, 'timber'),
    box(0.12, 0.12, 3.4, 1.3, 1.25, 1.6, 'timber'),
    box(0.12, 0.12, 3.4, -1.3, 1.25, 1.6, 'timber'),
    box(5.4, 0.24, 0.24, 0, 0.3, 3.2, 'timber'),
  ]
}

/** Severed pipe run, for the derelict yard: it leaves one building and stops. */
export const brokenPipe: Prop = (r) => {
  const len = r.range(12, 20)
  return [
    xform(cyl(0.4, 0.4, len, 0, 0, 0, 'zincRust', 8), move(0, 2.6, 0).multiply(rotZ(Math.PI / 2 - 0.1))),
    box(0.3, 2.4, 0.3, -len * 0.3, 1.2, 0, 'mid'),
    box(0.3, 2.9, 0.3, len * 0.3, 1.4, 0, 'mid'),
  ]
}

/* -------------------------------------------------------------------------- */
/*  Vehicles - all facing +Z, so a heading rotation is all they need            */
/* -------------------------------------------------------------------------- */

/** Wheels as thin discs across X. */
function wheels(track: number, axles: number[], rad: number): Piece[] {
  return axles.flatMap((z) =>
    [-1, 1].map((s) =>
      xform(cyl(rad, rad, 0.26, 0, 0, 0, 'ink', 10), move((s * track) / 2, rad, z).multiply(rotZ(Math.PI / 2))),
    ),
  )
}

/** Three-wheeler. `body` is the paint; the hood is always black. */
export const threeWheeler = (body: MatKey): Piece[] => [
  box(1.35, 0.6, 1.9, 0, 0.72, -0.3, body),
  box(0.9, 0.75, 0.6, 0, 0.8, 0.95, body),
  box(1.4, 0.16, 2.1, 0, 1.78, -0.25, 'ink'),
  box(1.3, 0.8, 0.12, 0, 1.35, -1.24, 'ink'),
  box(1.05, 0.6, 0.06, 0, 1.42, 0.8, 'glass'),
  box(0.26, 0.22, 0.06, 0, 0.92, 1.27, 'lamp'),
  ...[-1, 1].map((s) => box(0.16, 0.14, 0.05, s * 0.5, 0.8, -1.27, 'tail')),
  ...[-1, 1].map((s) => box(0.07, 0.8, 0.07, s * 0.6, 1.35, 0.72, 'ink')),
  ...wheels(1.2, [-0.8], 0.27),
  xform(cyl(0.27, 0.27, 0.16, 0, 0, 0, 'ink', 10), move(0, 0.27, 1.15).multiply(rotZ(Math.PI / 2))),
]

/** The red public bus: silver waist, long window line, roof rack. */
export const publicBus = (): Piece[] => [
  box(2.5, 1.5, 10.4, 0, 1.3, 0, 'red'),
  box(2.52, 0.16, 10.42, 0, 1.75, 0, 'white'),
  box(2.42, 0.85, 10.2, 0, 2.3, 0, 'ink'),
  box(2.5, 0.4, 10.4, 0, 2.9, 0, 'red'),
  ...[-4, -2.4, -0.8, 0.8, 2.4, 4].map((z) => box(2.52, 0.9, 0.14, 0, 2.3, z, 'red')),
  box(1.9, 0.14, 4, 0, 3.24, -1.5, 'mid'),
  ...[-1, 1].flatMap((s) => [
    box(0.4, 0.26, 0.06, s * 0.85, 0.95, 5.22, 'lamp'),
    box(0.3, 0.3, 0.06, s * 0.95, 1.05, -5.22, 'tail'),
  ]),
  ...wheels(2.3, [-3.2, 3.4], 0.52),
]

/** Painted lorry with a high boarded bed. */
export const lorry = (bed: MatKey): Piece[] => [
  box(2.3, 1.9, 1.9, 0, 1.75, 3, 'orange'),
  box(2.1, 0.75, 0.1, 0, 2.15, 3.97, 'ink'),
  box(2.4, 1.9, 5.6, 0, 2.05, -0.9, bed),
  box(2, 0.3, 7.6, 0, 0.8, 0, 'dark'),
  ...[-1, 1].flatMap((s) => [
    box(0.36, 0.26, 0.06, s * 0.8, 1.15, 3.97, 'lamp'),
    box(0.26, 0.2, 0.06, s * 0.85, 0.85, -3.82, 'tail'),
  ]),
  ...wheels(2.2, [-2.4, 2.9], 0.5),
]

export const tuktuk: Prop = (r) => threeWheeler(r.pick(['red', 'green', 'blue'] as const))
export const bus: Prop = () => publicBus()
export const truck: Prop = (r) => lorry(r.pick(['boxBlue', 'timber', 'boxGreen'] as const))

/* -------------------------------------------------------------------------- */
/*  Index                                                                      */
/* -------------------------------------------------------------------------- */

/** Turbines are instanced at one size and scaled, so the rotors can be too. */
export const TURBINE_HEIGHT = 32

export const LIBRARY = {
  lotusTower,
  officeTower,
  landmarkTower,
  roundTower,
  colonialBlock,
  storefrontRow,
  hospitalBlock,
  house,
  campusBlock,
  clockHall,
  pavilion,
  plaza,
  cricketGround,
  kade,
  warehouse,
  sawtoothFactory,
  teaFactory,
  containerStack,
  scaffoldFrame,
  fuelStation,
  shipHull,
  stupa,
  lighthouse,
  rockFortress,
  hill,
  teaHill,
  paddyField,
  palm,
  tree,
  frangipani,
  oruwa,
  brokenPipe,
  tuktuk,
  bus,
  truck,
  windTurbine: windTurbine(TURBINE_HEIGHT),
  siloCluster,
  rackRow,
  tank,
  crane,
  siteHuts,
  chimney,
  pipeRack,
  conveyor,
  gantryCrane,
  palletYard,
  solarField,
  quayCrane,
  pylon,
  streetLamp,
  waterTower,
} satisfies Record<string, Prop>

/** Cut-out versions of props that have one. */
export const LEAFY: Partial<Record<PropName, Prop>> = {
  palm: leafyPalm,
  tree: leafyTree,
  frangipani: leafyFrangipani,
}

export type PropName = keyof typeof LIBRARY

/* -------------------------------------------------------------------------- */
/*  Geometry for the animated layers                                           */
/* -------------------------------------------------------------------------- */

/**
 * A single walking person, centred on the origin with feet at y = 0.
 *
 * Clothes are white so each person's instance colour dyes them; the crowd shader
 * moves the whole figure along its path.
 */
export function figurePieces(): Piece[] {
  const h = 1.75
  const torso = new CapsuleGeometry(h * 0.13, h * 0.34, 3, 8)
  torso.translate(0, h * 0.54, 0)
  return [
    { geo: torso, mat: 'white' },
    sphere(h * 0.1, 0, h * 0.9, 0, 'timber', 8),
    // A leg either side of the centreline, so the shader can swing them by sign.
    ...[-1, 1].map((s) => box(h * 0.075, h * 0.34, h * 0.09, s * h * 0.055, h * 0.17, 0, 'timber')),
  ]
}

/** Turbine blade assembly, pivoting about the origin in its own XY plane. */
export function bladeGeometry(length: number): BufferGeometry {
  const parts: BufferGeometry[] = []
  for (let i = 0; i < 3; i++) {
    const blade = new BoxGeometry(0.55, length, 0.16)
    const pos = blade.attributes.position!
    for (let v = 0; v < pos.count; v++) {
      if (pos.getY(v) > 0) {
        pos.setX(v, pos.getX(v) * 0.28)
        pos.setZ(v, pos.getZ(v) * 0.5)
      }
    }
    pos.needsUpdate = true
    blade.translate(0, length / 2, 0)
    blade.applyMatrix4(rotZ((i * Math.PI * 2) / 3))
    parts.push(blade)
  }
  const hub = new SphereGeometry(0.75, 10, 6)
  parts.push(hub)

  const merged = mergeGeometries(parts, false)!
  parts.forEach((g) => g.dispose())
  merged.deleteAttribute('uv')
  return merged
}

/**
 * A bird, pointing along local +Z with its wings spread on X.
 *
 * The wings are deliberately flat quads reaching out from the body, because the
 * flock shader flaps them by rotating any vertex with |x| above a threshold
 * about the body axis. Keeping the wing roots close to x = 0 and the tips far
 * out means the hinge lands where a shoulder would be without needing a
 * skinning rig or a second attribute.
 */
export function birdGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = []

  // Roughly a two-unit wingspan, against a 1.75-unit person and an 8-unit van.
  // Scale is the whole difference between birds and light aircraft here: built
  // at the size that felt right in isolation, they read from the scroll camera
  // as dark crosses the size of trucks, scattered over the model.
  const S = 0.28

  const body = new CapsuleGeometry(0.28 * S, 1.5 * S, 3, 5)
  body.applyMatrix4(rotX(Math.PI / 2))
  parts.push(body)

  const head = new SphereGeometry(0.3 * S, 5, 4)
  head.translate(0, 0.06 * S, 1.08 * S)
  parts.push(head)

  // Tail fan.
  const tail = new BoxGeometry(0.9 * S, 0.09 * S, 1.1 * S)
  tail.translate(0, 0, -1.35 * S)
  parts.push(tail)

  for (const s of [-1, 1]) {
    // Two panels per wing: an inner one that barely moves and an outer one that
    // gets most of the flap, which reads far more like a wingbeat than one rigid
    // plank hinged at the body.
    const inner = new BoxGeometry(1.5 * S, 0.08 * S, 1.0 * S)
    inner.translate(s * 0.95 * S, 0.04 * S, 0.1 * S)
    parts.push(inner)

    const outer = new BoxGeometry(1.9 * S, 0.07 * S, 0.72 * S)
    // Sweep the outer panel back, so the planform is a swept wing not a cross.
    outer.translate(s * 2.7 * S, 0.04 * S, -0.32 * S)
    parts.push(outer)
  }

  const merged = mergeGeometries(parts, false)!
  parts.forEach((g) => g.dispose())
  merged.deleteAttribute('uv')
  return merged
}

/** Wingspan of {@link birdGeometry}, so the flap shader knows where the tips are. */
export const BIRD_SPAN = 3.65 * 0.28
