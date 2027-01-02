/**
 * The animated layer: people walking, vans driving, turbines turning.
 *
 * A still model reads as a diagram. Movement — even slow, even tiny — is what
 * makes it read as a working site, which is the whole claim the page is making.
 *
 * Everything here runs on the GPU. Each system is one InstancedMesh whose vertex
 * shader computes the instance's position from a shared clock plus per-instance
 * attributes, so a crowd of two hundred people costs one draw call and no
 * per-frame CPU work at all. The alternative — writing instance matrices from
 * JavaScript every frame — is a few hundred matrix composes and a full buffer
 * upload per frame, for identical output.
 *
 * The animation is injected into `MeshStandardMaterial` via `onBeforeCompile`
 * rather than written as a bespoke `ShaderMaterial`, so the moving objects are
 * lit and fogged exactly like the static city. A hand-written shader would have
 * to reimplement all of that and would still drift out of step with it.
 *
 * Shadows: the scene's shadow map is deliberately frozen after the first frames
 * (see journey.ts) because nothing static ever moves. Animated objects therefore
 * do not cast into it, and instead carry their own soft contact shadow — a flat
 * darkened disc that follows them. On a bright overhead scene that reads better
 * than a real shadow anyway, and costs one more instanced draw.
 */

import {
  CircleGeometry,
  Color,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  MultiplyBlending,
  ShaderMaterial,
  Uniform,
  Vector3,
} from 'three'

import { PALETTE, uGlow, uTime } from './materials'
import { SURF } from './surfaces'
import { bakePieces } from './instancing'
import {
  BIRD_SPAN,
  birdGeometry,
  bladeGeometry,
  figurePieces,
  lorry,
  publicBus,
  threeWheeler,
  TURBINE_HEIGHT,
  type Piece,
} from './props'
import { rng, type Rng } from './rng'

/** Office whites, school uniforms, sarongs and saris. */
const CLOTHES = [
  0xf4f1ea, 0xf4f1ea, 0xe8ecef, 0x2f4a73, 0x8c2f39, 0xc98a2b, 0x2e6b57, 0x6b3a6e, 0x3a3f46, 0xb7643c,
]

/** Shared walk cycle constants, so people and their shadows stay in step. */
const STRIDE = 5.2

export interface Animated {
  group: Group
  /** Called once per frame with elapsed seconds. */
  update(elapsed: number): void
  dispose(): void
}

/* -------------------------------------------------------------------------- */
/*  Crowds                                                                     */
/* -------------------------------------------------------------------------- */

export interface WalkerSite {
  at: Vector3
  radius: number
  count: number
  seed: number
}

/**
 * People walking looping routes inside each district.
 *
 * Each person gets an ellipse — centre, two radii, a rotation, a speed and a
 * phase. Ellipses rather than circles, and each one rotated, because a district
 * of concentric circles reads as a fairground; rotated ellipses at different
 * scales read as people going about unrelated errands.
 *
 * The shader derives facing from the path tangent, so everyone walks forwards.
 */
export function buildCrowd(sites: WalkerSite[]): Animated {
  const group = new Group()
  group.name = 'crowd'

  const total = sites.reduce((n, s) => n + s.count, 0)
  if (!total) {
    return { group, update: () => {}, dispose: () => {} }
  }

  // Per-instance path description.
  const centre = new Float32Array(total * 2)
  const ellipse = new Float32Array(total * 3) // radiusA, radiusB, rotation
  const motion = new Float32Array(total * 2) // speed, phase

  let i = 0
  for (const site of sites) {
    const r: Rng = rng(site.seed ^ 0x5eed)
    for (let n = 0; n < site.count; n++) {
      centre[i * 2] = site.at.x + r.range(-1, 1) * site.radius * 0.45
      centre[i * 2 + 1] = site.at.z + r.range(-1, 1) * site.radius * 0.45

      const a = r.range(4, site.radius * 0.42)
      ellipse[i * 3] = a
      ellipse[i * 3 + 1] = a * r.range(0.35, 1.0)
      ellipse[i * 3 + 2] = r.range(0, Math.PI)

      // Angular speed scaled so linear pace is roughly human regardless of loop
      // size — a person on a small loop should not sprint.
      motion[i * 2] = (r.range(1.1, 1.9) / Math.max(4, a)) * (r.chance(0.5) ? 1 : -1)
      motion[i * 2 + 1] = r.range(0, Math.PI * 2)
      i++
    }
  }

  const geo = bakePieces(figurePieces())
  geo.setAttribute('aCentre', new InstancedBufferAttribute(centre, 2))
  geo.setAttribute('aEllipse', new InstancedBufferAttribute(ellipse, 3))
  geo.setAttribute('aMotion', new InstancedBufferAttribute(motion, 2))

  const material = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
  })
  injectWalk(material)

  const mesh = new InstancedMesh(geo, material, total)
  // The shader positions every instance; the matrices stay identity.
  const identity = new Matrix4()
  const dress = rng(1948)
  for (let n = 0; n < total; n++) {
    mesh.setMatrixAt(n, identity)
    mesh.setColorAt(n, new Color(dress.pick(CLOTHES)))
  }
  mesh.frustumCulled = false
  group.add(mesh)

  // Contact shadows, following the identical path.
  const shadowGeo = new CircleGeometry(0.62, 10)
  shadowGeo.rotateX(-Math.PI / 2)
  shadowGeo.deleteAttribute('uv')
  shadowGeo.deleteAttribute('normal')
  shadowGeo.setAttribute('aCentre', new InstancedBufferAttribute(centre, 2))
  shadowGeo.setAttribute('aEllipse', new InstancedBufferAttribute(ellipse, 3))
  shadowGeo.setAttribute('aMotion', new InstancedBufferAttribute(motion, 2))

  const shadowMat = makeContactShadowMaterial()
  const shadows = new InstancedMesh(shadowGeo, shadowMat, total)
  for (let n = 0; n < total; n++) shadows.setMatrixAt(n, identity)
  shadows.instanceMatrix.needsUpdate = true
  shadows.frustumCulled = false
  shadows.renderOrder = 2
  group.add(shadows)

  return {
    group,
    update: () => {
      // Nothing: uTime is shared and already advanced by tickMaterials.
    },
    dispose: () => {
      geo.dispose()
      shadowGeo.dispose()
      material.dispose()
      shadowMat.dispose()
    },
  }
}

/** The path maths, shared by the figure material and its contact shadow. */
const WALK_PATH_GLSL = /* glsl */ `
  attribute vec2 aCentre;
  attribute vec3 aEllipse;   // radiusA, radiusB, rotation
  attribute vec2 aMotion;    // angular speed, phase
  uniform float uTime;

  // Returns world XZ, and writes the heading (radians) and the stride phase.
  vec2 walkPath(out float heading, out float stride) {
    float t = uTime * aMotion.x + aMotion.y;
    vec2 local = vec2(cos(t) * aEllipse.x, sin(t) * aEllipse.y);

    float c = cos(aEllipse.z), s = sin(aEllipse.z);
    mat2 spin = mat2(c, -s, s, c);
    vec2 world = aCentre + spin * local;

    // Tangent of the ellipse, rotated the same way, gives the facing.
    vec2 tangent = spin * vec2(-sin(t) * aEllipse.x, cos(t) * aEllipse.y) * sign(aMotion.x);
    heading = atan(tangent.x, tangent.y);

    // Stride frequency follows actual ground speed, so nobody moonwalks.
    stride = t * ${STRIDE.toFixed(1)};
    return world;
  }

  // Turns local +Z to face (sin a, cos a), matching atan(x, z) headings.
  mat2 rot2(float a) {
    float ca = cos(a), sa = sin(a);
    return mat2(ca, -sa, sa, ca);
  }
`

/**
 * Inject the walk into a standard material.
 *
 * Replacing `<begin_vertex>` puts our transform before three.js computes the
 * model-view position, so lighting, fog and depth all follow the animated
 * position for free.
 */
function injectWalk(material: MeshStandardMaterial): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + WALK_PATH_GLSL)
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        float heading, stride;
        vec2 groundXz = walkPath(heading, stride);

        vec3 transformed = position;

        // Swing the legs. Front and back leg are separated on local X, so the
        // sign of x selects which half of the cycle each is on.
        if (transformed.y < 0.62 && transformed.y > 0.02) {
          float side = sign(transformed.x);
          float swing = sin(stride + (side > 0.0 ? 0.0 : 3.14159));
          transformed.z += swing * 0.30 * (0.62 - transformed.y);
        }

        // Body bob, twice per stride.
        transformed.y += abs(sin(stride)) * 0.045;

        // Face along the path, then place in the world.
        transformed.xz = rot2(heading) * transformed.xz;
        transformed.x += groundXz.x;
        transformed.z += groundXz.y;
        `,
      )
    // Normals must be rotated with the body or the lighting swims as people turn.
    shader.vertexShader = shader.vertexShader.replace(
      '#include <beginnormal_vertex>',
      /* glsl */ `
      #include <beginnormal_vertex>
      {
        float h2, s2;
        walkPath(h2, s2);
        objectNormal.xz = rot2(h2) * objectNormal.xz;
      }
      `,
    )
  }
}

/**
 * Soft elliptical blob under a walker.
 *
 * Multiplicative rather than alpha-blended: a translucent black disc over a
 * near-white ground goes grey and muddy, whereas darkening the destination keeps
 * the ground's own tint and reads as a real shadow.
 */
function makeContactShadowMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: MultiplyBlending,
    side: DoubleSide,
    uniforms: { uTime, uStrength: new Uniform(0.3) },
    vertexShader: /* glsl */ `
      ${WALK_PATH_GLSL}
      varying vec2 vLocal;
      void main() {
        float heading, stride;
        vec2 groundXz = walkPath(heading, stride);

        vec3 p = position;
        vLocal = p.xz / 0.62;
        // Shadow tightens as the foot lands, which sells the contact.
        p.xz *= 0.75 + abs(sin(stride)) * 0.3;
        p.x += groundXz.x;
        p.z += groundXz.y;
        p.y = 0.06;

        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uStrength;
      varying vec2 vLocal;
      void main() {
        float d = length(vLocal);
        if (d > 1.0) discard;
        float a = (1.0 - smoothstep(0.15, 1.0, d)) * uStrength;
        gl_FragColor = vec4(vec3(1.0 - a), 1.0);
      }
    `,
  })
}

/* -------------------------------------------------------------------------- */
/*  Traffic                                                                    */
/* -------------------------------------------------------------------------- */

export interface Route {
  from: Vector3
  to: Vector3
}

/** What is on the road, and how many of each per route. Quick things outnumber
 *  big ones, as they do on the Galle Road. `pace` is metres per second. */
const FLEET: { pieces: () => Piece[]; perRoute: number; pace: [number, number] }[] = [
  { pieces: () => threeWheeler('red'), perRoute: 2, pace: [7, 10] },
  { pieces: () => threeWheeler('green'), perRoute: 1, pace: [7, 10] },
  { pieces: publicBus, perRoute: 1, pace: [8, 11] },
  { pieces: () => lorry('boxBlue'), perRoute: 1, pace: [5, 8] },
]

/** Metres left of the centreline: Sri Lanka drives on the left. */
const LANE = 1.65

/**
 * Three-wheelers, buses and lorries on the roads between the core, the districts
 * and the outposts.
 *
 * Each vehicle gets a route, a direction and a phase; the shader slides it along,
 * wraps it at the end, and faces it the way it is going.
 */
export function buildTraffic(routes: Route[]): Animated {
  const group = new Group()
  group.name = 'traffic'
  const r = rng(4711)
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.05 })
  material.onBeforeCompile = injectDrive
  const identity = new Matrix4()
  const geos: { dispose(): void }[] = []

  for (const kind of FLEET) {
    const total = routes.length * kind.perRoute
    const path = new Float32Array(total * 4) // from x, from z, to x, to z
    const motion = new Float32Array(total * 2) // trips per second, phase
    for (let i = 0; i < total; i++) {
      const route = routes[i % routes.length]!
      const [a, b] = r.chance(0.5) ? [route.from, route.to] : [route.to, route.from]
      path.set([a.x, a.z, b.x, b.z], i * 4)
      motion.set([r.range(...kind.pace) / a.distanceTo(b), r()], i * 2)
    }
    const geo = bakePieces(kind.pieces())
    geo.setAttribute('aPath', new InstancedBufferAttribute(path, 4))
    geo.setAttribute('aMotion', new InstancedBufferAttribute(motion, 2))
    const mesh = new InstancedMesh(geo, material, total)
    for (let n = 0; n < total; n++) mesh.setMatrixAt(n, identity)
    mesh.frustumCulled = false
    group.add(mesh)
    geos.push(geo)
  }

  return {
    group,
    update: () => {},
    dispose: () => {
      geos.forEach((g) => g.dispose())
      material.dispose()
    },
  }
}

function injectDrive(shader: {
  uniforms: Record<string, unknown>
  vertexShader: string
  fragmentShader: string
}): void {
  shader.uniforms.uTime = uTime
  shader.uniforms.uGlow = uGlow
  // Head and tail lamps carry the surface id of a light in their vertex alpha.
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform float uGlow;')
    .replace(
      '#include <emissivemap_fragment>',
      `if (abs(vColor.a * 255.0 - ${SURF.glow}.0) < 0.5) totalEmissiveRadiance += vColor.rgb * 7.0 * uGlow;`,
    )
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      /* glsl */ `
      #include <common>
      attribute vec4 aPath;
      attribute vec2 aMotion;
      uniform float uTime;

      // Ground position; writes the unit direction of travel.
      vec2 drive(out vec2 dir) {
        dir = normalize(aPath.zw - aPath.xy);
        // The road stops short of both aprons, so the traffic does too.
        vec2 a = aPath.xy + dir * 34.0;
        vec2 b = aPath.zw - dir * 34.0;
        vec2 left = vec2(dir.y, -dir.x);
        return mix(a, b, fract(uTime * aMotion.x + aMotion.y)) + left * ${LANE};
      }

      // Local +Z onto the direction of travel.
      vec2 face(vec2 p, vec2 dir) {
        return vec2(p.x * dir.y + p.y * dir.x, p.y * dir.y - p.x * dir.x);
      }
      `,
    )
    .replace(
      '#include <begin_vertex>',
      /* glsl */ `
      vec2 dir;
      vec2 spot = drive(dir);
      vec3 transformed = position;
      transformed.y += 0.3;
      transformed.xz = face(transformed.xz, dir) + spot;
      `,
    )
    .replace(
      '#include <beginnormal_vertex>',
      /* glsl */ `
      #include <beginnormal_vertex>
      { vec2 d2; drive(d2); objectNormal.xz = face(objectNormal.xz, d2); }
      `,
    )
}

/* -------------------------------------------------------------------------- */
/*  Flocks                                                                     */
/* -------------------------------------------------------------------------- */

export interface FlockSite {
  at: Vector3
  radius: number
  count: number
  seed: number
  /** Mid-point of the altitude band this flock circles in. */
  altitude: number
}

/**
 * Birds circling above the world.
 *
 * These exist for the explorer, not for the scroll. From the ground they are
 * specks that make the sky stop being an empty gradient; in flight you cross
 * their altitude band and pass through them, which is the single cheapest way to
 * give flying a sense of speed — the ground below moves slowly at altitude, and
 * without something at your own height the motion barely reads.
 *
 * Same pattern as the crowd: one InstancedMesh, all motion in the vertex shader
 * off the shared clock, no per-frame CPU work. Each bird gets a tilted orbit, so
 * the flock climbs and descends through its band rather than sitting on a
 * turntable, and banks into its turns.
 */
export function buildFlock(sites: FlockSite[]): Animated {
  const group = new Group()
  group.name = 'flock'

  const total = sites.reduce((n, s) => n + s.count, 0)
  if (!total) return { group, update: () => {}, dispose: () => {} }

  const centre = new Float32Array(total * 3) // x, altitude, z
  const orbit = new Float32Array(total * 3) // radiusA, radiusB, rotation
  const motion = new Float32Array(total * 4) // speed, phase, climb amplitude, flap rate

  let i = 0
  for (const site of sites) {
    const r: Rng = rng(site.seed ^ 0xb1d5)
    for (let n = 0; n < site.count; n++) {
      centre[i * 3] = site.at.x + r.range(-1, 1) * site.radius * 0.5
      centre[i * 3 + 1] = site.altitude + r.range(-14, 22)
      centre[i * 3 + 2] = site.at.z + r.range(-1, 1) * site.radius * 0.5

      const a = r.range(site.radius * 0.3, site.radius * 0.95)
      orbit[i * 3] = a
      orbit[i * 3 + 1] = a * r.range(0.4, 1)
      orbit[i * 3 + 2] = r.range(0, Math.PI)

      // Angular speed scaled by loop size so everything flies at a similar pace.
      motion[i * 4] = (r.range(7, 12) / Math.max(10, a)) * (r.chance(0.5) ? 1 : -1)
      motion[i * 4 + 1] = r.range(0, Math.PI * 2)
      motion[i * 4 + 2] = r.range(3, 11)
      motion[i * 4 + 3] = r.range(3.4, 5.6)
      i++
    }
  }

  const geo = birdGeometry()
  geo.setAttribute('aCentre', new InstancedBufferAttribute(centre, 3))
  geo.setAttribute('aOrbit', new InstancedBufferAttribute(orbit, 3))
  geo.setAttribute('aMotion', new InstancedBufferAttribute(motion, 4))

  const material = new MeshStandardMaterial({
    color: new Color(0x4a5768),
    roughness: 0.8,
    metalness: 0,
    // Wings are single-thickness panels seen from above and below in equal
    // measure, so backface culling would blink half the flock out on every turn.
    side: DoubleSide,
  })

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        attribute vec3 aCentre;   // x, altitude, z
        attribute vec3 aOrbit;    // radiusA, radiusB, rotation
        attribute vec4 aMotion;   // speed, phase, climb, flap
        uniform float uTime;

        // Turns local +Z to face (sin a, cos a), matching atan(x, z) headings.
        mat2 rot2(float a) {
          float ca = cos(a), sa = sin(a);
          return mat2(ca, -sa, sa, ca);
        }

        // Returns world position; writes heading, bank angle and flap phase.
        vec3 flyPath(out float heading, out float bank, out float flap) {
          float t = uTime * aMotion.x + aMotion.y;
          vec2 local = vec2(cos(t) * aOrbit.x, sin(t) * aOrbit.y);

          float c = cos(aOrbit.z), s = sin(aOrbit.z);
          mat2 spin = mat2(c, -s, s, c);
          vec2 world = aCentre.xz + spin * local;

          vec2 tangent = spin * vec2(-sin(t) * aOrbit.x, cos(t) * aOrbit.y) * sign(aMotion.x);
          heading = atan(tangent.x, tangent.y);

          // Bank into the turn. Sign follows the direction of travel, and the
          // slow oscillation keeps the whole flock from banking in lockstep.
          bank = sign(aMotion.x) * (0.34 + 0.12 * sin(t * 0.7));
          flap = uTime * aMotion.w + aMotion.y;

          float y = aCentre.y + sin(t * 1.3 + aMotion.y) * aMotion.z;
          return vec3(world.x, y, world.y);
        }
        `,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        float heading, bank, flap;
        vec3 airborne = flyPath(heading, bank, flap);

        vec3 transformed = position;

        // Flap: rotate each wing about the body axis, the outer panel harder
        // than the inner one so the wing bends rather than pivoting rigidly.
        float span = abs(transformed.x);
        if (span > ${(BIRD_SPAN * 0.1).toFixed(3)}) {
          float grip = smoothstep(${(BIRD_SPAN * 0.1).toFixed(3)}, ${BIRD_SPAN.toFixed(3)}, span);
          float beat = sin(flap) * 0.62 * grip;
          transformed.y += sin(beat) * span;
          transformed.x *= cos(beat);
        }

        // Bank, then face along the path, then place in the sky.
        transformed.xy = rot2(-bank) * transformed.xy;
        transformed.xz = rot2(heading) * transformed.xz;
        transformed += airborne;
        `,
      )
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `
        #include <beginnormal_vertex>
        {
          float h2, b2, f2;
          flyPath(h2, b2, f2);
          objectNormal.xy = rot2(-b2) * objectNormal.xy;
          objectNormal.xz = rot2(h2) * objectNormal.xz;
        }
        `,
      )
  }

  const mesh = new InstancedMesh(geo, material, total)
  const identity = new Matrix4()
  for (let n = 0; n < total; n++) mesh.setMatrixAt(n, identity)
  mesh.instanceMatrix.needsUpdate = true
  mesh.frustumCulled = false
  mesh.castShadow = false
  mesh.receiveShadow = false
  group.add(mesh)

  return {
    group,
    update: () => {},
    dispose: () => {
      geo.dispose()
      material.dispose()
    },
  }
}

/* -------------------------------------------------------------------------- */
/*  Turbines                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Rotor assemblies for the scattered wind turbines.
 *
 * Only a handful exist, so these are driven from the CPU: one matrix compose
 * each per frame is cheaper to read than another shader injection, and the
 * count never grows.
 */
export function buildRotors(hubs: { at: Vector3; yaw: number; scale: number }[]): Animated {
  const group = new Group()
  group.name = 'rotors'
  if (!hubs.length) return { group, update: () => {}, dispose: () => {} }

  const geo = bladeGeometry(TURBINE_HEIGHT * 0.38)
  const material = new MeshStandardMaterial({
    color: new Color(PALETTE.shellLight),
    roughness: 0.72,
    metalness: 0,
  })

  const mesh = new InstancedMesh(geo, material, hubs.length)
  mesh.frustumCulled = false
  mesh.castShadow = false
  group.add(mesh)

  const r = rng(8842)
  const speeds = hubs.map(() => r.range(0.35, 0.72) * (r.chance(0.5) ? 1 : -1))
  const matrix = new Matrix4()
  const spin = new Matrix4()
  const yaw = new Matrix4()
  const place = new Matrix4()
  const scale = new Matrix4()

  return {
    group,
    update(elapsed) {
      for (let i = 0; i < hubs.length; i++) {
        const hub = hubs[i]!
        // Spin in the rotor's own plane, then yaw the whole assembly to face the
        // way its nacelle points, then translate to the hub.
        spin.makeRotationZ(elapsed * speeds[i]!)
        scale.makeScale(hub.scale, hub.scale, hub.scale)
        yaw.makeRotationY(hub.yaw)
        place.makeTranslation(hub.at.x, hub.at.y, hub.at.z)
        matrix.multiplyMatrices(place, yaw).multiply(spin).multiply(scale)
        mesh.setMatrixAt(i, matrix)
      }
      mesh.instanceMatrix.needsUpdate = true
    },
    dispose: () => {
      geo.dispose()
      material.dispose()
    },
  }
}
