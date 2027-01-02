/**
 * Planar reflection for the moat, the sea, the ponds and wet roads.
 *
 * All of them lie within a hand's breadth of the same plane, so one mirrored
 * render of the city serves every one. The maths follows three's Reflector; it is
 * separate because the surface that shows the reflection is part of the shared
 * city material rather than a mesh of its own.
 */

import {
  DataTexture,
  HalfFloatType,
  LinearMipmapLinearFilter,
  Matrix4,
  Object3D,
  PerspectiveCamera,
  Plane,
  Scene,
  Uniform,
  Vector3,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three'

const LEVEL = 0.1
const MAX_WIDTH = 960

const blank = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1)
blank.needsUpdate = true

/** Read by surfaces.ts. */
export const uMirror = new Uniform<unknown>(blank)
export const uMirrorMatrix = new Uniform(new Matrix4())
export const uMirrorOn = new Uniform(0)

export interface Mirror {
  enabled: boolean
  setSize(width: number, height: number): void
  render(): void
  dispose(): void
}

/**
 * @param hidden Things at or below the water, which must not reflect.
 * @param samples Same as the main target's: a different count would make the GPU
 *   build a second pipeline for every material.
 */
export function buildMirror(
  renderer: WebGLRenderer,
  scene: Scene,
  camera: PerspectiveCamera,
  hidden: Object3D[],
  samples: number,
): Mirror {
  const target = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType,
    samples,
    // Blurrier copies, for wet ground.
    generateMipmaps: true,
    minFilter: LinearMipmapLinearFilter,
  })
  const twin = new PerspectiveCamera()
  const look = new Vector3()
  const plane = new Plane()
  const clip = new Vector4()
  const q = new Vector4()
  const up = new Vector3(0, 1, 0)

  const mirror: Mirror = {
    enabled: true,

    setSize(width, height) {
      const k = Math.min(0.5, MAX_WIDTH / width)
      target.setSize(Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k)))
    },

    render() {
      if (!mirror.enabled) {
        uMirrorOn.value = 0
        return
      }
      camera.updateMatrixWorld()
      const flip = (v: Vector3) => v.setY(2 * LEVEL - v.y)
      twin.position.setFromMatrixPosition(camera.matrixWorld)
      camera.getWorldDirection(look).add(twin.position)
      flip(twin.position)
      flip(look)
      twin.up.set(0, 1, 0).transformDirection(camera.matrixWorld)
      twin.up.y *= -1
      twin.lookAt(look)
      twin.updateMatrixWorld()
      twin.projectionMatrix.copy(camera.projectionMatrix)

      uMirrorMatrix.value
        .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
        .multiply(twin.projectionMatrix)
        .multiply(twin.matrixWorldInverse)

      // Tilt the near plane onto the water, so nothing beneath it is drawn
      // (Lengyel, "Oblique View Frustum Depth Projection and Clipping").
      plane.setFromNormalAndCoplanarPoint(up, look.set(0, LEVEL, 0)).applyMatrix4(twin.matrixWorldInverse)
      clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant)
      const p = twin.projectionMatrix.elements
      q.x = (Math.sign(clip.x) + p[8]!) / p[0]!
      q.y = (Math.sign(clip.y) + p[9]!) / p[5]!
      q.z = -1
      q.w = (1 + p[10]!) / p[14]!
      clip.multiplyScalar(2 / clip.dot(q))
      p[2] = clip.x
      p[6] = clip.y
      p[10] = clip.z + 1
      p[14] = clip.w
      twin.projectionMatrixInverse.copy(twin.projectionMatrix).invert()

      const shown = hidden.map((o) => o.visible)
      hidden.forEach((o) => (o.visible = false))
      // A texture may not be bound for reading while it is being drawn into.
      uMirror.value = blank
      uMirrorOn.value = 0
      const shadows = renderer.shadowMap.autoUpdate
      renderer.shadowMap.autoUpdate = false
      renderer.setRenderTarget(target)
      renderer.render(scene, twin)
      renderer.setRenderTarget(null)
      renderer.shadowMap.autoUpdate = shadows
      hidden.forEach((o, i) => (o.visible = shown[i]!))
      uMirror.value = target.texture
      uMirrorOn.value = 1
    },

    dispose() {
      uMirror.value = blank
      uMirrorOn.value = 0
      target.dispose()
    },
  }
  return mirror
}
