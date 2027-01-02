/**
 * Ground mist for every device.
 *
 * Mist that thins with height has an exact answer for how much of it lies between
 * the eye and a point, so it costs a few instructions instead of a march. It
 * replaces three's fog chunks, so crowds and traffic sit in the same air as the
 * buildings. The full tier adds sunbeams and drifting banks on top (post.ts).
 */

import { ShaderChunk } from 'three'

export function installMist(): void {
  ShaderChunk.fog_pars_vertex = /* glsl */ `
    #ifdef USE_FOG
      varying vec3 vFogRay;
    #endif
  `
  ShaderChunk.fog_vertex = /* glsl */ `
    #ifdef USE_FOG
      // Eye to vertex, in world axes.
      vFogRay = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;
    #endif
  `
  ShaderChunk.fog_pars_fragment = /* glsl */ `
    #ifdef USE_FOG
      uniform vec3 fogColor;
      varying vec3 vFogRay;
      uniform float fogNear;
      uniform float fogFar;
      float mistAmount(vec3 ray, float density) {
        const float THIN = 0.075;
        float rise = ray.y * THIN;
        float column = abs(rise) < 0.001 ? 1.0 : (1.0 - exp(-rise)) / rise;
        // From the air the whole map is in view, and has to stay crisp.
        density *= mix(1.0, 0.4, smoothstep(40.0, 200.0, cameraPosition.y));
        return 1.0 - exp(-density * exp(-max(cameraPosition.y, 0.0) * THIN) * column * length(ray));
      }
    #endif
  `
  ShaderChunk.fog_fragment = /* glsl */ `
    #ifdef USE_FOG
      #ifndef MIST_DRIFT
        #define MIST_DRIFT 1.0
      #endif
      float fogFactor = smoothstep(fogNear, fogFar, length(vFogRay));
      fogFactor = max(fogFactor, min(0.72, mistAmount(vFogRay, 0.003 * MIST_DRIFT)));
      gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
    #endif
  `
}
