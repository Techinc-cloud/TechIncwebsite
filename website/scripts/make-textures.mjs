/**
 * Packs nine CC0 scans from Poly Haven, and one generated water surface, into the
 * strips surfaces.ts samples.
 *
 *   albedo.avif  colour relative to the scan's own average, so a wall keeps the
 *                palette colour it was painted and gains only the variation
 *   detail.avif  R,G = normal x,y   B = roughness
 *   height.avif  grey, 1 = highest. Only strong devices fetch it, for parallax
 *
 * Layers stack vertically in the order of LAYERS, which must match `layerOf` in
 * surfaces.ts. Run with `npm run textures`; sources are cached in the folder given
 * as the first argument.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

const SIZE = 512
/** Poly Haven slug, and how much large-scale blotching to remove so it tiles unseen. */
const LAYERS = [
  ['painted_plaster_wall', 0.8],
  ['clay_roof_tiles_02', 0.4],
  ['red_brick_03', 0.4],
  ['corrugated_iron_02', 0.5],
  ['clean_asphalt', 0.8],
  ['concrete_pavement_02', 0.5],
  ['sparse_grass', 0.8],
  ['coast_sand_01', 0.8],
  ['rock_face_03', 0.5],
]
const cache = process.argv[2]
if (!cache) throw new Error('usage: make-textures.mjs <cache folder>')
await fs.mkdir(cache, { recursive: true })

async function source(slug, map) {
  const file = path.join(cache, `${slug}_${map}.jpg`)
  const have = await fs.stat(file).catch(() => null)
  if (!have) {
    const res = await fetch(
      `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/${slug}/${slug}_${map}_1k.jpg`,
    )
    if (!res.ok) throw new Error(`${slug} ${map}: HTTP ${res.status}`)
    await fs.writeFile(file, Buffer.from(await res.arrayBuffer()))
  }
  return sharp(file).resize(SIZE, SIZE).toColourspace('srgb').removeAlpha()
}
const raw = (img) => img.raw().toBuffer()

/** Blur that wraps, so flattening never opens a seam at the tile edge. */
async function wrapBlur(buf) {
  const info = { raw: { width: SIZE, height: SIZE, channels: 3 } }
  const half = SIZE / 2
  const wide = await sharp(buf, info)
    .extend({ top: half, bottom: half, left: half, right: half, extendWith: 'repeat' })
    .raw().toBuffer()
  const blurred = await sharp(wide, { raw: { width: SIZE * 2, height: SIZE * 2, channels: 3 } })
    .blur(60).raw().toBuffer()
  return sharp(blurred, { raw: { width: SIZE * 2, height: SIZE * 2, channels: 3 } })
    .extract({ left: half, top: half, width: SIZE, height: SIZE }).raw().toBuffer()
}

const linear = (v) => (v / 255) ** 2.2
const layers = await Promise.all(
  LAYERS.map(async ([slug, flatten]) => {
    const [diff, nor, rough, disp] = await Promise.all(
      ['diff', 'nor_gl', 'rough', 'disp'].map(async (m) => raw(await source(slug, m))),
    )
    const low = await wrapBlur(diff)
    const mean = [0, 0, 0]
    for (let i = 0; i < diff.length; i++) mean[i % 3] += linear(diff[i])
    const n = diff.length / 3
    const albedo = Buffer.alloc(diff.length)
    const detail = Buffer.alloc(diff.length)
    for (let i = 0; i < diff.length; i++) {
      const m = mean[i % 3] / n
      const base = m * (1 - flatten) + linear(low[i]) * flatten
      // Ratio to the average, stored as sqrt(ratio / 4): surfaces.ts undoes it.
      albedo[i] = Math.min(255, Math.sqrt(linear(diff[i]) / base / 4) * 255)
      detail[i] = i % 3 === 2 ? rough[i - 2] : nor[i]
    }
    // Stretched to the full range: the scans use as little as a tenth of it.
    let lo = 255
    let hi = 0
    for (const v of disp) {
      lo = Math.min(lo, v)
      hi = Math.max(hi, v)
    }
    return { albedo, detail, height: disp.map((v) => ((v - lo) / Math.max(1, hi - lo)) * 255) }
  }),
)
layers.push(water())

/** Choppy water that tiles: waves with whole-number counts across the square. */
function water() {
  const waves = []
  let seed = 7
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < 46; i++) {
    const count = 2 + Math.floor(rand() ** 1.6 * 26)
    const turn = (rand() - 0.5) * 2.2
    waves.push([Math.round(Math.cos(turn) * count), Math.round(Math.sin(turn) * count), rand() * 6.28, 1 / (count + 3)])
  }
  const albedo = Buffer.alloc(SIZE * SIZE * 3, 128)
  const detail = Buffer.alloc(albedo.length)
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      let dx = 0
      let dy = 0
      for (const [kx, ky, phase, size] of waves) {
        // Sharpened crests: the slope of exp(sin), not of a plain sine.
        const a = ((x * kx + y * ky) / SIZE) * 2 * Math.PI + phase
        const slope = Math.cos(a) * Math.exp(Math.sin(a) - 1) * size
        dx += slope * kx
        dy += slope * ky
      }
      const at = (y * SIZE + x) * 3
      detail[at] = Math.max(0, Math.min(255, 128 + dx * 26))
      detail[at + 1] = Math.max(0, Math.min(255, 128 + dy * 26))
      detail[at + 2] = 40
    }
  }
  return { albedo, detail, height: Buffer.alloc(albedo.length, 128) }
}

const out = path.resolve('public/textures')
await fs.mkdir(out, { recursive: true })
for (const key of ['albedo', 'detail', 'height']) {
  const strip = Buffer.concat(layers.map((l) => l[key]))
  const image = sharp(strip, { raw: { width: SIZE, height: SIZE * layers.length, channels: 3 } })
  const info = await (key === 'height' ? image.greyscale() : image)
    .avif({ quality: key === 'detail' ? 48 : 42, chromaSubsampling: key === 'detail' ? '4:4:4' : '4:2:0', effort: 6 })
    .toFile(path.join(out, `${key}.avif`))
  console.log(key, info.width, info.height, `${Math.round(info.size / 1024)} KB`)
}
