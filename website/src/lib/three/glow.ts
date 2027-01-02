/**
 * Lamp light: a halo round each lamp head and a pool on the road beneath it.
 *
 * One additive instanced draw for every lamp in the city, so the evening works on
 * devices that never run the bloom pass.
 */

import {
  AdditiveBlending,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Vector3,
} from 'three'

import { uGlow } from './materials'

export function buildGlow(lamps: Vector3[]) {
  const quad = new PlaneGeometry(2, 2)
  const geo = new InstancedBufferGeometry()
  geo.index = quad.index
  geo.setAttribute('position', quad.attributes.position!)
  // xyz, and the radius: positive faces the camera, negative lies on the ground.
  const spots = new Float32Array(lamps.length * 8)
  lamps.forEach((p, i) => {
    spots.set([p.x, p.y, p.z, 2.6], i * 8)
    spots.set([p.x, 0.34, p.z, -9], i * 8 + 4)
  })
  geo.setAttribute('aSpot', new InstancedBufferAttribute(spots, 4))
  geo.instanceCount = lamps.length * 2

  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { uGlow },
    vertexShader: /* glsl */ `
      attribute vec4 aSpot;
      varying vec2 vAt;
      varying float vGain;
      void main() {
        vAt = position.xy;
        float r = abs(aSpot.w);
        vGain = aSpot.w > 0.0 ? 0.9 : 0.5;
        vec4 mv = aSpot.w > 0.0
          ? viewMatrix * vec4(aSpot.xyz, 1.0) + vec4(position.xy * r, 0.0, 0.0)
          : viewMatrix * vec4(aSpot.xyz + vec3(position.x, 0.0, -position.y) * r, 1.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uGlow;
      varying vec2 vAt;
      varying float vGain;
      void main() {
        float d = 1.0 - min(1.0, length(vAt));
        gl_FragColor = vec4(vec3(1.0, 0.62, 0.28) * d * d * vGain * uGlow, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
  const mesh = new Mesh(geo, material)
  mesh.frustumCulled = false
  mesh.renderOrder = 4
  return {
    mesh,
    dispose() {
      quad.dispose()
      geo.dispose()
      material.dispose()
    },
  }
}
