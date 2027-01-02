/**
 * Palette, shared clocks, and the handful of bespoke shaders: conduits, their dot
 * trail, and the sky. The city itself is drawn by surfaces.ts.
 *
 * Every ShaderMaterial here ends with three's tone-mapping and colour-space
 * chunks. They are no-ops when rendering into the post chain and do the
 * conversion when rendering straight to the canvas, so all tiers match.
 */

import { BackSide, Color, DoubleSide, ShaderMaterial, Uniform, Vector3 } from 'three'

/* -------------------------------------------------------------------------- */
/*  Palette — mirrors the CSS custom properties in styles/global.css           */
/* -------------------------------------------------------------------------- */

/** `sky*` must track the CSS `--sky-*` field or the canvas edge shows where the
 *  two meet. The rest colours the assessment lattice and the turbine rotors. */
export const PALETTE = {
  /** Background / fog. Must track the CSS `--sky-*` field or the canvas edge
   *  becomes visible where the two meet. */
  sky: 0xdde8f3,
  skyFar: 0xd2e0ee,
  plate: 0xdae6f1,
  /** Model whites, lightest to darkest. */
  shellLight: 0xffffff,
  shell: 0xf0f4f9,
  shellMid: 0xd2dce8,
}

/* -------------------------------------------------------------------------- */
/*  Shared uniforms                                                            */
/* -------------------------------------------------------------------------- */

export const uTime = new Uniform(0)
export const uSpeed = new Uniform(0)
export const uProgress = new Uniform(0)
/** 0 day, 1 dusk. The evening comes on as the story connects the city. */
export const uDusk = new Uniform(0)
/** How far the lamps, windows and the tower are lit, 0-1. Follows dusk. */
export const uGlow = new Uniform(0)

export function setDusk(dusk: number): void {
  uDusk.value = dusk
  const t = Math.min(1, Math.max(0, (dusk - 0.2) / 0.6))
  uGlow.value = t * t * (3 - 2 * t)
}

export function tickMaterials(elapsed: number, speed: number, progress: number): void {
  uTime.value = elapsed
  uSpeed.value = speed
  uProgress.value = progress
}

/* -------------------------------------------------------------------------- */
/*  Conduit — the connective element, and the only emitter in the scene        */
/* -------------------------------------------------------------------------- */

/**
 * A tube that is invisible until its district is reached, then fills from the
 * core outward carrying travelling pulses.
 *
 * Blended normally, not additively: the ground is bright, and adding light to a
 * bright surface clips to white and disappears. A saturated core with a white
 * pulse reads on grass, asphalt and water alike.
 */
export function makeConduitMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    uniforms: {
      uTime,
      uSpeed,
      uGlow,
      /** 0 = dark, 1 = fully wired. */
      uFill: new Uniform(0),
      uPulses: new Uniform(2.5),
      uGain: new Uniform(1),
      /** District accent, pushed toward white. Set per route in conduits.ts. */
      uTint: new Uniform(new Color(0xdcf0ff)),
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying float vFresnel;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec3 n = normalize(normalMatrix * normal);
        vFresnel = 1.0 - abs(dot(normalize(-mv.xyz), n));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSpeed;
      uniform float uGlow;
      uniform float uFill;
      uniform float uPulses;
      uniform float uGain;
      uniform vec3 uTint;

      varying vec2 vUv;
      varying float vFresnel;

      void main() {
        // uv.x runs 0 at the core to 1 at the district.
        float along = vUv.x;

        // Fill sweeps outward with a soft leading edge, so it reads as energy
        // arriving rather than as a progress bar.
        float filled = 1.0 - smoothstep(uFill - 0.05, uFill + 0.03, along);

        // Travelling pulses, faster while the camera is moving.
        float rate = 0.30 + uSpeed * 0.5;
        float pulse = pow(1.0 - fract(along * uPulses - uTime * rate), 10.0);

        // Bright down the tube's spine, softer at the silhouette.
        float spine = 1.0 - smoothstep(0.0, 0.6, abs(vUv.y - 0.5) * 2.0);

        float body = filled * (0.55 * spine + 0.45 * vFresnel);
        float hot = filled * pulse * uGain;
        vec3 c = mix(uTint, vec3(1.0), clamp(hot * 0.9 + 0.25 * spine, 0.0, 1.0)) * (1.0 + hot) * (1.0 + 1.3 * uGlow);
        gl_FragColor = vec4(c, clamp(body * 0.9 + hot, 0.0, 1.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
}

/* -------------------------------------------------------------------------- */
/*  Dot trail — the halftone field that runs beneath each conduit              */
/* -------------------------------------------------------------------------- */

/**
 * A grid of small flat discs on the ground under the conduit route, which
 * brighten in a wave as the fill passes over them.
 *
 * Rendered as one InstancedMesh with the wave computed per-instance in the
 * shader, so a few thousand discs cost a single draw call. `aAlong` is each
 * disc's position along the route, precomputed on the CPU.
 */
export function makeDotMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime,
      uFill: new Uniform(0),
      uColor: new Uniform(new Color(0x6fbfe4)),
    },
    vertexShader: /* glsl */ `
      attribute float aAlong;
      attribute float aJitter;
      uniform float uFill;
      uniform float uTime;
      varying float vGlow;

      void main() {
        // Only dots the fill has passed light up, with a bright crest at the
        // leading edge so the wave has a visible front.
        float passed = 1.0 - smoothstep(uFill - 0.02, uFill + 0.06, aAlong);
        float crest = exp(-pow((aAlong - uFill) * 26.0, 2.0));
        float shimmer = 0.75 + 0.25 * sin(uTime * 2.0 + aJitter * 30.0);

        vGlow = passed * 0.4 * shimmer + crest * 0.9;

        vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vGlow;
      void main() {
        if (vGlow < 0.01) discard;
        gl_FragColor = vec4(uColor * (0.8 + vGlow), vGlow * 0.5);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
}

/* -------------------------------------------------------------------------- */
/*  Atmosphere                                                                 */
/* -------------------------------------------------------------------------- */

/** Horizon haze and fog at dusk. */
export const DUSK_HAZE = 0xb79aa6

/** Where the sun is. Shared by the key light and the disc in the sky. */
export const SUN = new Vector3(-300, 640, 250)

/**
 * Tropical sky: haze at the horizon matching the fog, blue overhead, drifting
 * cumulus and a soft glow round the sun. Drawn on a sphere centred on the camera.
 *
 * @param clouds Off when this is rendered once as the reflection environment.
 */
export function makeSkyMaterial(clouds = true): ShaderMaterial {
  return new ShaderMaterial({
    side: BackSide,
    depthTest: false,
    depthWrite: false,
    defines: clouds ? { CLOUDS: '' } : {},
    uniforms: {
      uTime,
      // The reflection environment is baked once, by day.
      uDusk: clouds ? uDusk : new Uniform(0),
      uHaze: new Uniform(new Color(PALETTE.skyFar)),
      uZenith: new Uniform(new Color(0x7fb0dc)),
      uHazeDusk: new Uniform(new Color(DUSK_HAZE)),
      uZenithDusk: new Uniform(new Color(0x3d5496)),
      uSun: new Uniform(SUN.clone().normalize()),
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        // Rotation only: the sky never gets closer.
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        // Mid-depth, so the mirror's tilted near plane cannot clip the horizon.
        gl_Position.z = 0.0;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uDusk;
      uniform vec3 uHaze;
      uniform vec3 uZenith;
      uniform vec3 uHazeDusk;
      uniform vec3 uZenithDusk;
      uniform vec3 uSun;
      varying vec3 vDir;

      float hash(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * 0.1031);
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
                   mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        vec3 c = mix(mix(uHaze, uHazeDusk, uDusk), mix(uZenith, uZenithDusk, uDusk), smoothstep(0.02, 0.55, h));
        // The western sky, where the sun has gone down.
        float west = max(0.0, dot(normalize(d.xz + 1e-5), normalize(uSun.xz)));
        c += vec3(1.0, 0.42, 0.14) * pow(west, 3.0) * exp(-h * 6.0) * uDusk * 0.7;
        #ifdef CLOUDS
          if (h > 0.015) {
            vec2 p = d.xz / (h + 0.12) * 1.5 + uTime * 0.004;
            float n = noise(p) * 0.5 + noise(p * 2.1) * 0.27 + noise(p * 4.3) * 0.15 + noise(p * 9.0) * 0.08;
            float cover = smoothstep(0.50, 0.74, n) * smoothstep(0.015, 0.16, h);
            c = mix(c, mix(vec3(0.72, 0.77, 0.83), vec3(1.0), smoothstep(0.56, 0.82, n)) * mix(vec3(1.0), vec3(0.95, 0.60, 0.50), uDusk), cover * 0.85);
          }
        #endif
        float s = max(dot(d, uSun), 0.0);
        c += vec3(1.0, 0.90, 0.72) * (pow(s, 12.0) * 0.16 + pow(s, 900.0) * 3.0) * (1.0 - uDusk);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
}
