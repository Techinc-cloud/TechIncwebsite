/**
 * Procedural instancing.
 *
 * Each prop is generated a few times (its *variants*), and the city is thousands
 * of placements of those prototypes. Only prototypes live in GPU memory.
 *
 * Two paths, picked by how often a prototype is used:
 *   · Repeated ones (palms, lamps, trees) become an InstancedMesh: one draw each.
 *   · Everything else goes into one BatchedMesh: a single multi-draw for every
 *     building in the city, with each building frustum-culled on its own.
 */

import {
  BatchedMesh,
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  InstancedMesh,
  Material,
  Matrix4,
  MeshStandardMaterial,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

import { LEAFY, LIBRARY, type Piece, type PropName } from './props'
import { rng } from './rng'
import { LOOKS, lookBytes } from './surfaces'

/** Distinct shapes generated per prop. */
const VARIANTS = 3
/** Placements at which a prototype earns its own InstancedMesh. */
const INSTANCE_FROM = 12
/** Greenery thins out on weaker tiers; buildings never do. */
const FLORA: ReadonlySet<PropName> = new Set<PropName>(['palm', 'tree', 'frangipani'])

/** Merge painted pieces into one geometry carrying colour and surface id. */
export function bakePieces(pieces: Piece[]): BufferGeometry {
  const geos = pieces.map(({ geo, mat, tint }) => {
    const n = geo.attributes.position!.count
    const bytes = lookBytes(mat, tint)
    const colors = new Uint8Array(n * 4)
    for (let i = 0; i < n; i++) colors.set(bytes, i * 4)
    geo.setAttribute('color', new BufferAttribute(colors, 4, true))
    return geo
  })
  const merged = mergeGeometries(geos, false)
  geos.forEach((g) => g.dispose())
  if (!merged) throw new Error('[city] pieces have mismatched attributes')
  return merged
}

interface Prototype {
  name: PropName
  geo: BufferGeometry
  /** Cut-out leaves, drawn with their own material at the same placements. */
  cards: BufferGeometry | null
  /** Half extents on the ground, for overlap tests. */
  hx: number
  hz: number
  at: { matrix: Matrix4; tint: Color }[]
}

const WHITE = new Color(1, 1, 1)

/** What cut-out foliage is drawn with; see foliage.ts. */
export interface Leaves {
  material: Material
  depth: Material
}

export class PropBatch {
  constructor(private leaves?: Leaves) {}

  private protos = new Map<string, Prototype>()

  prototype(name: PropName, variant = 0): Prototype {
    const v = variant % VARIANTS
    const id = `${name}:${v}`
    let proto = this.protos.get(id)
    if (!proto) {
      // Seeded by name, so adding a prop never reshuffles the others.
      let seed = 17 + v * 101
      for (const ch of name) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0
      // Measured on the solid shape either way, so the layout never depends on
      // what a device can draw.
      let pieces = LIBRARY[name](rng(seed))
      const b = new Box3()
      for (const p of pieces) {
        p.geo.computeBoundingBox()
        b.union(p.geo.boundingBox!)
      }
      const leafy = this.leaves && LEAFY[name]
      if (leafy) {
        pieces.forEach((p) => p.geo.dispose())
        pieces = leafy(rng(seed))
      }
      const isCard = (p: Piece) => LOOKS[p.mat][0] === 'card'
      const cards = pieces.filter(isCard)
      proto = {
        name,
        geo: bakePieces(pieces.filter((p) => !isCard(p))),
        cards: cards.length ? bakePieces(cards) : null,
        hx: Math.max(-b.min.x, b.max.x),
        hz: Math.max(-b.min.z, b.max.z),
        at: [],
      }
      this.protos.set(id, proto)
    }
    return proto
  }

  place(name: PropName, variant: number, matrix: Matrix4, tint: Color = WHITE): void {
    this.prototype(name, variant).at.push({ matrix, tint })
  }

  /** @param flora 0-1 share of the greenery to draw. */
  build(material: MeshStandardMaterial, flora = 1, shadows = true) {
    const group = new Group()
    group.name = 'city'
    const used = [...this.protos.values()].filter((p) => p.at.length)
    const repeated = used.filter((p) => p.at.length >= INSTANCE_FROM || FLORA.has(p.name))
    const unique = used.filter((p) => !repeated.includes(p))
    const instancedMat = material.clone()
    // three's clone drops both of these.
    instancedMat.defines = { ...material.defines }
    instancedMat.onBeforeCompile = material.onBeforeCompile
    const greenery: { mesh: InstancedMesh; full: number }[] = []
    const meshes: (InstancedMesh | BatchedMesh)[] = []

    for (const p of repeated) {
      const mesh = new InstancedMesh(p.geo, instancedMat, p.at.length)
      p.at.forEach(({ matrix, tint }, i) => {
        mesh.setMatrixAt(i, matrix)
        mesh.setColorAt(i, tint)
      })
      if (FLORA.has(p.name)) greenery.push({ mesh, full: p.at.length })
      meshes.push(mesh)
      if (p.cards) {
        const cut = new InstancedMesh(p.cards, this.leaves!.material, p.at.length)
        // The same trees in the same places: share the buffers.
        cut.instanceMatrix = mesh.instanceMatrix
        cut.instanceColor = mesh.instanceColor
        cut.customDepthMaterial = this.leaves!.depth
        greenery.push({ mesh: cut, full: p.at.length })
        meshes.push(cut)
      }
    }

    if (unique.length) {
      const sum = (f: (p: Prototype) => number) => unique.reduce((n, p) => n + f(p), 0)
      const batch = new BatchedMesh(
        sum((p) => p.at.length),
        sum((p) => p.geo.attributes.position!.count),
        sum((p) => p.geo.index!.count),
        material,
      )
      // Overdraw is low from above, so sorting hundreds of ranges is wasted work.
      batch.sortObjects = false
      for (const p of unique) {
        const gid = batch.addGeometry(p.geo)
        for (const { matrix, tint } of p.at) {
          const id = batch.addInstance(gid)
          batch.setMatrixAt(id, matrix)
          batch.setColorAt(id, tint)
        }
        p.geo.dispose()
      }
      meshes.push(batch)
    }

    for (const m of meshes) {
      m.castShadow = shadows
      m.receiveShadow = shadows
      group.add(m)
    }

    const setFlora = (share: number) => {
      for (const g of greenery) g.mesh.count = Math.ceil(g.full * share)
    }
    setFlora(flora)

    return {
      group,
      /** Thin the greenery at runtime; used by the frame-rate watchdog. */
      setFlora,
      dispose() {
        meshes.forEach((m) => m.dispose())
        repeated.forEach((p) => {
          p.geo.dispose()
          p.cards?.dispose()
        })
        instancedMat.dispose()
      },
    }
  }
}
