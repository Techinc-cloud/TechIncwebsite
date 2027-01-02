/**
 * Self-check for the procedural city: npm run check:city
 *
 * Generates the whole world without a GPU and fails if anything in the layout
 * found no room, if geometry is broken, or if the budget is blown.
 */
import assert from 'node:assert/strict'
import { BatchedMesh, InstancedMesh, Mesh, MeshDepthMaterial, Texture, type BufferGeometry } from 'three'

import { buildCity } from '@/lib/three/city'
import { PLACES, ROUTES, landAt } from '@/lib/three/ground'
import { LEAFY, LIBRARY, type PropName } from '@/lib/three/props'
import { bakePieces } from '@/lib/three/instancing'
import { rng } from '@/lib/three/rng'
import { makeCardMaterial, makeSurfaceMaterial } from '@/lib/three/surfaces'

const tris = (g: BufferGeometry) => g.index!.count / 3

for (const name of Object.keys(LIBRARY) as PropName[]) {
  for (const seed of [1, 2, 3]) {
    for (const make of [LIBRARY[name], LEAFY[name]]) {
      if (!make) continue
      const geo = bakePieces(make(rng(seed)))
      for (const key of ['position', 'normal', 'uv'])
        assert(!geo.attributes[key]!.array.some(Number.isNaN), `${name}: NaN in ${key}`)
    }
  }
}

const start = performance.now()
const city = buildCity(makeSurfaceMaterial(true, true), {
  hinterland: true,
  flora: 1,
  shadows: true,
  leaves: { material: makeCardMaterial(new Texture(), true), depth: new MeshDepthMaterial() },
})
const ms = performance.now() - start

let draws = 0
let drawn = 0
let bytes = 0
city.group.traverse((o) => {
  if (!(o instanceof Mesh)) return
  draws++
  const g = o.geometry as BufferGeometry
  for (const a of [...Object.values(g.attributes), g.index!]) bytes += a.array.byteLength
  if (o instanceof InstancedMesh) drawn += tris(g) * o.count
  else if (!(o instanceof BatchedMesh)) drawn += tris(g)
  else for (let i = 0; i < o.instanceCount; i++) drawn += o.getGeometryRangeAt(o.getGeometryIdAt(i))!.count / 3
})

console.log({ draws, triangles: Math.round(drawn), megabytes: +(bytes / 1e6).toFixed(2), ms: Math.round(ms), dropped: city.dropped })
assert.equal(city.dropped, 0, 'some props found no room: enlarge a radius or trim a mix')
assert(draws <= 40, 'too many draw calls')
assert(drawn < 900_000, 'too many triangles')

// The land must stay out of anything built on it, and under everybody's feet.
assert(landAt(0, 0) === 0, 'the ground rises under the tower')
for (const { from, to } of ROUTES)
  for (let t = 0.1; t < 0.95; t += 0.05) {
    const h = landAt(from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t)
    assert(h < 0.3, `the ground rises ${h.toFixed(2)}m through a road`)
  }
for (const p of PLACES)
  for (let a = 0; a < 6.28; a += 0.2) {
    const h = landAt(p.at.x + Math.cos(a) * p.radius * 1.15, p.at.z + Math.sin(a) * p.radius * 1.15)
    assert(h < 0.3, `the ground rises ${h.toFixed(2)}m through a district`)
  }
