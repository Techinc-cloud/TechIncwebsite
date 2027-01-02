/**
 * The one material the whole static city is drawn with.
 *
 * Every surface (clay tile, plaster, windows, zinc, water, grass) is a branch in
 * a single shader, chosen per vertex: colour lives in `color.rgb` and the surface
 * id in `color.a`. One material is what lets a district of mixed buildings batch
 * into one draw call. Detail is procedural at first; scanned textures fade in over
 * it when they arrive (textures.ts).
 *
 * `uv` is in metres everywhere, so a roof tile is the same size on every roof.
 */

import { Color, DoubleSide, MeshStandardMaterial, ShaderChunk, type Texture, type Uniform } from 'three'

import { uGlow, uTime } from './materials'
import { uMirror, uMirrorMatrix, uMirrorOn } from './mirror'
import { uAlbedo, uDetail, uHeight, uTex } from './textures'

export const SURF = {
  solid: 0, plaster: 1, tile: 2, facade: 3, curtain: 4, zinc: 5, leaf: 6, road: 7,
  paving: 8, water: 9, grass: 10, brick: 11, metal: 12, sand: 13, rock: 14, paddy: 15,
  glow: 16, petal: 17, card: 18,
} as const

type Look = readonly [surface: keyof typeof SURF, color: number]

/** Every named finish a prop can use. */
export const LOOKS = {
  // Generic finishes, used by the industrial props.
  shell: ['plaster', 0xe4dccb],
  light: ['plaster', 0xf1ece0],
  mid: ['metal', 0x8b9196],
  dark: ['solid', 0x3b3f45],
  glass: ['curtain', 0x54707c],
  ink: ['solid', 0x2c3038],
  plate: ['paving', 0xb9b2a4],
  concrete: ['plaster', 0xb4b0a6],
  // Walls.
  lime: ['plaster', 0xf3efe4],
  ochre: ['plaster', 0xdcb56c],
  rose: ['plaster', 0xd49a84],
  mint: ['plaster', 0xa9c4ae],
  blueWash: ['plaster', 0x9fb9c9],
  brick: ['brick', 0xa4523c],
  facade: ['facade', 0xece5d6],
  facadeWarm: ['facade', 0xd9c19a],
  facadeCool: ['facade', 0xc6cfd1],
  curtainGreen: ['curtain', 0x4c7a72],
  curtainBlue: ['curtain', 0x4b6f8c],
  // Roofs.
  tile: ['tile', 0x9c5b42],
  tileOld: ['tile', 0x7c5142],
  zinc: ['zinc', 0xa7adae],
  zincGreen: ['zinc', 0x54745f],
  zincRust: ['zinc', 0x94634a],
  zincBlue: ['zinc', 0x4f7794],
  // Timber, plants, land.
  timber: ['solid', 0x5f4330],
  trunk: ['solid', 0x857560],
  leaf: ['leaf', 0x4f6839],
  leafDark: ['leaf', 0x3c5232],
  palm: ['leaf', 0x62783d],
  tea: ['leaf', 0x4c7a2e],
  // The same greens on cut-out leaves.
  cardLeaf: ['card', 0x5d7a40],
  cardLeafDark: ['card', 0x48633a],
  cardPalm: ['card', 0x6f8742],
  flower: ['leaf', 0xe7a9b6],
  grass: ['grass', 0x83885a],
  lawn: ['grass', 0x76864a],
  paddy: ['paddy', 0x86a04e],
  sand: ['sand', 0xe0cda4],
  rock: ['rock', 0xa08065],
  laterite: ['sand', 0xb9825a],
  water: ['water', 0x3a625e],
  sea: ['water', 0x2a6876],
  road: ['road', 0x54565a],
  // Accents and paint.
  red: ['solid', 0xa63a30],
  yellow: ['solid', 0xd0a13c],
  orange: ['solid', 0xc8763a],
  green: ['solid', 0x3c6e50],
  blue: ['solid', 0x3b6283],
  white: ['solid', 0xf6f4ee],
  lotus: ['petal', 0x8d4a74],
  lotusPale: ['petal', 0xc58fa9],
  // Lit after dusk.
  lamp: ['glow', 0xffc987],
  tail: ['glow', 0xe0281c],
  gold: ['metal', 0xd0a348],
  net: ['solid', 0x3f8a68],
  boxRed: ['zinc', 0x94453a],
  boxBlue: ['zinc', 0x41637f],
  boxGreen: ['zinc', 0x4d6f5d],
  boxOrange: ['zinc', 0xb47645],
  boxGrey: ['zinc', 0x8f979b],
} satisfies Record<string, Look>

export type MatKey = keyof typeof LOOKS

/** Where each plant sits on the leaf sheet foliage.ts draws: [u0, v0, u1, v1], v down. */
export const LEAF = {
  frond: [0, 0, 1, 0.25],
  spray: [0, 0.25, 0.5, 0.75],
  blossom: [0.5, 0.25, 1, 0.75],
  grass: [0, 0.75, 1, 1],
} as const

const channel = (v: number) => Math.round(Math.min(1, v) * 255)

/** RGBA bytes for a finish: linear colour plus the surface id. */
export function lookBytes(key: MatKey, tint?: number): [number, number, number, number] {
  const [surface, hex] = LOOKS[key]
  const c = new Color(tint ?? hex)
  return [channel(c.r), channel(c.g), channel(c.b), SURF[surface]]
}

/** Surfaces whose uv snaps to whole window bays, so no facade ends mid-window. */
export const isBayed = (key: MatKey): boolean => {
  const s = LOOKS[key][0]
  return s === 'facade' || s === 'curtain'
}

const VERTEX_PARS = /* glsl */ `
  uniform float uTime;
  varying vec2 vM;
  varying vec2 vOrigin;
  varying float vUp;
  varying vec3 vWorldP;
`

const VERTEX = /* glsl */ `
  #include <begin_vertex>
  vM = uv;
  vUp = abs(normal.y);
  mat4 placed = modelMatrix;
  #ifdef USE_BATCHING
    placed = placed * batchingMatrix;
  #endif
  #ifdef USE_INSTANCING
    placed = placed * instanceMatrix;
  #endif
  vOrigin = floor(placed[3].xz);
  // Fronds and canopies drift; anything below head height stays put.
  if (abs(color.a * 255.0 - 6.0) < 0.5 || color.a * 255.0 > 17.5) {
    float sway = max(0.0, position.y - 2.0) * 0.012;
    transformed.x += sin(uTime * 1.1 + placed[3].x + position.z * 0.6) * sway;
    transformed.z += cos(uTime * 0.9 + placed[3].z + position.x * 0.6) * sway;
  }
  vWorldP = (placed * vec4(transformed, 1.0)).xyz;
`

/** Percentage-closer soft shadows, and light passing through leaves. */
const LIGHT_PARS = /* glsl */ `
  // How much sun reached this pixel; read again for light through leaves.
  float sunSeen = 1.0;
  #ifdef USE_SHADOWMAP
    // The shadow camera's box, in metres: see journey.ts.
    const float BOX = 1120.0;
    const float DEEP = 1596.0;
    float softShadow(sampler2D map, vec2 mapSize, float intensity, float bias, float radius, vec4 coord) {
      vec3 s = coord.xyz / coord.w;
      // Slope of this surface in the light's view, so a wide blur on a tilted
      // surface does not shadow itself.
      vec3 dx = dFdx(s), dy = dFdy(s);
      float det = dx.x * dy.y - dx.y * dy.x;
      vec2 lean = abs(det) < 1e-14 ? vec2(0.0) : vec2(dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z) / det;
      lean = clamp(lean, -2.0, 2.0);
      s.z += bias;
      if (s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0 || s.z > 1.0) return 1.0;

      float turn = 6.2832 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      float texel = BOX / mapSize.x;
      float wide = max(0.9, 1.3 * texel);
      #ifdef SHADOW_SEARCH
        // Shadows are crisp where they touch and soften with the height of whatever
        // casts them, so first find how far up that is.
        float above = 0.0, hits = 0.0;
        for (int i = 0; i < 6; i++) {
          float a = float(i) * 2.39996 + turn;
          vec2 o = vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / 6.0) * 3.2 / BOX;
          float d = unpackRGBAToDepth(texture2D(map, s.xy + o));
          if (d < s.z + dot(o, lean)) { above += d; hits += 1.0; }
        }
        if (hits < 0.5) return 1.0;
        wide = clamp((s.z - above / hits) * DEEP * 0.075, 1.2 * texel, 3.2);
      #endif
      float lit = 0.0;
      for (int i = 0; i < SHADOW_TAPS; i++) {
        float a = float(i) * 2.39996 + turn;
        vec2 o = vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / float(SHADOW_TAPS)) * wide / BOX;
        lit += step(s.z + dot(o, lean), unpackRGBAToDepth(texture2D(map, s.xy + o)));
      }
      sunSeen = mix(1.0, lit / float(SHADOW_TAPS), intensity);
      return sunSeen;
    }
  #endif
`

const LIGHTS = ShaderChunk.lights_fragment_begin.replace(
  'getShadow( directionalShadowMap',
  'softShadow( directionalShadowMap',
)

/** Subsurface scattering, the cheap way: a leaf with the sun behind it lights up. */
const THROUGH = /* glsl */ `
  #include <lights_fragment_end>
  #if NUM_DIR_LIGHTS > 0
    if (thin > 0.0) {
      vec3 sun = directionalLights[0].direction;
      float toward = max(0.0, dot(normalize(vViewPosition), -normalize(sun + normal * 0.4)));
      float through = 1.5 * toward * toward * toward + 0.5 * clamp(0.45 - dot(normal, sun), 0.0, 1.0);
      reflectedLight.directDiffuse += directionalLights[0].color * diffuseColor.rgb * vec3(1.25, 1.15, 0.5)
        * through * thin * mix(0.35, 1.0, sunSeen) * RECIPROCAL_PI;
    }
  #endif
`

/** Slow banks in the mist, drifting on the wind. */
const MIST = /* glsl */ `
  #define MIST_DRIFT (0.45 + 1.1 * vnoise(vWorldP.xz * 0.013 + uTime * vec2(0.05, 0.03)))
  #include <fog_fragment>
`

const NOISE = /* glsl */ `
  float h21(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x),
               mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
  }
`

const FRAGMENT_PARS = /* glsl */ `
  uniform float uTime;
  uniform float uGlow;
  #ifdef SURFACE_RELIEF
    precision highp sampler2DArray;
    uniform sampler2DArray uAlbedo;
    uniform sampler2DArray uDetail;
    uniform float uTex;
    // Scan layer and its width in metres; order set by scripts/make-textures.mjs.
    vec2 layerOf(int s) {
      if (s == 1 || s == 3 || s == 17) return vec2(0.0, 3.0);
      if (s == 2) return vec2(1.0, 2.5);
      if (s == 11) return vec2(2.0, 1.3);
      if (s == 5) return vec2(3.0, 2.7);
      if (s == 7) return vec2(4.0, 4.0);
      if (s == 8) return vec2(5.0, 3.6);
      if (s == 10 || s == 15) return vec2(6.0, 3.4);
      if (s == 13) return vec2(7.0, 8.0);
      if (s == 14) return vec2(8.0, 13.0);
      return vec2(-1.0, 1.0);
    }
  #else
    const float uTex = 0.0;
  #endif
  #ifdef SURFACE_MIRROR
    uniform sampler2D uMirror;
    uniform mat4 uMirrorMatrix;
    uniform float uMirrorOn;
  #endif
  varying vec2 vM;
  varying vec2 vOrigin;
  varying float vUp;
  varying vec3 vWorldP;

  ${NOISE}
  #ifdef SURFACE_DEPTH
    uniform sampler2DArray uHeight;
    // How deep each scan goes, in metres.
    float depthOf(int s) {
      if (s == 2) return 0.07;
      if (s == 11) return 0.016;
      if (s == 8) return 0.03;
      if (s == 5) return 0.03;
      if (s == 10) return 0.07;
      if (s == 13) return 0.10;
      if (s == 14) return 0.45;
      return 0.0;
    }
  #endif
  // 1 inside [lo, hi], softened by the pixel footprint so it never shimmers.
  float span(float x, float lo, float hi, float aa) {
    return smoothstep(lo - aa, lo + aa, x) * (1.0 - smoothstep(hi - aa, hi + aa, x));
  }
`

const FRAGMENT_COLOR = /* glsl */ `
  #include <color_fragment>
  int surf = int(vColor.a * 255.0 + 0.5);
  // Ground is measured in the world; everything else along its own faces.
  bool land = surf == 8 || surf == 9 || surf == 10 || surf == 13 || surf == 15;
  vec2 m = land ? vec2(vWorldP.x, -vWorldP.z) : vM;
  if (surf == 14) m = vUp > 0.6 ? vWorldP.xz : vec2(vWorldP.x + vWorldP.z, vWorldP.y);
  float px = max(length(dFdx(m)), length(dFdy(m)));
  // What the scans replace, once they are in.
  float drawn = 1.0 - uTex;
  float wet = 0.0;
  float thin = 0.0;
  vec3 emit = vec3(0.0);
  float surfRough = 0.86;
  float surfMetal = 0.0;
  vec2 tilt = vec2(0.0);
  vec3 c = diffuseColor.rgb;
  float blot = vnoise(vM * 0.33 + vOrigin);
  #ifdef SURFACE_RELIEF
    vec2 scan = layerOf(surf);
    vec2 mx = dFdx(m), my = dFdy(m);
    #ifdef SURFACE_DEPTH
      // Parallax: follow the eye's ray down into the scan until it meets the surface,
      // so tiles and stones have real thickness. Only where that could be seen.
      float deep = depthOf(surf) * uTex * (1.0 - smoothstep(0.010, 0.030, px));
      if (deep > 0.001) {
        vec3 ex = dFdx(vWorldP), ey = dFdy(vWorldP);
        vec3 face = normalize(cross(ex, ey));
        vec3 r1 = cross(ey, face), r2 = cross(face, ex);
        float det = dot(ex, r1);
        vec3 eye = normalize(cameraPosition - vWorldP);
        vec2 slide = -vec2(dot(eye, r1 * mx.x + r2 * my.x), dot(eye, r1 * mx.y + r2 * my.y))
          / (abs(det) < 1e-12 ? 1e-12 : det) / max(dot(eye, face), 0.3) * deep;
        vec2 gx = vec2(mx.x, -mx.y) / scan.y, gy = vec2(my.x, -my.y) / scan.y;
        float was = 0.0, at = 0.0, before = 0.0, gap = 0.0;
        for (int i = 0; i <= 10; i++) {
          at = float(i) / 10.0;
          vec2 q = m + slide * at;
          gap = 1.0 - textureGrad(uHeight, vec3(vec2(q.x, -q.y) / scan.y, scan.x), gx, gy).r - at;
          if (gap <= 0.0) break;
          before = gap;
          was = at;
        }
        m += slide * mix(was, at, before / max(before - gap, 1e-4));
      }
    #endif
    vec3 scanAt = vec3(vec2(m.x, -m.y) / scan.y, max(scan.x, 0.0));
    // Gradients from before the shift, which would otherwise break up at edges.
    vec2 tx = vec2(mx.x, -mx.y) / scan.y, ty = vec2(my.x, -my.y) / scan.y;
    vec3 tone = textureGrad(uAlbedo, scanAt, tx, ty).rgb;
    vec3 bump = textureGrad(uDetail, scanAt, tx, ty).rgb;
    float scanned = scan.x < 0.0 ? 0.0 : uTex;
    c *= mix(vec3(1.0), tone * tone * 4.0, scanned);
  #endif

  if (surf == 1 || surf == 3) {
    // Lime plaster in a wet climate: blotchy, streaked below ledges, damp at the base.
    float streak = vnoise(vec2(vM.x * 1.9, vM.y * 0.16) + vOrigin);
    c *= 0.90 + 0.14 * blot;
    c = mix(c, c * vec3(0.72, 0.71, 0.64), smoothstep(0.58, 0.95, streak) * 0.45 * (1.0 - vUp));
  }
  if (surf == 2) {
    // Half-round clay tiles in courses.
    vec2 t = vM / vec2(0.42, 0.58);
    float fade = (1.0 - smoothstep(0.16, 0.5, px)) * drawn;
    vec2 id = floor(t);
    float ridge = cos(fract(t.x) * 6.2832);
    c *= mix(1.0, 0.80 + 0.36 * h21(id + vOrigin), 0.25 + 0.75 * fade);
    c *= 1.0 - fade * (0.30 * smoothstep(0.35, -0.9, ridge) + 0.30 * smoothstep(0.84, 1.0, fract(t.y)));
    c = mix(c, vec3(0.055, 0.06, 0.04), 0.34 * smoothstep(0.52, 0.9, vnoise(vM * 0.5 + vOrigin + 9.0)));
    tilt.x = sin(fract(t.x) * 6.2832) * 0.55 * fade;
  } else if (surf == 3 && vUp < 0.5) {
    // Punched windows: frame, sill, sun shade and a little life behind the glass.
    vec2 cell = vM / vec2(3.0, 3.4);
    vec2 id = floor(cell), f = fract(cell);
    float aa = px / 3.0 + 0.004;
    float frame = span(f.x, 0.20, 0.80, aa) * span(f.y, 0.26, 0.78, aa);
    float pane = span(f.x, 0.235, 0.765, aa) * span(f.y, 0.295, 0.745, aa)
               * (1.0 - 0.85 * span(f.x, 0.485, 0.515, aa));
    float shade = span(f.y, 0.80, 0.86, aa) * span(f.x, 0.14, 0.86, aa);
    float life = h21(id + vOrigin);
    vec3 glassC = mix(vec3(0.018, 0.03, 0.036), vec3(0.20, 0.19, 0.15), step(0.72, life) * 0.7);
    glassC *= mix(0.45, 1.0, smoothstep(0.76, 0.56, f.y));
    c *= 1.0 - 0.28 * span(f.y, 0.74, 0.80, aa) * span(f.x, 0.14, 0.86, aa);
    c = mix(c, vec3(0.80, 0.78, 0.72), max(frame * 0.8, shade * 0.6));
    c = mix(c, glassC, pane);
    surfRough = mix(0.88, 0.12, pane);
    // Two rooms in five have a light on, warm or daylight tube.
    float lit = mix(step(0.6, h21(id + vOrigin + 5.0)), 0.4, smoothstep(0.7, 2.2, px));
    emit = mix(vec3(1.0, 0.58, 0.24), vec3(0.85, 0.92, 1.0), step(0.8, life) * 0.8) * pane * lit * (0.7 + 1.3 * life) * uGlow;
  } else if (surf == 4 && vUp < 0.5) {
    // Curtain wall: mullion grid over panes that each lean by a hair.
    vec2 cell = vM / vec2(1.5, 3.4);
    vec2 id = floor(cell), f = fract(cell);
    float aa = px / 1.5 + 0.004;
    float pane = span(f.x, 0.05, 0.95, aa) * span(f.y, 0.03, 0.80, aa / 2.0);
    float life = h21(id + vOrigin);
    vec3 glassC = c * (0.42 + 0.35 * life);
    c = mix(c * 0.55 + 0.16, glassC, pane);
    tilt = (vec2(life, h21(id + 7.0)) - 0.5) * 0.05 * pane;
    surfRough = mix(0.5, 0.07, pane);
    surfMetal = 0.35 * pane;
    // Offices go dark by the floor, more or less.
    float lit = mix(step(0.55, 0.6 * h21(vec2(id.y, 3.0) + vOrigin) + 0.4 * life), 0.45, smoothstep(0.5, 1.8, px));
    emit = vec3(1.0, 0.72, 0.42) * pane * lit * (0.35 + 0.8 * life) * uGlow;
  } else if (surf == 5) {
    // Corrugated sheet: ribs, sheet joints, rust.
    float fade = (1.0 - smoothstep(0.10, 0.34, px)) * drawn;
    float rib = vM.x * 6.2832 / 0.36;
    tilt.x = sin(rib) * 0.5 * fade;
    c *= 1.0 - 0.16 * fade * (0.5 - 0.5 * cos(rib));
    c *= 0.92 + 0.13 * h21(floor(vM / vec2(2.4, 6.0)) + vOrigin);
    c = mix(c, vec3(0.20, 0.075, 0.03), 0.5 * smoothstep(0.64, 0.94, vnoise(vM * vec2(0.9, 0.3) + vOrigin)));
    surfRough = 0.5;
    surfMetal = 0.3;
  } else if (surf == 6) {
    // Far canopies drop the fine octave, which would otherwise crawl.
    float fade = 1.0 - smoothstep(0.15, 0.9, px);
    float clump = mix(vnoise(vWorldP.xz * 0.045), vnoise(vWorldP.xz * 1.7 + vWorldP.y * 1.3), fade);
    float leafy = mix(0.5, vnoise(vWorldP.xz * 5.0 + vWorldP.y * 4.0), fade);
    c *= 0.55 + 0.55 * clump + 0.35 * leafy;
    c.r *= 0.9 + 0.35 * vnoise(vOrigin * 0.7);
    tilt = vec2(clump - 0.5, leafy - 0.5) * 1.3 * fade;
    surfRough = 0.72;
    thin = 0.5;
  } else if (surf == 7) {
    // Asphalt, with edge lines and a broken centre line. uv.x is metres from the
    // centreline, uv.y metres along.
    c *= 0.86 + 0.26 * vnoise(vM * 0.8);
    float aa = px + 0.01;
    float line = span(abs(vM.x), 3.0, 3.14, aa) + span(vM.x, -0.08, 0.08, aa) * step(fract(vM.y / 7.0), 0.45);
    c = mix(c, vec3(0.72, 0.70, 0.62), clamp(line, 0.0, 1.0) * 0.85);
    surfRough = 0.9;
    wet = 0.55;
  } else if (surf == 8) {
    vec2 f = fract(vWorldP.xz / 1.8);
    float aa = px / 1.8 + 0.01;
    float joint = 1.0 - span(f.x, 0.03, 0.97, aa) * span(f.y, 0.03, 0.97, aa);
    c *= 0.86 + 0.16 * h21(floor(vWorldP.xz / 1.8)) * (1.0 - smoothstep(0.3, 1.2, px));
    c *= 0.90 + 0.20 * vnoise(vWorldP.xz * 0.07);
    c *= 1.0 - 0.30 * joint * (1.0 - smoothstep(0.2, 0.9, px));
    wet = 0.4;
  } else if (surf == 9) {
    vec2 w = vWorldP.xz;
    float fade = 1.0 - smoothstep(0.4, 3.0, px);
    float a = vnoise(w * 0.22 + uTime * 0.25), b = vnoise(w.yx * 0.35 - uTime * 0.2);
    tilt = (vec2(a, b) - 0.5) * (0.05 + 0.16 * fade);
    c *= 0.82 + 0.34 * vnoise(w * 0.014);
    #ifdef SURFACE_RELIEF
      // Two sheets of waves sliding across each other; the eye never finds the loop.
      vec2 swell = texture(uDetail, vec3(w / 17.0 + uTime * vec2(0.016, 0.009), 9.0)).rg
                 + texture(uDetail, vec3(w.yx / 6.3 + uTime * vec2(-0.021, 0.027), 9.0)).rg - 1.0;
      tilt = mix(tilt, tilt * 0.4 + swell * (0.03 + 0.13 * fade), uTex);
    #endif
    surfRough = 0.16;
    wet = 1.0;
  } else if (surf == 10) {
    // Open country: grass, dry patches, bare laterite, scrub.
    vec2 w = vWorldP.xz;
    float wide = vnoise(w * 0.011), mid = vnoise(w * 0.047 + 11.0), fine = vnoise(w * 0.7);
    c = mix(c, vec3(0.088, 0.125, 0.045), smoothstep(0.35, 0.8, wide) * 0.8);
    c = mix(c, vec3(0.30, 0.155, 0.075), smoothstep(0.66, 0.92, mid) * 0.55);
    c *= 0.80 + 0.22 * mid + 0.18 * mix(0.5, fine, 1.0 - smoothstep(0.5, 2.0, px));
    // Tufts and bare soil, only where they can be resolved.
    float near = (1.0 - smoothstep(0.05, 0.35, px)) * drawn;
    float tuft = vnoise(w * 5.0) * 0.6 + vnoise(w * 13.0) * 0.4;
    c *= 1.0 + (tuft - 0.5) * 0.75 * near;
    tilt = vec2(tuft - 0.5, fine - 0.5) * 0.7 * near;
    surfRough = 0.96;
  } else if (surf == 11) {
    vec2 b = vM / vec2(0.5, 0.17);
    b.x += 0.5 * mod(floor(b.y), 2.0);
    float fade = (1.0 - smoothstep(0.05, 0.2, px)) * drawn;
    vec2 f = fract(b);
    float mortar = 1.0 - span(f.x, 0.04, 0.96, 0.03) * span(f.y, 0.10, 0.90, 0.06);
    c *= 0.82 + 0.3 * mix(0.5, h21(floor(b)), fade);
    c = mix(c, vec3(0.50, 0.44, 0.37), mortar * fade * 0.7);
  } else if (surf == 12) {
    surfRough = 0.42;
    surfMetal = 0.55;
  } else if (surf == 13) {
    c *= 0.84 + 0.2 * vnoise(vWorldP.xz * 0.12) + 0.10 * vnoise(vWorldP.xz * 1.9);
    surfRough = 0.97;
  } else if (surf == 14) {
    // Gneiss: vertical water stains over banded rock.
    float stain = vnoise(vec2((vWorldP.x + vWorldP.z) * 0.22, vWorldP.y * 0.03));
    c *= 0.5 + 0.45 * vnoise(vWorldP.xz * 0.17 + vWorldP.y * 0.24) + 0.35 * vnoise(vec2(vWorldP.x - vWorldP.z, vWorldP.y * 1.6) * 0.5);
    c = mix(c, vec3(0.055, 0.05, 0.045), smoothstep(0.5, 0.85, stain) * 0.6 * (1.0 - vUp));
    c = mix(c, vec3(0.09, 0.15, 0.045), smoothstep(0.80, 0.97, vUp) * 0.85);
    tilt = vec2(vnoise(vWorldP.xy * 0.6) - 0.5, vnoise(vWorldP.zy * 0.6) - 0.5) * 0.9;
  } else if (surf == 15) {
    // Planted rows, or a mown pitch.
    float row = 0.5 + 0.5 * cos(vWorldP.x * 6.2832 / 0.9);
    c *= 0.86 + 0.2 * blot - 0.22 * row * (1.0 - smoothstep(0.2, 0.6, px));
    surfRough = 0.9;
  } else if (surf == 16) {
    emit = c * 7.0 * uGlow;
  } else if (surf == 17) {
    // The tower's petals are floodlit at night.
    emit = c * (0.5 + 1.1 * smoothstep(60.0, 42.0, vWorldP.y)) * uGlow;
    thin = 0.45;
  }

  #ifdef SURFACE_RELIEF
    {
      // Glass keeps its own finish; the scan only belongs to what surrounds it.
      float solid = scanned * smoothstep(0.15, 0.4, surfRough);
      vec2 slope = (bump.rg * 2.0 - 1.0);
      tilt += slope * 1.1 * solid;
      surfRough = mix(surfRough, clamp(surfRough * (0.45 + 0.75 * bump.b), 0.2, 1.0), solid);
    }
  #endif
  #ifdef SURFACE_MIRROR
    if (wet > 0.0 && wet < 1.0) {
      // Yesterday's rain, left in the low spots.
      float low = vnoise(vWorldP.xz * 0.11) * 0.7 + vnoise(vWorldP.xz * 0.43 + 7.0) * 0.3;
      wet *= smoothstep(0.56, 0.70, low) * step(vWorldP.y, 1.2) * step(0.9, vUp) * uMirrorOn;
      c *= 1.0 - 0.5 * wet;
      tilt *= 1.0 - 1.6 * wet;
      surfRough = mix(surfRough, 0.22, wet);
    }
  #endif

  // Dirt and bounced darkness where walls meet the ground.
  c *= mix(0.62, 1.0, max(smoothstep(-0.2, 2.2, vWorldP.y), smoothstep(0.4, 0.8, vUp)));
  diffuseColor.rgb = c;
`

const FRAGMENT_NORMAL = /* glsl */ `
  #include <normal_fragment_maps>
  #ifdef SURFACE_RELIEF
  {
    vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
    vec2 dux = dFdx(vM), duy = dFdy(vM);
    vec3 a = cross(dpy, normal), b = cross(normal, dpx);
    vec3 T = a * dux.x + b * duy.x;
    vec3 B = a * dux.y + b * duy.y;
    float scale = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
    normal = normalize(normal + (T * tilt.x + B * tilt.y) * scale);
  }
  #endif
`

/** Swap in the planar reflection, before the fog goes over it. */
const FRAGMENT_MIRROR = /* glsl */ `
  #ifdef SURFACE_MIRROR
    if (wet > 0.01 && uMirrorOn > 0.0 && vWorldP.y < 3.0) {
      vec4 at = uMirrorMatrix * vec4(vWorldP, 1.0);
      // Still water is a mirror; a film of rain on asphalt only smears light.
      float blur = wet < 1.0 ? 1.0 + 2.0 * (1.0 - wet) : 0.6;
      vec3 seen = textureLod(uMirror, at.xy / at.w + tilt * vec2(0.05, 0.11), blur).rgb;
      float grazing = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0);
      outgoingLight = mix(outgoingLight, seen, wet * (0.16 + 0.76 * grazing));
    }
  #endif
  #include <opaque_fragment>
`

/** Shared hook, so every clone resolves to the same compiled program. */
function patch(shader: {
  uniforms: Record<string, unknown>
  vertexShader: string
  fragmentShader: string
}): void {
  Object.assign(shader.uniforms, {
    uTime, uGlow, uAlbedo, uDetail, uHeight, uTex, uMirror, uMirrorMatrix, uMirrorOn,
  })
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n' + VERTEX_PARS)
    .replace('#include <begin_vertex>', VERTEX)
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + FRAGMENT_PARS)
    .replace('#include <color_fragment>', FRAGMENT_COLOR)
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = surfRough;')
    .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = surfMetal;')
    .replace('#include <normal_fragment_maps>', FRAGMENT_NORMAL)
    .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += emit;')
    .replace('#include <opaque_fragment>', FRAGMENT_MIRROR)
    .replace('#include <shadowmap_pars_fragment>', '#include <shadowmap_pars_fragment>\n' + LIGHT_PARS)
    .replace('#include <lights_fragment_begin>', LIGHTS)
    .replace('#include <lights_fragment_end>', THROUGH)
    .replace('#include <fog_fragment>', MIST)
}

/** @param search Shadows that soften with distance; otherwise one fixed softness. */
const shadowDefines = (search: boolean): Record<string, unknown> =>
  search ? { SHADOW_SEARCH: '', SHADOW_TAPS: 14 } : { SHADOW_TAPS: 8 }

/**
 * @param relief Per-pixel bumps and scanned textures. Off on the lite tier.
 * @param mirror Planar reflections on water and wet ground.
 * @param rich Parallax depth, and shadows that soften with distance.
 */
export function makeSurfaceMaterial(relief: boolean, mirror: boolean, rich = false): MeshStandardMaterial {
  const mat = new MeshStandardMaterial({ vertexColors: true })
  mat.defines = { ...mat.defines, ...shadowDefines(rich) }
  if (relief) mat.defines = { ...mat.defines, SURFACE_RELIEF: '' }
  if (relief && rich) mat.defines = { ...mat.defines, SURFACE_DEPTH: '' }
  if (mirror) mat.defines = { ...mat.defines, SURFACE_MIRROR: '' }
  mat.onBeforeCompile = patch
  return mat
}

/* -------------------------------------------------------------------------- */
/*  Cut-out leaves and grass                                                   */
/* -------------------------------------------------------------------------- */

/** What places a tuft of grass; see buildGrass in foliage.ts. */
export interface Meadow {
  /** R height of the land, G 1 where grass may grow. */
  map: Uniform
  /** Side of the travelling square, and of the land the map covers, in metres. */
  patch: number
  span: number
  rise: number
}

const GRASS_VERTEX = /* glsl */ `
  #include <begin_vertex>
  vM = uv;
  vec2 away = mod(aTuft.xy - cameraPosition.xz, PATCH) - PATCH * 0.5;
  vec2 root = cameraPosition.xz + away;
  vec4 land = texture2D(uLand, root / SPAN + 0.5);
  // Sink into the ground at the rim of the patch, rather than popping.
  float size = aTuft.w * smoothstep(PATCH * 0.5, PATCH * 0.3, length(away)) * smoothstep(0.6, 0.95, land.g);
  float c = cos(aTuft.z), s = sin(aTuft.z);
  transformed.xz = mat2(c, s, -s, c) * transformed.xz * 0.9 * size;
  transformed.y *= size;
  float gust = sin(uTime * 1.6 + root.x * 0.16 + root.y * 0.11) + 0.5 * sin(uTime * 3.7 + root.x * 0.7);
  transformed.xz += gust * 0.09 * position.y * size;
  transformed += vec3(root.x, land.r * RISE - 0.4, root.y);
  vWorldP = transformed;
  vUp = position.y;
`

const CARD_FRAGMENT = /* glsl */ `
  #include <color_fragment>
  vec4 leaf = texture2D(uSheet, vM);
  // Averaging thins leaves out with distance; give the coverage back.
  vec2 cell = vM * 512.0;
  float away = max(0.0, 0.5 * log2(max(dot(dFdx(cell), dFdx(cell)), dot(dFdy(cell), dFdy(cell)))));
  diffuseColor.a = leaf.a * (1.0 + 0.28 * away);
  float patchy = vnoise(vWorldP.xz * 0.045);
  #ifdef GRASS
    diffuseColor.rgb = mix(vec3(0.10, 0.17, 0.045), vec3(0.25, 0.25, 0.08), smoothstep(0.35, 0.9, patchy));
    // Dark at the root, where blades shade each other.
    diffuseColor.rgb *= (0.45 + 0.75 * vUp) * (0.6 + 0.6 * leaf.r);
  #else
    diffuseColor.rgb *= (0.45 + 0.85 * leaf.r) * (0.72 + 0.5 * patchy);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.84, 0.70), leaf.b);
  #endif
  float thin = 1.0;
`

/**
 * Leaves and blades cut from a sheet by alpha. Lit by the rounded normals the
 * geometry carries, whichever way a card faces.
 *
 * @param smooth Let multisampling soften the cut edges, where there is any.
 */
export function makeCardMaterial(sheet: Texture, smooth: boolean, rich = false, meadow?: Meadow): MeshStandardMaterial {
  const mat = new MeshStandardMaterial({
    vertexColors: true,
    side: DoubleSide,
    roughness: 0.75,
    alphaTest: 0.4,
    alphaToCoverage: smooth,
  })
  mat.defines = { ...mat.defines, ...shadowDefines(rich) }
  if (meadow)
    Object.assign(mat.defines, {
      GRASS: '',
      PATCH: meadow.patch.toFixed(1),
      SPAN: meadow.span.toFixed(1),
      RISE: meadow.rise.toFixed(1),
    })
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uTime, uSheet: { value: sheet }, ...(meadow && { uLand: meadow.map }) })
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\n${VERTEX_PARS}${meadow ? 'attribute vec4 aTuft;\nuniform sampler2D uLand;' : ''}`,
      )
      .replace('#include <begin_vertex>', meadow ? GRASS_VERTEX : VERTEX)
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform sampler2D uSheet;
        varying vec2 vM;
        varying float vUp;
        varying vec3 vWorldP;
        ${NOISE}`,
      )
      .replace('#include <color_fragment>', CARD_FRAGMENT)
      .replace(
        '#include <normal_fragment_begin>',
        'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;',
      )
      .replace('#include <shadowmap_pars_fragment>', '#include <shadowmap_pars_fragment>\n' + LIGHT_PARS)
    .replace('#include <lights_fragment_begin>', LIGHTS)
      .replace('#include <lights_fragment_end>', THROUGH)
      .replace('#include <fog_fragment>', MIST)
  }
  return mat
}
