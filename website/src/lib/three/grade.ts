/**
 * The colour grade, shared by every device.
 *
 * Installed as three's custom tone-mapping curve, so tiers that draw straight to
 * the canvas get the same picture as the full post chain without an extra pass.
 * post.ts applies the same function in its final pass.
 *
 * In order: a filmic shoulder, so sunlit lime walls roll off instead of clipping;
 * cool shadows against warm highlights; greens held back so foliage stays natural;
 * a little contrast in the mids.
 */

import { ShaderChunk } from 'three'

export const GRADE = /* glsl */ `
  vec3 cityGrade(vec3 c) {
    // ACES (Stephen Hill's fit).
    c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * (c / 0.6);
    c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
    c = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c;

    // The rest is done in a perceptual space, where a mid-tone is a mid-tone.
    c = sqrt(clamp(c, 0.0, 1.0));
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float green = max(0.0, c.g - max(c.r, c.b));
    c = mix(vec3(l), c, 0.96 - 0.9 * green);
    c *= mix(vec3(0.94, 1.0, 1.07), vec3(1.035, 1.0, 0.955), smoothstep(0.12, 0.78, l));
    c = mix(c, c * c * (3.0 - 2.0 * c), 0.26);
    c = clamp(c, 0.0, 1.0);
    return c * c;
  }
`

/** Must run before the first material that uses CustomToneMapping compiles. */
export function installGrade(): void {
  const stock = 'vec3 CustomToneMapping( vec3 color ) { return color; }'
  ShaderChunk.tonemapping_pars_fragment = ShaderChunk.tonemapping_pars_fragment.replace(
    stock,
    GRADE + 'vec3 CustomToneMapping( vec3 color ) { return cityGrade( toneMappingExposure * color ); }',
  )
}
