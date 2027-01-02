/**
 * Scanned PBR surfaces, loaded after the scene is already on screen.
 *
 * Strips of ten layers (see scripts/make-textures.mjs) become texture arrays. surfaces.ts starts on its own procedural detail and cross-fades to these
 * with `uTex`, so nothing waits for the download and a failed one costs nothing.
 */

import {
  DataArrayTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RedFormat,
  RepeatWrapping,
  Uniform,
  WebGLRenderer,
} from 'three'

const LAYERS = 10

const flat = () => {
  const t = new DataArrayTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, 1)
  t.needsUpdate = true
  return t
}
const placeholder = flat()

export const uAlbedo = new Uniform(placeholder)
export const uDetail = new Uniform(placeholder)
/** Height, for parallax. Strong devices only. */
export const uHeight = new Uniform(placeholder)
/** 0 procedural only, 1 scans fully in. */
export const uTex = new Uniform(0)

async function strip(url: string, size: number, grey: boolean): Promise<DataArrayTexture> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  // These are numbers, not pictures: no colour management.
  const bitmap = await createImageBitmap(await res.blob(), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  })
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size * LAYERS
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const bytes = grey ? new Uint8Array(data.length / 4).map((_, i) => data[i * 4]!) : new Uint8Array(data.buffer)
  const tex = new DataArrayTexture(bytes, size, size, LAYERS)
  if (grey) tex.format = RedFormat
  tex.wrapS = tex.wrapT = RepeatWrapping
  tex.magFilter = LinearFilter
  tex.minFilter = LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.needsUpdate = true
  return tex
}

/**
 * @param size Pixels per layer.
 * @param height Also fetch the height strip, for parallax.
 * @returns A function that frees the textures.
 */
export async function loadTextures(
  renderer: WebGLRenderer,
  size: number,
  height: boolean,
  anisotropy: number,
  breathe: () => Promise<void>,
  cancelled: () => boolean,
): Promise<() => void> {
  const loaded: DataArrayTexture[] = []
  const free = () => {
    uAlbedo.value = uDetail.value = uHeight.value = placeholder
    uTex.value = 0
    loaded.forEach((t) => t.dispose())
  }
  for (const key of height ? ['albedo', 'detail', 'height'] : ['albedo', 'detail']) {
    const tex = await strip(`/textures/${key}.avif`, size, key === 'height')
    if (cancelled()) return free
    tex.anisotropy = anisotropy
    loaded.push(tex)
    // Upload now, one per task, instead of both inside the next frame.
    renderer.initTexture(tex)
    await breathe()
    if (cancelled()) {
      free()
      return free
    }
  }
  uAlbedo.value = loaded[0]!
  uDetail.value = loaded[1]!
  if (height) uHeight.value = loaded[2]!
  return free
}
