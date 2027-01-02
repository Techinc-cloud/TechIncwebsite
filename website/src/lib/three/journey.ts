/**
 * The journey engine.
 *
 * Owns the renderer, the scene, the camera flight, the post chain and the frame
 * loop. Everything else in lib/three is a generator this file assembles.
 *
 * Three properties matter more than anything visual:
 *
 *   · It is entirely optional. Every word on the page is static HTML; this module
 *     is dynamically imported after LCP and can fail, be refused, or be torn down
 *     at any point without the page losing meaning.
 *   · It never runs a second loop. The frame callback lives on GSAP's ticker —
 *     the same ticker driving Lenis — so scroll and render advance together.
 *   · It watches its own frame rate and steps itself down: reflections first, then
 *     volumetric light, resolution, foliage and movement, and finally it leaves
 *     the still picture rather than presenting a slideshow.
 *
 * Lighting is one warm tropical sun with baked-once soft shadows, plus image-based
 * light from the same sky the visitor sees, so glass, water and shade agree. The
 * light turns from day to dusk as the scroll connects the city.
 */

import {
  CustomToneMapping,
  Clock,
  Color,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  Material,
  Mesh,
  Object3D,
  PMREMGenerator,
  PCFSoftShadowMap,
  PerspectiveCamera,
  SphereGeometry,
  SRGBColorSpace,
  ShaderMaterial,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'

import { gsap } from '../scroll'
import { qualityTier, type QualityTier } from '../performance'
import { track } from '../analytics'
import { buildGlow } from './glow'
import { buildGrass, buildLeaves } from './foliage'
import { installGrade } from './grade'
import { installMist } from './mist'
import { buildMirror } from './mirror'
import { buildPost } from './post'
import { loadTextures, uTex } from './textures'
import { ScrollDriver } from './scrollDriver'
import { CORE_ANCHOR, buildCity } from './city'
import { ROUTES } from './ground'
import { buildCrowd, buildFlock, buildRotors, buildTraffic } from './animated'
import { buildAscentRamps, buildConduits } from './conduits'
import { DUSK_HAZE, PALETTE, SUN, makeSkyMaterial, setDusk, tickMaterials, uGlow } from './materials'
import { makeSurfaceMaterial } from './surfaces'
import {
  CORE,
  DISTRICTS,
  KEYFRAMES,
  OUTPOSTS,
  STAGE_COUNT,
  STAGE_KEYS,
  buildCameraCurves,
  drainAt,
  duskAt,
  fovAt,
  narrativeStage,
} from './layout'

export interface Journey {
  destroy(): void
  progress(): number
  /** The canvas this instance owns, so a stale instance can be detected. */
  canvas: HTMLCanvasElement
  /**
   * Hand the camera to something else — used by explore mode.
   *
   * Suspends the scroll-driven camera and returns the live camera plus a
   * release function. The engine keeps rendering, so there is still exactly one
   * renderer, one scene and one frame loop; only who decides where the camera
   * points changes.
   */
  takeControl(onFrame: (dt: number) => void): {
    camera: PerspectiveCamera
    canvas: HTMLCanvasElement
    release: () => void
  }
}

/**
 * Fog range for the scroll flight, which always looks down at the model from
 * well above it. Nothing the camera cares about is closer than the near plane.
 */
const FOG_NEAR = 620
const FOG_FAR = 2300

/**
 * Fog and framing for explore mode. See takeControl.
 *
 * Two sets, because explore mode has two very different vantage points. At eye
 * level the fog has to come in close: ground and sky are near-identical whites,
 * and without aerial perspective in the first few hundred units the world reads
 * as a void with objects floating in it. In flight that same fog would bury the
 * entire model in haze, so it opens out with altitude — by the ceiling the
 * atmosphere is close to the scroll camera's, which is the one tuned for looking
 * down at the whole model from above.
 */
const EXPLORE_FOG_NEAR = 90
const EXPLORE_FOG_FAR = 1250
const EXPLORE_HIGH_FOG_NEAR = 460
const EXPLORE_HIGH_FOG_FAR = 2600
/** Altitude at which the fog has fully opened out. */
const EXPLORE_HIGH_AT = 260
const EXPLORE_FOV = 62

let active: Journey | null = null

/* -------------------------------------------------------------------------- */
/*  Capability detection                                                       */
/* -------------------------------------------------------------------------- */

interface Capability {
  ok: boolean
  tier: QualityTier
  shadows: boolean
  shadowSize: number
  /** HDR post chain (bloom, volumetric light), or straight to the canvas. */
  post: boolean
  /** Volumetric light through the haze. */
  rays: boolean
  /** Planar reflections: a second, half-size render of the city. */
  mirror: boolean
  /** Pixels per scanned texture layer; 0 keeps the procedural surfaces. */
  scans: number
  dots: boolean
  /** Per-pixel bumps on tiles, sheet roofing, foliage and water. */
  relief: boolean
  /** Leaves cut out of a texture, rather than solid canopies. */
  leaves: boolean
  /** Tufts of grass round a walking visitor. */
  grass: number
  /** Parallax depth on the scans, and shadows that soften with distance. */
  rich: boolean
  /** Share of palms and trees drawn, 0-1. */
  flora: number
  scatter: boolean
  crowd: boolean
  traffic: boolean
  flock: boolean
  maxDpr: number
  /** Ceiling on pixels drawn, so a 4K monitor costs what a laptop does. */
  maxPixels: number
  /** Multiplier on the pixel ratio, so lite devices can render below 1:1. */
  renderScale: number
  msaa: number
  /** Native canvas antialiasing, for the paths that render without a composer. */
  antialias: boolean
  /** Minimum ms between rendered frames; 0 means every display frame. */
  frameInterval: number
}

/**
 * Per-tier scene and render budget.
 *
 * The scene is the same on every tier; what changes is what is switched on. The
 * lite tier keeps the six districts, the core, the roads and the lit conduits,
 * everything the story is told with, and drops the countryside around them.
 */
function detect(): Capability {
  const off: Capability = {
    ok: false,
    tier: 'static',
    shadows: false,
    shadowSize: 0,
    post: false,
    rays: false,
    mirror: false,
    scans: 0,
    dots: false,
    relief: false,
    leaves: false,
    grass: 0,
    rich: false,
    flora: 0.35,
    scatter: false,
    crowd: false,
    traffic: false,
    flock: false,
    maxDpr: 1,
    maxPixels: 1.6e6,
    renderScale: 1,
    msaa: 0,
    antialias: false,
    frameInterval: 0,
  }

  try {
    const tier = qualityTier()
    if (tier === 'static') return off

    if (tier === 'lite') {
      return {
        ...off,
        ok: true,
        tier,
        crowd: true,
        maxDpr: 1,
        renderScale: 0.75,
        frameInterval: 1000 / 30,
      }
    }

    if (tier === 'balanced') {
      const coarse = matchMedia('(pointer: coarse)').matches
      return {
        ...off,
        ok: true,
        tier,
        shadows: true,
        // Rendered once and then frozen (see the end of startJourney), so the
        // map costs one pass in total — a small one is plenty.
        shadowSize: 1024,
        // Instanced, so the wider landscape costs these devices little.
        scatter: true,
        relief: true,
        scans: 256,
        leaves: true,
        grass: 2500,
        flora: 0.55,
        crowd: true,
        maxDpr: coarse ? 1.5 : 1.25,
        antialias: true,
      }
    }

    return {
      ...off,
      ok: true,
      tier,
      shadows: true,
      shadowSize: matchMedia('(pointer: coarse)').matches ? 2048 : 4096,
      post: true,
      rays: true,
      mirror: true,
      scans: 512,
      maxPixels: 3.2e6,
      dots: true,
      relief: true,
      leaves: true,
      grass: 14000,
      rich: true,
      flora: 1,
      scatter: true,
      crowd: true,
      traffic: true,
      flock: true,
      maxDpr: 2,
      msaa: 4,
    }
  } catch {
    return off
  }
}

/**
 * A software rasteriser genuinely cannot hold a 3D scene at a usable frame rate
 * at any setting, so those keep the poster. Real low-end GPUs are a different
 * matter and get the lite tier.
 */
function isSoftware(gl: WebGL2RenderingContext): boolean {
  return /swiftshader|llvmpipe|software|basic render/i.test(gpuName(gl))
}

function gpuName(gl: WebGL2RenderingContext): string {
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  return info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL) ?? '') : ''
}

/**
 * Integrated and older graphics in an otherwise capable computer. The core count
 * says "full"; the GPU would spend its first seconds stuttering to prove it is not.
 */
function isModest(gl: WebGL2RenderingContext): boolean {
  return /intel(?!.*\barc\b)|radeon\(tm\) (graphics|vega)|geforce (gt|mx|9|8|7)|mali|adreno|powervr/i.test(gpuName(gl))
}

/* -------------------------------------------------------------------------- */
/*  Entry                                                                      */
/* -------------------------------------------------------------------------- */

export function startJourney(mount: HTMLElement): Journey | null {
  // A live instance whose canvas is still in the document is a genuine
  // double-start; return it. But after an Astro view transition the old canvas
  // has been discarded with the previous document while this module-level handle
  // survives — and returning that stale object means no new canvas is ever
  // built, so the scene is silently missing until a full reload.
  //
  // boot.ts calls stopJourney() on `astro:before-preparation`, which is the
  // primary fix; this is the backstop for any path that does not.
  if (active) {
    if (active.canvas.isConnected) return active
    active.destroy()
    active = null
  }

  const cap = detect()
  if (!cap.ok) {
    mount.setAttribute('data-journey-state', 'unsupported')
    return null
  }

  const canvas = document.createElement('canvas')
  canvas.className = 'journey__canvas'
  canvas.setAttribute('aria-hidden', 'true')
  mount.prepend(canvas)

  let renderer: WebGLRenderer
  try {
    // One context, both inspected and rendered with: creating one is slow enough
    // that a throwaway just for detection shows up in the load time.
    const context = canvas.getContext('webgl2', {
      // The full tier gets MSAA on the composer's render target; the lighter
      // tiers render straight to the canvas and use the native one.
      antialias: cap.antialias,
      alpha: false,
      powerPreference: cap.tier === 'full' ? 'high-performance' : 'default',
      stencil: false,
      // Deliberately off. With it on, any GPU the browser flags as a
      // "performance caveat" — which is most low-end Android hardware — refuses
      // to create a context at all and gets nothing. The frame-rate watchdog is
      // the right judge of whether a device copes, not a blocklist.
      failIfMajorPerformanceCaveat: false,
    })
    if (!context || isSoftware(context)) throw new Error('no usable WebGL2')
    if (cap.tier === 'full' && isModest(context)) {
      // Keeps the evening, the bloom, the scans and the grade; drops the two
      // effects that redraw the city or march through it.
      Object.assign(cap, { rays: false, mirror: false, scans: 256, maxPixels: 1.25e6, msaa: 2, shadowSize: 2048, flora: 0.5, rich: false, grass: 5000 })
    }
    renderer = new WebGLRenderer({ canvas, context })
  } catch {
    canvas.remove()
    mount.setAttribute('data-journey-state', 'unsupported')
    return null
  }

  const size = new Vector2()
  /**
   * The canvas is `position: fixed`, so its size is the *viewport* — not the
   * mount, which is eleven screens tall. Measuring the mount here gives an
   * aspect ratio near 0.09 and a vertically crushed frame that looks like the
   * camera is inside the geometry.
   */
  const measure = () => size.set(innerWidth, innerHeight)
  measure()

  let dpr = Math.min(devicePixelRatio || 1, cap.maxDpr) * cap.renderScale
  renderer.outputColorSpace = SRGBColorSpace
  // The colour grade; see grade.ts.
  renderer.toneMapping = CustomToneMapping
  renderer.toneMappingExposure = 1.0
  renderer.shadowMap.enabled = cap.shadows
  renderer.shadowMap.type = PCFSoftShadowMap
  renderer.setClearColor(PALETTE.sky, 1)

  /* ---- Scene ---- */

  const scene = new Scene()
  scene.background = new Color(PALETTE.sky)
  // Linear, starting past the districts, so haze softens the horizon and not the
  // subject.
  scene.fog = new Fog(PALETTE.skyFar, FOG_NEAR, FOG_FAR)

  const camera = new PerspectiveCamera(38, size.x / Math.max(1, size.y), 4, 2600)
  camera.position.set(...KEYFRAMES[0]!.pos)
  camera.lookAt(...KEYFRAMES[0]!.look)

  /* ---- Lighting ---- */

  // Sky above, sunlit grass below. Colours and strengths are set by `light()`.
  const ambient = new HemisphereLight(0xdcebfa, 0x8a8a5c, 0.55)
  scene.add(ambient)

  const key = new DirectionalLight(0xffeed2, 3.1)
  // A single fixed sun, high. At 42 degrees the shadows were longer than the
  // buildings and swept across neighbouring plots as dark smears; near 60 they
  // read as contact shadows and the massing stays legible.
  //
  // Fixed rather than moving because the whole inhabited world fits one shadow
  // frustum, and moving a shadow-casting light forces a full re-render of every
  // casting mesh into the map.
  key.position.copy(SUN)
  key.castShadow = cap.shadows
  if (cap.shadows) {
    key.shadow.mapSize.set(cap.shadowSize, cap.shadowSize)
    // One orthographic box covering everything: districts span ±200, the
    // derelict yard reaches -410, the ascent reaches +440. At 560 half-size on a
    // 4096 map that is 0.27 units per texel — sharp enough for a contact edge
    // under a 10-unit building.
    const s = 560
    key.shadow.camera.left = -s
    key.shadow.camera.right = s
    key.shadow.camera.top = s
    key.shadow.camera.bottom = -s
    key.shadow.camera.near = 4
    key.shadow.camera.far = 1600
    // Normal bias rather than constant bias: it scales with surface angle, which
    // removes peter-panning on the many near-vertical facades here.
    key.shadow.bias = -0.0002
    key.shadow.normalBias = 0.45
    key.shadow.radius = cap.maxDpr <= 1.25 ? 2 : 4
  }
  scene.add(key)
  scene.add(key.target)

  /* ---- Sky, and the reflections it casts ---- */

  const skyMat = makeSkyMaterial()
  const sky = new Mesh(new SphereGeometry(1000, 32, 16), skyMat)
  sky.frustumCulled = false
  sky.renderOrder = -100
  scene.add(sky)

  // The same sky, prefiltered once, lights every surface from all round.
  const pmrem = new PMREMGenerator(renderer)
  const envScene = new Scene()
  const envMat = makeSkyMaterial(false)
  envScene.add(new Mesh(sky.geometry, envMat))
  const env = pmrem.fromScene(envScene, 0, 1, 2000)
  envMat.dispose()
  pmrem.dispose()
  scene.environment = env.texture
  scene.environmentIntensity = 0.5

  /* ---- World ---- */

  const world = new Group()
  scene.add(world)

  // Both edit shader chunks, so they come before anything compiles.
  installGrade()
  installMist()

  const surface = makeSurfaceMaterial(cap.relief, cap.mirror, cap.rich)
  const smooth = cap.antialias || cap.msaa > 0
  const leaves = cap.leaves ? buildLeaves(smooth, cap.rich) : undefined
  const city = buildCity(surface, {
    hinterland: cap.scatter,
    flora: cap.flora,
    shadows: cap.shadows,
    leaves,
  })
  world.add(city.group)

  const conduits = buildConduits(
    CORE_ANCHOR,
    DISTRICTS.map((d) => ({
      key: d.key,
      anchor: d.at.clone().setY(d.anchorHeight),
      accent: d.accent,
    })),
    cap.dots,
    cap.dots ? 170 : 60,
  )
  world.add(conduits.group)

  const ramps = buildAscentRamps(city.ascent, cap.dots ? 70 : 30)
  world.add(ramps.group)

  const glow = city.lamps.length ? buildGlow(city.lamps) : null
  if (glow) world.add(glow.mesh)

  /* ---- Animated layers ---- */
  //
  // Movement is what makes it a working place. The motion is computed in vertex
  // shaders from one shared clock, so apart from the few rotors it costs the CPU
  // nothing per frame.
  const crowd = cap.crowd
    ? buildCrowd([
        ...DISTRICTS.map((d) => ({
          at: d.at,
          radius: d.radius,
          count: cap.dots ? d.crowd : Math.ceil(d.crowd * 0.5),
          seed: d.seed,
        })),
        // Outposts get their crowds only where the scatter budget allows, since
        // they are the part of the world the scroll never visits.
        ...(cap.scatter
          ? OUTPOSTS.map((o) => ({
              at: o.at,
              radius: o.radius,
              count: o.crowd,
              seed: o.seed,
            }))
          : []),
      ])
    : null
  if (crowd) world.add(crowd.group)

  const traffic = cap.traffic ? buildTraffic(ROUTES) : null
  if (traffic) world.add(traffic.group)

  const rotors = city.hubs.length ? buildRotors(city.hubs) : null
  if (rotors) world.add(rotors.group)

  // Birds. Almost invisible from the scroll camera's altitude and entirely for
  // the explorer, who flies through them.
  // Altitudes sit clear of the tallest structure (the core's mast, at about 63)
  // so the flock always reads as sky rather than as something tangled in the
  // rooftops — and so an explorer climbing has a band to pass through.
  const flock = cap.flock
    ? buildFlock([
        { at: CORE.at, radius: 165, count: 30, seed: 2213, altitude: 128 },
        ...DISTRICTS.filter((_, i) => i % 2 === 0).map((d, i) => ({
          at: d.at,
          radius: 120,
          count: 14,
          seed: d.seed ^ 0x77,
          altitude: 96 + i * 18,
        })),
        ...OUTPOSTS.slice(0, 3).map((o, i) => ({
          at: o.at,
          radius: 130,
          count: 12,
          seed: o.seed ^ 0x77,
          altitude: 92 + i * 22,
        })),
      ])
    : null
  if (flock) world.add(flock.group)

  /* ---- Light effects ---- */

  // Only the full tier pays for the post chain. The colour grade is not part of
  // it: that is the tone-mapping curve itself, so every tier gets the same one.
  const post = cap.post
    ? buildPost(renderer, scene, camera, key, { samples: cap.msaa, rays: cap.rays })
    : null
  /** Lies at or below the water, so never reflected. */
  const unreflected: Object3D[] = [city.ground, conduits.group, ...(glow ? [glow.mesh] : [])]
  const mirror = cap.mirror ? buildMirror(renderer, scene, camera, unreflected, cap.msaa) : null
  let grass: Awaited<ReturnType<typeof buildGrass>> | null = null
  /** Set when the watchdog takes the grass away. */
  let mown = false

  /** The pixels actually drawn, kept under the tier's budget on any screen. */
  const applySize = () => {
    const ratio = Math.min(dpr, Math.sqrt(cap.maxPixels / Math.max(1, size.x * size.y)))
    renderer.setPixelRatio(ratio)
    renderer.setSize(size.x, size.y, false)
    post?.setSize(canvas.width, canvas.height)
    mirror?.setSize(canvas.width, canvas.height)
  }
  applySize()

  const sunDay = new Color(0xffeed2)
  const sunDusk = new Color(0xffc49a)
  const skyDay = new Color(0xdcebfa)
  const skyDusk = new Color(0x86a0e6)
  const hazeDay = new Color(PALETTE.skyFar)
  const hazeDusk = new Color(DUSK_HAZE)
  let dusk = 0
  /** Move the whole scene's light between day and dusk. The sun's position stays
   *  put, because the shadows are baked. */
  const light = (to: number) => {
    dusk = to
    setDusk(dusk)
    key.color.lerpColors(sunDay, sunDusk, dusk)
    key.intensity = 3.1 - 2.25 * dusk
    ambient.color.lerpColors(skyDay, skyDusk, dusk)
    ambient.intensity = 0.55 + 0.05 * dusk
    scene.environmentIntensity = 0.5 - 0.22 * dusk
    ;(scene.fog as Fog).color.lerpColors(hazeDay, hazeDusk, dusk)
    if (glow) glow.mesh.visible = uGlow.value > 0.01
  }

  const render = (elapsed: number, drain: number): void => {
    // Blades are smaller than a pixel from the air.
    if (grass) grass.mesh.visible = !mown && camera.position.y < 45
    mirror?.render()
    if (post) post.render(elapsed, dusk, drain)
    else renderer.render(scene, camera)
  }

  /* ---- Camera flight ---- */

  const { path, lookAt } = buildCameraCurves()
  const driver = new ScrollDriver({ smoothTime: 0.4, maxSpeed: 1.5 })
  driver.attach(mount)

  /**
   * Camera filter state.
   *
   * `raw*` holds this frame's curve sample; `cam*` is the filtered value that is
   * actually applied. Seeded from the first keyframe so the opening frame is the
   * composed establishing shot rather than a drift into it.
   */
  const rawPos = new Vector3()
  const rawLook = new Vector3()
  const camPos = new Vector3(...KEYFRAMES[0]!.pos)
  const camLook = new Vector3(...KEYFRAMES[0]!.look)
  let fovCurrent = KEYFRAMES[0]!.fov ?? 38

  /** Filter cutoff. Higher follows the spline more tightly and wobbles more;
   *  lower is calmer but lags the scroll. 9 keeps the lag under ~110ms. */
  const CAMERA_DAMP = 9

  /** Fixed integration step for the camera chain. 120Hz so a 120Hz display still
   *  gets one sub-step per frame and a 60Hz display gets exactly two. */
  const FIXED_STEP = 1 / 120
  /** Precomputed because the step never varies — that is the whole point. */
  const FIXED_K = 1 - Math.exp(-CAMERA_DAMP * FIXED_STEP)
  /** Ceiling on catch-up work after a stall or a backgrounded tab, so a long
   *  gap never turns into hundreds of sub-steps in one frame. */
  const MAX_ACCUM = 0.25
  let accumulator = 0

  /**
   * Opt-in camera telemetry, enabled with `?journeydebug` in the URL.
   *
   * Publishes the camera's world position and orientation on the mount each
   * frame so smoothness can actually be measured rather than eyeballed — the
   * difference between "looks fine to me" and a number. Off by default and free
   * when off; this is the only per-frame DOM write in the loop.
   */
  const debugCamera =
    typeof location !== 'undefined' && location.search.includes('journeydebug')

  /* ---- Frame loop ---- */

  const clock = new Clock()
  let lastStage = -1
  let destroyed = false

  /**
   * When set, an external controller owns the camera and the scroll-driven
   * flight is suspended. Everything else in the frame — materials, conduits,
   * crowds, rotors, the post chain — keeps running exactly as before.
   */
  let externalCamera: ((dt: number) => void) | null = null

  const frameTimes: number[] = []
  let watchdog = false
  // Shader compilation and shadow-map warmup always spike the first second;
  // degrading on that would be wrong.
  let armTimer = 0

  /** Smallest render scale the ladder will go to before giving up. */
  const MIN_DPR = 0.5
  /** Minimum ms between rendered frames; raised to 30fps by the ladder. */
  let frameInterval = cap.frameInterval
  let lastRender = 0

  /**
   * Steps a struggling device down, cheapest-to-lose first, and finally hands it
   * to the static poster rather than leaving a slideshow.
   *
   * Each step returns false when it has nothing to do on this device (no shadows
   * to drop on a tier that never had them), so the ladder skips to the next one
   * instead of wasting a ~3 second measurement window on a no-op.
   */
  const ladder: (() => boolean)[] = [
    () => {
      if (!mirror?.enabled) return false
      mirror.enabled = false
      return true
    },
    () => {
      if (!post?.rays) return false
      post.rays = false
      return true
    },
    () => {
      const now = renderer.getPixelRatio()
      if (now <= 1) return false
      dpr = Math.max(1, now * 0.75)
      resize()
      return true
    },
    () => {
      if (!cap.scatter) return false
      // Foliage is most of the triangles; thinning it leaves the city intact.
      city.setFlora(cap.flora * 0.4)
      mown = true
      return true
    },
    () => {
      const layers = [crowd, traffic, flock, rotors].filter(Boolean)
      if (!layers.length) return false
      layers.forEach((l) => (l!.group.visible = false))
      return true
    },
    () => {
      if (frameInterval >= 1000 / 30) return false
      frameInterval = 1000 / 30
      return true
    },
    () => {
      if (!renderer.shadowMap.enabled) return false
      // Late in the order: the map is drawn once and frozen, so dropping it only
      // saves the lookups. Turning the light's shadow off recompiles everything.
      renderer.shadowMap.enabled = false
      key.castShadow = false
      return true
    },
    () => {
      if (dpr <= MIN_DPR) return false
      dpr = MIN_DPR
      resize()
      return true
    },
  ]

  let steps = 0
  function degrade(): void {
    while (ladder.length) {
      if (ladder.shift()!()) {
        mount.setAttribute('data-journey-degrade', String(++steps))
        return
      }
    }
    // Nothing left to give up. Show the poster rather than a slideshow.
    mount.setAttribute('data-journey-state', 'degraded')
    destroy()
  }

  function checkPerf(dt: number): void {
    // Browsers throttle windows in the background, which says nothing about the device.
    if (!watchdog || destroyed || !document.hasFocus()) return
    frameTimes.push(dt)
    if (frameTimes.length < 60) return
    // The median, not the mean: one long stall (a GC pause, another tab) says
    // nothing about whether this device can hold the scene.
    const typical = frameTimes.sort((a, b) => a - b)[30]!
    frameTimes.length = 0
    // Judged against what was asked for: a 30fps-capped device is on target at
    // 33ms a frame, and should only be stepped down if it misses that badly.
    // The luxuries are held to a higher standard than the scene itself: they only
    // stay while the picture is properly smooth.
    const luxuries = mirror?.enabled || post?.rays
    const budget = frameInterval ? (frameInterval / 1000) * 1.6 : luxuries ? 1 / 42 : 1 / 26
    if (typical > budget) degrade()
  }

  function frame(): void {
    if (destroyed) return

    // Frame cap for low-end tiers. Skipping before the clock is read means the
    // skipped time is simply added to the next frame's dt, so nothing slows down.
    if (frameInterval) {
      const now = performance.now()
      if (now - lastRender < frameInterval - 1) return
      lastRender = now
    }

    const dt = clock.getDelta()
    const elapsed = clock.getElapsedTime()

    // --- Camera on the spline, integrated on a fixed timestep ---
    //
    // This loop is the reason the flight is steady. Browser frame times jitter
    // by several milliseconds even at a locked refresh rate, and *any* filter
    // advanced by a variable dt turns that jitter into velocity ripple: the
    // camera's turn rate changes slightly every frame, which is precisely what
    // reads as wobble. Compensating the filter coefficient for dt (the usual
    // `1 - e^(-k·dt)` trick) makes the filter converge correctly but does not
    // remove the ripple, because the *scroll target* is also advancing in
    // uneven, input-driven bursts.
    //
    // Accumulating real time and stepping the whole chain — scroll spring, curve
    // sample, position/target/FOV filters — at a constant 1/120s removes the
    // variable from the system entirely. Frame time then affects only how many
    // identical sub-steps run, never how far each one moves.
    if (externalCamera) {
      // Explore mode drives the camera. Skip the spline entirely — but keep the
      // world's own animation and the post chain running below.
      externalCamera(dt)

      // Open the fog out as the explorer climbs.
      //
      // Read off the camera rather than passed in, so explore mode stays a pure
      // camera controller and does not need to know the engine has an
      // atmosphere. Eased so that most of the change happens in the first
      // hundred units, which is where the view actually opens up.
      if (scene.fog instanceof Fog) {
        const t = Math.min(1, Math.max(0, camera.position.y / EXPLORE_HIGH_AT))
        const ease = t * t * (3 - 2 * t)
        scene.fog.near = EXPLORE_FOG_NEAR + (EXPLORE_HIGH_FOG_NEAR - EXPLORE_FOG_NEAR) * ease
        scene.fog.far = EXPLORE_FOG_FAR + (EXPLORE_HIGH_FOG_FAR - EXPLORE_FOG_FAR) * ease
      }

      tickMaterials(elapsed, 0, driver.current)
      conduits.update(1, false) // everything lit while exploring: it is the finished city
      ramps.update(1)
      rotors?.update(elapsed)
      // Walking the city always happens in the evening, when it looks its best.
      light(dusk + (0.72 - dusk) * Math.min(1, dt * 0.9))
      render(elapsed, 0)
      checkPerf(dt)
      return
    }

    accumulator = Math.min(accumulator + dt, MAX_ACCUM)
    while (accumulator >= FIXED_STEP) {
      const p = driver.update(FIXED_STEP)

      // Sampled inside the loop so the filters see a correctly-advanced target
      // at every sub-step rather than one stale sample reused.
      path.getPoint(p, rawPos)
      lookAt.getPoint(p, rawLook)

      camPos.lerp(rawPos, FIXED_K)
      camLook.lerp(rawLook, FIXED_K)
      fovCurrent += (fovAt(p) - fovCurrent) * FIXED_K

      accumulator -= FIXED_STEP
    }

    const progress = driver.current
    const speed = driver.intensity

    camera.position.copy(camPos)
    camera.lookAt(camLook)

    // No roll. Reading and writing `camera.rotation.z` after `lookAt` decomposes
    // the freshly-built quaternion into Euler angles, and that decomposition is
    // degenerate when the camera looks steeply down — which is exactly what the
    // overhead stage does. The result was a visible wobble precisely where the
    // shot should be calmest. A banking camera is a flight-sim affectation
    // anyway; this is architectural-model photography.

    // FOV is filtered in the same loop, for the same reason: it is linear within
    // a segment, so its slope changes abruptly at every knot and would otherwise
    // produce a small zoom kick at each stage boundary.
    if (Math.abs(camera.fov - fovCurrent) > 0.01) {
      camera.fov = fovCurrent
      camera.updateProjectionMatrix()
    }

    // --- Stage bookkeeping ---
    const index = narrativeStage(progress)
    if (index !== lastStage) {
      lastStage = index
      const stageKey = STAGE_KEYS[index] ?? ''
      mount.setAttribute('data-stage', stageKey)
      mount.setAttribute('data-stage-index', String(index))
      track.stage(index, stageKey)
    }

    // --- Systems ---
    tickMaterials(elapsed, speed, progress)
    conduits.update(progress)
    // Crowd and traffic advance from the shared uTime in their vertex shaders;
    // only the rotors need a per-frame matrix.
    rotors?.update(elapsed)

    // The ascent no longer has its own stop; it is revealed in the final overhead,
    // so its ramps fill across the approach to that stage.
    const unifiedIndex = STAGE_KEYS.indexOf('unified')
    ramps.update(
      gsap.utils.clamp(0, 1, progress * (STAGE_COUNT - 1) - (unifiedIndex - 1.1)),
    )

    if (debugCamera) {
      mount.setAttribute(
        'data-cam',
        [
          camera.position.x, camera.position.y, camera.position.z,
          camera.quaternion.x, camera.quaternion.y, camera.quaternion.z, camera.quaternion.w,
        ]
          .map((n) => n.toFixed(8))
          .join(','),
      )
    }

    light(duskAt(progress))
    render(elapsed, drainAt(progress))
    checkPerf(dt)
  }

  /* ---- Resize ---- */

  function resize(): void {
    if (destroyed) return
    measure()
    camera.aspect = size.x / Math.max(1, size.y)
    camera.updateProjectionMatrix()
    applySize()
    driver.measure()
  }

  const onResize = () => resize()
  // ResizeObserver catches mobile browser chrome collapsing, which `resize` does
  // not reliably fire for.
  const ro = new ResizeObserver(onResize)
  ro.observe(mount)
  window.addEventListener('resize', onResize, { passive: true })
  window.addEventListener('orientationchange', onResize)

  let inViewport = true
  /** False until the shaders have compiled. */
  let started = false
  const onVisibility = () => {
    if (destroyed || !started) return
    if (document.hidden || (!inViewport && !externalCamera)) {
      gsap.ticker.remove(frame)
    } else {
      clock.getDelta()
      driver.snap()
      gsap.ticker.add(frame)
    }
  }
  document.addEventListener('visibilitychange', onVisibility)
  const viewportObserver = new IntersectionObserver(([entry]) => {
    inViewport = !!entry?.isIntersecting
    onVisibility()
  })
  viewportObserver.observe(mount)

  const onContextLost = (e: Event) => {
    e.preventDefault()
    mount.setAttribute('data-journey-state', 'lost')
    destroy()
  }
  canvas.addEventListener('webglcontextlost', onContextLost)

  /* ---- Go ---- */

  /**
   * Draw everything once, a piece at a time, while the still is showing.
   *
   * A compiled shader still costs the driver 10-100ms the first time it is drawn.
   * In one frame that freezes the page for most of a second; with a yield after
   * each, scrolling and clicks carry on.
   */
  /** Resolves once the GPU has caught up, without blocking the page for it. */
  const breathe = async (): Promise<void> => {
    const gl = renderer.getContext() as WebGL2RenderingContext
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    gl.flush()
    // Bounded: a lost context never signals.
    for (let i = 0; i < 200; i++) {
      await new Promise((done) => setTimeout(done))
      if (destroyed || !fence || gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.SIGNALED) break
    }
    gl.deleteSync(fence)
  }
  const warmUp = async (): Promise<void> => {
    // Everything drawn by the same program goes together; it only has to be met once.
    const sets = new Map<string, Mesh[]>()
    scene.traverse((o) => {
      if (!(o instanceof Mesh)) return
      const mat = o.material as Material
      const program = mat instanceof ShaderMaterial ? mat.fragmentShader : mat.uuid
      const id = `${o.constructor.name} ${o.castShadow} ${program}`
      sets.set(id, [...(sets.get(id) ?? []), o])
    })
    const meshes = [...sets.values()].flat()
    const before = meshes.map((m) => [m.visible, m.frustumCulled] as const)
    meshes.forEach((m) => {
      m.visible = false
      m.frustumCulled = false
    })

    for (const set of sets.values()) {
      set.forEach((m) => (m.visible = true))
      renderer.setRenderTarget(post?.target ?? null)
      renderer.render(scene, camera)
      renderer.setRenderTarget(null)
      set.forEach((m) => (m.visible = false))
      await breathe()
      if (destroyed) return
    }
    meshes.forEach((m, i) => ([m.visible, m.frustumCulled] = before[i]!))

    mirror?.render()
    await breathe()
    if (!destroyed) await post?.warm(breathe)
  }

  // Compile off the main thread where the driver allows it, and only then show the
  // canvas. The page stays responsive and the first frames do not stutter.
  let freeTextures: (() => void) | null = null
  /** Scans come last, once the city is moving, and fade in over the procedural
   *  surfaces. Skipped on slow connections, where they are not worth the data. */
  const addScans = async () => {
    const link = (navigator as { connection?: { effectiveType?: string } }).connection
    if (!cap.scans || link?.effectiveType === '3g') return
    const anisotropy = Math.min(cap.tier === 'full' ? 8 : 2, renderer.capabilities.getMaxAnisotropy())
    try {
      freeTextures = await loadTextures(renderer, cap.scans, cap.rich, anisotropy, breathe, () => destroyed)
      if (!destroyed) gsap.to(uTex, { value: 1, duration: 1.2, ease: 'power1.inOut' })
    } catch (err) {
      console.warn('[journey] textures unavailable, keeping procedural surfaces', err)
    }
  }

  /** Only ever seen on foot, so it is made last and never delays the page. */
  const addGrass = async () => {
    if (!cap.grass || !leaves || destroyed) return
    const made = await buildGrass(leaves.sheet, smooth, cap.rich, cap.grass, breathe)
    if (destroyed) return made.dispose()
    made.mesh.visible = false
    scene.add(made.mesh)
    unreflected.push(made.mesh)
    grass = made
  }

  const begin = () => {
    if (destroyed) return
    started = true
    armTimer = window.setTimeout(() => (watchdog = true), 1500)
    onVisibility()
    mount.setAttribute('data-journey-tier', cap.tier)
    mount.setAttribute('data-journey-state', 'running')
    void addScans().then(addGrass)

    // The world is static and the sun is fixed, so the shadow map only needs
    // rendering once. Freezing it removes a full scene traversal per frame.
    if (cap.shadows) {
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          renderer.shadowMap.autoUpdate = false
        }),
      )
    }
  }
  //
  // Shaders are specialised for the target they draw into, so compile against the
  // post chain's buffer. Left on the canvas, this builds a set nobody uses and the
  // real one compiles synchronously in the first frame, freezing the page.
  renderer.setRenderTarget(post?.target ?? null)
  const compiled = renderer.compileAsync(scene, camera)
  renderer.setRenderTarget(null)
  compiled.catch(() => {}).then(() => leaves?.paint(breathe)).then(warmUp).then(begin, begin)

  function destroy(): void {
    if (destroyed) return
    destroyed = true

    clearTimeout(armTimer)
    gsap.ticker.remove(frame)
    ro.disconnect()
    viewportObserver.disconnect()
    window.removeEventListener('resize', onResize)
    window.removeEventListener('orientationchange', onResize)
    document.removeEventListener('visibilitychange', onVisibility)
    canvas.removeEventListener('webglcontextlost', onContextLost)

    city.dispose()
    surface.dispose()
    grass?.dispose()
    leaves?.dispose()
    conduits.dispose()
    ramps.dispose()
    crowd?.dispose()
    traffic?.dispose()
    rotors?.dispose()
    flock?.dispose()
    sky.geometry.dispose()
    skyMat.dispose()
    env.dispose()

    glow?.dispose()
    mirror?.dispose()
    post?.dispose()
    freeTextures?.()
    renderer.dispose()
    renderer.forceContextLoss()
    canvas.remove()

    if (active === journey) active = null
    if (mount.getAttribute('data-journey-state') === 'running') {
      mount.setAttribute('data-journey-state', 'stopped')
    }
  }

  const journey: Journey = {
    destroy,
    progress: () => driver.current,
    canvas,
    takeControl(onFrame) {
      externalCamera = onFrame
      onVisibility()
      // Explore mode has its own near plane needs: the scroll camera never gets
      // within 100 units of anything, a walking one is constantly beside walls.
      camera.near = 0.5
      camera.fov = EXPLORE_FOV
      camera.updateProjectionMatrix()

      // Re-tune the atmosphere for eye level.
      //
      // The scroll camera looks *down* at the model from 80–390 units up, so the
      // ground always fills the frame and the fog only has to soften the far
      // edge — hence a near plane of 540. At eye height you are looking *across*
      // it instead, and ground and sky are near-identical whites: with no fog
      // between 0 and 540 units there is no aerial perspective, no horizon, and
      // the world reads as a blank void with a few objects floating in it.
      //
      // Pulling the fog in gives distance something to work against, so the
      // districts recede properly and the ground separates from the sky.
      if (scene.fog instanceof Fog) {
        scene.fog.near = EXPLORE_FOG_NEAR
        scene.fog.far = EXPLORE_FOG_FAR
      }

      return {
        camera,
        canvas,
        release() {
          externalCamera = null
          onVisibility()
          camera.near = 1
          camera.fov = fovCurrent
          camera.updateProjectionMatrix()
          if (scene.fog instanceof Fog) {
            scene.fog.near = FOG_NEAR
            scene.fog.far = FOG_FAR
          }
          // Re-seed the filters at the current scroll position so handing back
          // does not fly the camera across the map.
          driver.snap()
          path.getPoint(driver.current, rawPos)
          lookAt.getPoint(driver.current, rawLook)
          camPos.copy(rawPos)
          camLook.copy(rawLook)
        },
      }
    },
  }
  active = journey
  return journey
}

export function stopJourney(): void {
  active?.destroy()
  active = null
}

/**
 * The running instance, or null if the journey never started (no WebGL, reduced
 * motion, still idle-deferred). Explore mode needs this to borrow the camera; it
 * must handle null rather than assume the scene is up.
 */
export function currentJourney(): Journey | null {
  return active && active.canvas.isConnected ? active : null
}
