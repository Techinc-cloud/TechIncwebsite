/**
 * Post chain for the full tier: one HDR render, then light effects, then one
 * final pass to the canvas.
 *
 *   scene (HDR, MSAA) ─┬─ volumetric light, quarter size ─┐
 *                      ├─ bloom pyramid, half size down ──┼─ final: grade + dither
 *                      └──────────────────────────────────┘
 *
 * The effects are skipped outright whenever they would contribute nothing, so the
 * daytime hero pays for neither the pyramid nor anything it cannot see.
 */

import {
  AdditiveBlending,
  BufferGeometry,
  Camera,
  Color,
  DepthTexture,
  DirectionalLight,
  Float32BufferAttribute,
  HalfFloatType,
  Mesh,
  PerspectiveCamera,
  Scene,
  ShaderMaterial,
  Uniform,
  UnsignedIntType,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three'

import { GRADE } from './grade'

const LEVELS = 5

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

const pass = (fragmentShader: string, uniforms: Record<string, Uniform>) =>
  new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    // The final pass grades explicitly; three must not add it again.
    toneMapped: false,
  })

export interface Post {
  target: WebGLRenderTarget
  /** Volumetric light. The watchdog turns it off on devices that struggle. */
  rays: boolean
  setSize(width: number, height: number): void
  /** @param dusk 0 day, 1 dusk  @param drain 0-1 colour taken out for the "before" stage */
  render(time: number, dusk: number, drain: number): void
  /** Compile and draw each pass once, yielding between them. */
  warm(breathe: () => Promise<void>): Promise<void>
  dispose(): void
}

export function buildPost(
  renderer: WebGLRenderer,
  scene: Scene,
  camera: PerspectiveCamera,
  sun: DirectionalLight,
  options: { samples: number; rays: boolean },
): Post {
  const half = { type: HalfFloatType, depthBuffer: false }
  const target = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType,
    samples: options.samples,
    depthTexture: options.rays ? new DepthTexture(1, 1, UnsignedIntType) : undefined,
  })
  const pyramid = Array.from({ length: LEVELS }, () => new WebGLRenderTarget(1, 1, half))
  const shafts = new WebGLRenderTarget(1, 1, half)

  const triangle = new BufferGeometry()
  triangle.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
  const quad = new Mesh(triangle)
  quad.frustumCulled = false
  const stage = new Scene()
  stage.add(quad)
  const lens = new Camera()

  const down = pass(
    /* glsl */ `
      uniform sampler2D tSrc;
      uniform vec2 uTexel;
      uniform float uFirst;
      varying vec2 vUv;
      vec3 tap(vec2 o) {
        vec3 c = min(texture2D(tSrc, vUv + o * uTexel).rgb, vec3(24.0));
        if (uFirst > 0.5) {
          // Only what is brighter than sunlit white glows. The second factor tames
          // single hot pixels, which would otherwise flicker as the camera moves.
          float peak = max(c.r, max(c.g, c.b));
          c *= smoothstep(1.05, 1.9, peak) / (1.0 + peak * 0.25);
        }
        return c;
      }
      void main() {
        vec3 c = tap(vec2(0.0)) * 4.0 + tap(vec2(-1.0)) + tap(vec2(1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0));
        gl_FragColor = vec4(c / 8.0, 1.0);
      }
    `,
    { tSrc: new Uniform(null), uTexel: new Uniform(new Vector2()), uFirst: new Uniform(0) },
  )
  const up = pass(
    /* glsl */ `
      uniform sampler2D tSrc;
      uniform vec2 uTexel;
      varying vec2 vUv;
      void main() {
        vec3 c = texture2D(tSrc, vUv + vec2(-2.0, 0.0) * uTexel).rgb + texture2D(tSrc, vUv + vec2(2.0, 0.0) * uTexel).rgb
               + texture2D(tSrc, vUv + vec2(0.0, -2.0) * uTexel).rgb + texture2D(tSrc, vUv + vec2(0.0, 2.0) * uTexel).rgb;
        c += 2.0 * (texture2D(tSrc, vUv - uTexel).rgb + texture2D(tSrc, vUv + uTexel).rgb
               + texture2D(tSrc, vUv + vec2(1.0, -1.0) * uTexel).rgb + texture2D(tSrc, vUv + vec2(-1.0, 1.0) * uTexel).rgb);
        gl_FragColor = vec4(c / 12.0, 1.0);
      }
    `,
    { tSrc: new Uniform(null), uTexel: new Uniform(new Vector2()) },
  )
  up.blending = AdditiveBlending
  up.transparent = true

  const march = pass(
    /* glsl */ `
      #include <packing>
      uniform sampler2D tDepth;
      uniform sampler2D tShadow;
      uniform mat4 uShadow;
      uniform mat4 uUnproject;
      uniform mat4 uCamera;
      uniform vec3 uEye;
      uniform vec3 uSun;
      uniform float uTime;
      varying vec2 vUv;

      float hash(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * 0.1031);
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      // Drifting banks of mist, thicker in some places than others.
      float bank(vec3 p) {
        vec2 q = p.xz * 0.021 + uTime * vec2(0.06, 0.035) + p.y * 0.03;
        vec2 i = floor(q), f = fract(q);
        f = f * f * (3.0 - 2.0 * f);
        float n = mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
        return 0.25 + 1.5 * n * n * 1.6;
      }

      // The haze lies in a layer over the ground, so only that part is marched.
      const float TOP = 85.0;
      const int STEPS = 16;

      void main() {
        vec4 v = uUnproject * vec4(vec3(vUv, texture2D(tDepth, vUv).r) * 2.0 - 1.0, 1.0);
        vec3 dir = (uCamera * vec4(v.xyz / v.w, 1.0)).xyz - uEye;
        float reach = length(dir);
        dir /= reach;

        float toTop = (TOP - uEye.y) / (abs(dir.y) < 1e-4 ? 1e-4 : dir.y);
        float from = uEye.y > TOP ? (dir.y < 0.0 ? toTop : 1e6) : 0.0;
        // At street level a long path averages every shadow into flat fog; the beams
        // one can see are the near ones.
        float to = min(reach, uEye.y > TOP ? 1100.0 : 240.0);
        if (uEye.y <= TOP && dir.y > 0.0) to = min(to, toTop);
        float stride = (to - from) / float(STEPS);

        float sum = 0.0;
        if (stride > 0.0) {
          float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          for (int i = 0; i < STEPS; i++) {
            vec3 p = uEye + dir * (from + stride * (float(i) + jitter));
            vec3 s = (uShadow * vec4(p, 1.0)).xyz;
            float lit = step(s.z - 0.0015, unpackRGBAToDepth(texture2D(tShadow, s.xy)));
            sum += lit * exp(-p.y * 0.03) * bank(p) * stride;
          }
        }
        // Haze scatters mostly forward, so shafts show best looking toward the sun.
        float ahead = max(dot(dir, uSun), 0.0);
        gl_FragColor = vec4((1.0 - exp(-sum * 0.007)) * (0.3 + 3.2 * ahead * ahead), 0.0, 0.0, 1.0);
      }
    `,
    {
      tDepth: new Uniform(target.depthTexture),
      tShadow: new Uniform(null),
      uShadow: new Uniform(sun.shadow.matrix),
      uUnproject: new Uniform(camera.projectionMatrixInverse),
      uCamera: new Uniform(camera.matrixWorld),
      uEye: new Uniform(new Vector3()),
      uSun: new Uniform(sun.position.clone().normalize()),
      uTime: new Uniform(0),
    },
  )

  const final = pass(
    /* glsl */ `
      uniform sampler2D tScene;
      uniform sampler2D tBloom;
      uniform sampler2D tShafts;
      uniform vec2 uShaftTexel;
      uniform vec3 uSunTint;
      uniform float uHaze;
      uniform float uBloom;
      uniform float uDrain;
      uniform float uExposure;
      uniform float uTime;
      varying vec2 vUv;
      ${GRADE}
      void main() {
        vec3 c = texture2D(tScene, vUv).rgb;

        if (uHaze > 0.0) {
          // Blurred just enough to hide the march's dither.
          float s = 0.0;
          for (int y = -1; y <= 1; y++)
            for (int x = -1; x <= 1; x++) s += texture2D(tShafts, vUv + vec2(x, y) * uShaftTexel).r;
          // Haze hides what is behind it as well as shining, which is what makes a
          // beam show against a bright sky.
          c = mix(c, uSunTint, clamp(s / 9.0 * uHaze, 0.0, 0.6));
        }
        if (uBloom > 0.0) c += texture2D(tBloom, vUv).rgb * uBloom;

        c = cityGrade(c * uExposure);

        // The story's "before": colour drains out of the disconnected yard.
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(c, l * vec3(0.93, 1.0, 1.08), uDrain);

        vec2 q = vUv - 0.5;
        c *= 1.0 - 0.22 * smoothstep(0.35, 0.85, length(q));
        c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));

        // Dither: pale gradients band badly on 8-bit displays.
        float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy + fract(uTime) * 61.0, vec2(0.06711056, 0.00583715))));
        gl_FragColor = vec4(c + (n - 0.5) * (2.0 / 255.0), 1.0);
      }
    `,
    {
      tScene: new Uniform(target.texture),
      tBloom: new Uniform(pyramid[0]!.texture),
      tShafts: new Uniform(shafts.texture),
      uShaftTexel: new Uniform(new Vector2()),
      uSunTint: new Uniform(new Color(1.0, 0.72, 0.5)),
      uHaze: new Uniform(0),
      uBloom: new Uniform(0),
      uDrain: new Uniform(0),
      uExposure: new Uniform(1),
      uTime: new Uniform(0),
    },
  )

  const draw = (material: ShaderMaterial, into: WebGLRenderTarget | null) => {
    quad.material = material
    renderer.setRenderTarget(into)
    renderer.render(stage, lens)
  }

  const bloom = () => {
    for (let i = 0; i < LEVELS; i++) {
      const src = i ? pyramid[i - 1]! : target
      down.uniforms.tSrc!.value = src.texture
      down.uniforms.uTexel!.value.set(1 / src.width, 1 / src.height)
      down.uniforms.uFirst!.value = i ? 0 : 1
      draw(down, pyramid[i]!)
    }
    for (let i = LEVELS - 1; i > 0; i--) {
      const src = pyramid[i]!
      up.uniforms.tSrc!.value = src.texture
      up.uniforms.uTexel!.value.set(0.5 / src.width, 0.5 / src.height)
      draw(up, pyramid[i - 1]!)
    }
  }

  const volumetric = () => {
    march.uniforms.tShadow!.value = sun.shadow.map!.texture
    march.uniforms.uEye!.value.setFromMatrixPosition(camera.matrixWorld)
    draw(march, shafts)
  }

  const finish = () => {
    final.uniforms.uExposure!.value = renderer.toneMappingExposure
    draw(final, null)
  }

  const post: Post = {
    target,
    rays: options.rays,

    setSize(width, height) {
      target.setSize(width, height)
      pyramid.forEach((t, i) => t.setSize(Math.max(1, width >> (i + 1)), Math.max(1, height >> (i + 1))))
      shafts.setSize(Math.max(1, width >> 2), Math.max(1, height >> 2))
      final.uniforms.uShaftTexel!.value.set(1 / shafts.width, 1 / shafts.height)
    },

    render(time, dusk, drain) {
      renderer.setRenderTarget(target)
      renderer.render(scene, camera)

      const clear = renderer.autoClear
      renderer.autoClear = false
      const glow = Math.max(0, dusk - 0.2) / 0.8
      const shining = post.rays && !!sun.shadow.map
      march.uniforms.uTime!.value = time
      if (shining) volumetric()
      if (glow > 0) bloom()
      final.uniforms.uBloom!.value = glow * 0.3
      final.uniforms.uDrain!.value = drain
      final.uniforms.uTime!.value = time
      final.uniforms.uHaze!.value = shining ? 0.12 + 0.3 * dusk : 0
      finish()
      renderer.autoClear = clear
    },

    async warm(breathe) {
      bloom()
      await breathe()
      if (post.rays && sun.shadow.map) volumetric()
      await breathe()
      finish()
      await breathe()
    },

    dispose() {
      target.depthTexture?.dispose()
      for (const t of [target, shafts, ...pyramid]) t.dispose()
      for (const m of [down, up, march, final]) m.dispose()
      triangle.dispose()
    },
  }
  return post
}
