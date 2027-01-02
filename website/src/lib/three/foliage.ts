/**
 * Leaves cut out of a texture, and the grass underfoot.
 *
 * The leaf sheet is drawn here at start-up rather than downloaded: fronds, sprays
 * and blades are simple shapes, and 512 pixels of them take a few milliseconds.
 *
 *   R  light and shade      G, A  cut-out (G for the shadow pass)      B  blossom
 */

import {
  BufferAttribute,
  DataTexture,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshDepthMaterial,
  RGBADepthPacking,
  DoubleSide,
  Uniform,
} from 'three'

import { MAX_HEIGHT, ROLLING, landAt, openness } from './ground'
import { rng } from './rng'
import { LEAF, makeCardMaterial } from './surfaces'

const SIZE = 512

type Layer = 'mask' | 'shade' | 'flower'

function draw(ctx: CanvasRenderingContext2D, layer: Layer): void {
  const r = rng(515)
  ctx.fillStyle = layer === 'shade' ? '#a0a0a0' : '#000'
  ctx.fillRect(0, 0, SIZE, SIZE)

  const paint = (tone: number, flower = false) => {
    ctx.fillStyle =
      layer === 'shade' ? `hsl(0 0% ${tone}%)` : layer === 'mask' || flower ? '#fff' : '#000'
  }
  /** A blade from (x, y), bulging to `w` and tapering to a point. */
  const blade = (x: number, y: number, angle: number, len: number, w: number, tone: number, flower = false) => {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(angle)
    paint(tone, flower)
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.quadraticCurveTo(len * 0.4, -w, len, 0)
    ctx.quadraticCurveTo(len * 0.4, w, 0, 0)
    ctx.fill()
    ctx.restore()
  }
  const clip = (x: number, y: number, w: number, h: number, body: () => void) => {
    ctx.save()
    ctx.beginPath()
    ctx.rect(x + 2, y + 2, w - 4, h - 4)
    ctx.clip()
    body()
    ctx.restore()
  }

  // Coconut frond: a midrib with leaflets raked toward the tip.
  clip(0, 0, 512, 128, () => {
    for (let x = 24; x < 496; x += 7) {
      const t = x / 512
      const len = 74 * Math.sin(Math.PI * Math.min(1, t * 0.82 + 0.16)) ** 0.6
      for (const side of [-1, 1]) blade(x, 64, side * (1.02 - t * 0.5 + r.range(-0.08, 0.08)), len, 4.6, r.range(55, 92))
    }
    blade(0, 64, 0, 510, 5, 100)
  })

  // Rain-tree spray: many small leaflets round forking twigs.
  clip(0, 128, 256, 256, () => {
    for (let i = 0; i < 230; i++) {
      const a = r.range(0, Math.PI * 2)
      const d = 108 * Math.sqrt(r())
      blade(128 + Math.cos(a) * d, 256 + Math.sin(a) * d, a + r.range(-0.9, 0.9), r.range(17, 27), 6.5, r.range(45, 98))
    }
  })

  // Frangipani: long leaves, then flowers on top.
  clip(256, 128, 256, 256, () => {
    for (let i = 0; i < 46; i++) {
      const a = r.range(0, Math.PI * 2)
      const d = r.range(8, 62)
      blade(384 + Math.cos(a) * d, 256 + Math.sin(a) * d, a + r.range(-0.4, 0.4), r.range(46, 62), 13, r.range(45, 90))
    }
    for (let i = 0; i < 9; i++) {
      const a = r.range(0, Math.PI * 2)
      const d = r.range(10, 88)
      for (let p = 0; p < 5; p++)
        blade(384 + Math.cos(a) * d, 256 + Math.sin(a) * d, (p / 5) * Math.PI * 2 + a, 17, 8, r.range(88, 100), true)
    }
  })

  // Grass: blades rising from the bottom edge.
  clip(0, 384, 512, 130, () => {
    for (let i = 0; i < 120; i++)
      blade(r.range(14, 498), 514, -Math.PI / 2 + r.range(-0.42, 0.42), r.range(58, 122), 4.2, r.range(50, 100))
  })
}

/** Fill the sheet in, a pass at a time so the page stays responsive. */
async function paintSheet(tex: DataTexture, breathe: () => Promise<void>): Promise<void> {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const data = tex.image.data
  for (const [layer, channels] of [['shade', [0]], ['mask', [1, 3]], ['flower', [2]]] as const) {
    draw(ctx, layer)
    const px = ctx.getImageData(0, 0, SIZE, SIZE).data
    for (let i = 0; i < data.length; i += 4) for (const c of channels) data[i + c] = px[i]!
    await breathe()
  }
  tex.needsUpdate = true
}

function blankSheet(): DataTexture {
  const tex = new DataTexture(new Uint8Array(SIZE * SIZE * 4), SIZE, SIZE)
  tex.magFilter = LinearFilter
  tex.minFilter = LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.anisotropy = 4
  return tex
}

/** @param smooth Alpha-to-coverage, where the target is multisampled. */
export function buildLeaves(smooth: boolean, rich: boolean) {
  const sheet = blankSheet()
  const material = makeCardMaterial(sheet, smooth, rich)
  // Leaves throw leaf-shaped shadows, not the shadows of their cards.
  const depth = new MeshDepthMaterial({
    depthPacking: RGBADepthPacking,
    alphaMap: sheet,
    alphaTest: 0.4,
    side: DoubleSide,
  })
  return {
    sheet,
    material,
    depth,
    /** Must finish before the first frame, which also bakes the shadows. */
    paint: (breathe: () => Promise<void>) => paintSheet(sheet, breathe),
    dispose() {
      sheet.dispose()
      material.dispose()
      depth.dispose()
    },
  }
}

/* -------------------------------------------------------------------------- */
/*  Grass                                                                      */
/* -------------------------------------------------------------------------- */

/** Side of the square of grass that travels with the camera, in metres. */
const PATCH = 110
const MAP = 320

/**
 * One instanced draw of tufts that wraps round the camera: every tuft belongs to a
 * repeating square and is moved, in the vertex shader, to the copy nearest the
 * viewer. A small map tells it where the ground is open and how high it lies.
 */
export async function buildGrass(
  sheet: DataTexture,
  smooth: boolean,
  rich: boolean,
  tufts: number,
  breathe: () => Promise<void>,
) {
  const map = new Uint8Array(MAP * MAP * 4)
  for (let j = 0; j < MAP; j++) {
    for (let i = 0; i < MAP; i++) {
      const x = ((i + 0.5) / MAP - 0.5) * ROLLING * 2
      const z = ((j + 0.5) / MAP - 0.5) * ROLLING * 2
      const k = (j * MAP + i) * 4
      map[k] = (landAt(x, z) / MAX_HEIGHT) * 255
      map[k + 1] = openness(x, z) > 1 ? 255 : 0
    }
    if (j % 20 === 19) await breathe()
  }
  const ground = new DataTexture(map, MAP, MAP)
  ground.magFilter = ground.minFilter = LinearFilter
  ground.needsUpdate = true

  const [u0, v0, u1, v1] = LEAF.grass
  const position: number[] = []
  const uv: number[] = []
  const index: number[] = []
  for (let c = 0; c < 2; c++) {
    const [x, z] = c ? [0, 1] : [1, 0]
    // Each card shows its own half of the strip.
    const mid = (u0 + u1) / 2
    const [a, b] = c ? [u0, mid] : [mid, u1]
    position.push(-x!, 0, -z!, x!, 0, z!, x!, 1, z!, -x!, 1, -z!)
    uv.push(a!, v1 - 0.01, b!, v1 - 0.01, b!, v0 + 0.01, a!, v0 + 0.01)
    index.push(...[0, 1, 2, 0, 2, 3].map((n) => n + c * 4))
  }
  const geo = new InstancedBufferGeometry()
  geo.setIndex(index)
  geo.setAttribute('position', new Float32BufferAttribute(position, 3))
  geo.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geo.setAttribute('normal', new Float32BufferAttribute(Array(8).fill([0, 1, 0]).flat(), 3))
  geo.setAttribute('color', new BufferAttribute(new Uint8Array(32).fill(255), 4, true))
  const r = rng(8080)
  const spots = new Float32Array(tufts * 4)
  for (let i = 0; i < tufts; i++)
    spots.set([r() * PATCH, r() * PATCH, r.range(0, Math.PI), r.range(0.55, 1.15)], i * 4)
  geo.setAttribute('aTuft', new InstancedBufferAttribute(spots, 4))
  geo.instanceCount = tufts

  const material = makeCardMaterial(sheet, smooth, rich, { map: new Uniform(ground), patch: PATCH, span: ROLLING * 2, rise: MAX_HEIGHT })
  const mesh = new Mesh(geo, material)
  mesh.frustumCulled = false
  mesh.receiveShadow = true
  return {
    mesh,
    dispose() {
      ground.dispose()
      geo.dispose()
      material.dispose()
    },
  }
}
