import * as THREE from "three";
import type { GalaxyDoc } from "../../model";
import { type Planet, planetOf, type Rgb } from "../../planets";
import { hashString } from "../../rng";
import { generatedPlanet } from "../../territories";
import { SHADE_AMBIENT, TERRAIN_SUN } from "../terrain";

/**
 * The rest of a globe map's planet, past the map's edge, and the air at its
 * rim. Both are drawn in real space, not through the bend, and are for looks
 * only: no rule reads them.
 */

/** The atmosphere's thickness, as a share of the planet's radius. */
export const ATMOSPHERE_THICKNESS = 0.035;

/**
 * What the planet's surface is made from. A generated map's planet record and
 * a seed from the document's id, so one map keeps one planet. A map with no
 * planet, such as a hand-made one, is one flat colour.
 */
export type PlanetLook =
  | { kind: "planet"; planet: Planet; seed: number }
  | { kind: "flat" };

export function planetLook(doc: GalaxyDoc): PlanetLook {
  const id = generatedPlanet(doc);
  return id
    ? { kind: "planet", planet: planetOf(id), seed: hashString(doc.id) }
    : { kind: "flat" };
}

/** The planet's centre for a bend of `radius`. See `globe/bend.ts`. */
export function planetCentre(radius: number): THREE.Vector3 {
  return new THREE.Vector3(0, -radius, 0);
}

const MAX_BIOMES = 8;

const linear = (rgb: Rgb) =>
  new THREE.Color().setRGB(
    rgb[0] / 255,
    rgb[1] / 255,
    rgb[2] / 255,
    THREE.SRGBColorSpace,
  );

const VERTEX = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

// The map's own light at the middle of the map, where the ground faces up,
// and dark on the side facing away from the sun.
const LIGHT = /* glsl */ `
float planetLight(vec3 n) {
  float facing = dot(n, uSun);
  float day = uAmbient + (1.0 - uAmbient) * max(facing, 0.0) / uSun.y;
  return mix(0.06, day, smoothstep(-0.2, 0.25, facing));
}
`;

// The planet's two noise fields, drawn once into a cube texture by
// `bakeNoise` rather than for every pixel of every frame (issue #6019). Red is
// the height, whose 0.5 is the coast. Green is the field that picks the
// ground, already scaled to 0..1.
const NOISE_FRAGMENT = /* glsl */ `
uniform vec3 uSeed;
varying vec3 vWorld;
float hash3(vec3 p) {
  return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
}
float valueNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x),
        mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x),
        mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float fbm(vec3 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int k = 0; k < 6; k++) {
    sum += amp * valueNoise(p);
    p = p * 2.03 + 17.1;
    amp *= 0.5;
  }
  return sum;
}
void main() {
  vec3 n = normalize(vWorld);
  float h = fbm(n * 2.2 + uSeed);
  float ground = clamp((fbm(n * 1.6 + uSeed.zxy + 40.0) - 0.3) / 0.4, 0.0, 1.0);
  gl_FragColor = vec4(h, ground, 0.0, 1.0);
}
`;

const SURFACE_FRAGMENT = /* glsl */ `
uniform vec3 uCentre;
uniform vec3 uSun;
uniform float uAmbient;
uniform float uFlat;
uniform float uUnshaded;
uniform vec3 uFlatColour;
uniform samplerCube uNoise;
uniform vec3 uShallow;
uniform vec3 uDeep;
uniform vec3 uBiomes[${MAX_BIOMES}];
uniform float uBiomeCount;
varying vec3 vWorld;
${LIGHT}
void main() {
  vec3 n = normalize(vWorld - uCentre);
  vec3 albedo = uFlatColour;
  if (uFlat < 0.5) {
    vec2 noise = textureCube(uNoise, n).rg;
    float h = noise.r;
    vec3 sea = mix(uShallow, uDeep, smoothstep(0.0, 0.12, 0.5 - h));
    // Which ground: a second field across the biomes in their order.
    float t = noise.g * (uBiomeCount - 1.0);
    vec3 land = vec3(0.0);
    float total = 0.0;
    for (int k = 0; k < ${MAX_BIOMES}; k++) {
      float w = float(k) < uBiomeCount ? max(1.0 - abs(t - float(k)), 0.0) : 0.0;
      land += uBiomes[k] * w;
      total += w;
    }
    land /= max(total, 1e-4);
    float edge = fwidth(h);
    albedo = mix(sea, land, smoothstep(0.5 - edge, 0.5 + edge, h));
  }
  float light = uUnshaded > 0.5 ? 1.0 : planetLight(n);
  gl_FragColor = vec4(albedo * light, 1.0);
  #include <colorspace_fragment>
}
`;

/**
 * Texels along each face of the noise's cube texture. The height field's
 * finest octave has a lattice cell 1 / (2.2 × 2.03⁵) ≈ 0.013 across in the
 * directions the texture is looked up by, and a texel at the middle of a face
 * of this size is 2 / 1024 ≈ 0.002, so each cell is about 7 texels across and
 * the filtered texture follows the noise's curves. Two bytes a texel make it
 * 12.6 MB.
 */
export const NOISE_SIZE = 1024;

/** The noise drawn for one seed, on the renderer that drew it. */
interface NoiseBake {
  renderer: THREE.WebGLRenderer;
  seed: number;
  target: THREE.WebGLCubeRenderTarget;
  /** Open views that draw with it. */
  users: number;
}

/**
 * The last noise drawn, kept on its renderer's GPU so the next view of the
 * same planet draws none, as the ground's bake is (`KeptBake` in
 * terrainBake.ts). Only one is kept, so the memory held never grows past the
 * planets on show and one more.
 */
let keptNoise: NoiseBake | null = null;

/** Frees the kept noise. For tests. */
export function forgetKeptNoise(): void {
  if (keptNoise && keptNoise.users === 0) keptNoise.target.dispose();
  keptNoise = null;
}

/** The seed's three offsets into the noise, from its bytes. */
const seedOffset = (seed: number) =>
  new THREE.Vector3(
    (seed & 0x3ff) / 7,
    ((seed >>> 10) & 0x3ff) / 7,
    ((seed >>> 20) & 0x3ff) / 7,
  );

/** Draws the planet's noise for `seed` into a new cube texture. */
function bakeNoise(
  renderer: THREE.WebGLRenderer,
  seed: number,
): THREE.WebGLCubeRenderTarget {
  const target = new THREE.WebGLCubeRenderTarget(NOISE_SIZE, {
    format: THREE.RGFormat,
    type: THREE.UnsignedByteType,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
  });
  // A sphere seen from its centre fills every face, and each pixel's
  // direction from the centre is the direction it is looked up by.
  const geometry = new THREE.SphereGeometry(1, 64, 32);
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: NOISE_FRAGMENT,
    uniforms: { uSeed: { value: seedOffset(seed) } },
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
  });
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(geometry, material));
  new THREE.CubeCamera(0.1, 10, target).update(renderer, scene);
  geometry.dispose();
  material.dispose();
  return target;
}

/**
 * The noise for `seed` on `renderer`: the kept one when it matches, or a new
 * bake that is kept in its place.
 */
function takeNoise(renderer: THREE.WebGLRenderer, seed: number): NoiseBake {
  const kept = keptNoise;
  if (
    kept &&
    kept.renderer === renderer &&
    kept.seed === seed &&
    !renderer.getContext().isContextLost()
  ) {
    kept.users++;
    return kept;
  }
  if (kept && kept.users === 0) kept.target.dispose();
  const bake = { renderer, seed, target: bakeNoise(renderer, seed), users: 1 };
  keptNoise = bake;
  return bake;
}

/** A view has closed: frees `bake` unless it is the one kept. */
function releaseNoise(bake: NoiseBake): void {
  bake.users--;
  if (bake.users === 0 && bake !== keptNoise) bake.target.dispose();
}

export interface PlanetSurface {
  mesh: THREE.Mesh;
  /**
   * Draws the planet's noise the first time it is called, before the sphere
   * is first drawn. Call it before each render.
   */
  prepare(renderer: THREE.WebGLRenderer): void;
}

/**
 * The sphere under a globe map, of the bend's `radius` and centre. Its
 * surface is made in its shader from `look`, with `flatColour` for a map with
 * no planet: the colour at the edge of its picture, which may change once the
 * picture loads. It is drawn before the map and writes no depth, so the map's
 * sea, at the same radius, draws over it with no flicker. A planet's noise is
 * drawn once, by `prepare`, and the sphere is hidden until then.
 *
 * In performance mode a planet is `flatColour` all over with no noise: for a
 * generated map, the sea where it meets the map's edge. See
 * `buildTerrainMesh`. It takes no shading, so no line shows where it meets the
 * map's sheet, which has no night side.
 */
export function buildPlanetSurface(
  scene: THREE.Scene,
  disposables: { dispose(): void }[],
  radius: number,
  look: PlanetLook,
  flatColour: THREE.Color,
  performanceMode = false,
): PlanetSurface {
  const planet = look.kind === "planet" ? look.planet : null;
  const seed = look.kind === "planet" ? look.seed : 0;
  const noisy = !!planet && !performanceMode;
  const biomes = Array.from({ length: MAX_BIOMES }, (_, k) =>
    linear(planet?.biomes[k]?.colour ?? [0, 0, 0]),
  );
  const geometry = new THREE.SphereGeometry(radius, 160, 80);
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: SURFACE_FRAGMENT,
    uniforms: {
      uCentre: { value: planetCentre(radius) },
      uSun: { value: new THREE.Vector3(...TERRAIN_SUN) },
      uAmbient: { value: SHADE_AMBIENT },
      uFlat: { value: noisy ? 0 : 1 },
      uFlatColour: { value: flatColour },
      uUnshaded: { value: performanceMode ? 1 : 0 },
      uNoise: { value: null as THREE.CubeTexture | null },
      uShallow: { value: linear(planet?.sea.shallow ?? [0, 0, 0]) },
      uDeep: { value: linear(planet?.sea.deep ?? [0, 0, 0]) },
      uBiomes: { value: biomes },
      uBiomeCount: { value: planet?.biomes.length ?? 1 },
    },
    depthWrite: false,
  });
  disposables.push(geometry, material);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "globe-planet";
  mesh.position.copy(planetCentre(radius));
  // Before everything else, so the map draws over it.
  mesh.renderOrder = -1;
  // Decoration: picking goes to the map and what stands on it.
  mesh.raycast = () => {};
  mesh.visible = !noisy;
  scene.add(mesh);
  let noise: NoiseBake | null = null;
  disposables.push({
    dispose() {
      if (noise) releaseNoise(noise);
      noise = null;
    },
  });
  return {
    mesh,
    prepare(renderer) {
      if (!noisy || noise) return;
      noise = takeNoise(renderer, seed);
      material.uniforms.uNoise.value = noise.target.texture;
      mesh.visible = true;
    },
  };
}

/**
 * The planet under a globe map and the air at its rim. Performance mode draws
 * no air. See {@link buildPlanetSurface} and {@link buildAtmosphere}.
 */
export function buildPlanet(
  scene: THREE.Scene,
  disposables: { dispose(): void }[],
  radius: number,
  look: PlanetLook,
  flatColour: THREE.Color,
  performanceMode: boolean,
): PlanetSurface {
  const surface = buildPlanetSurface(
    scene,
    disposables,
    radius,
    look,
    flatColour,
    performanceMode,
  );
  if (!performanceMode) buildAtmosphere(scene, disposables, radius, look);
  return surface;
}

const ATMOSPHERE_FRAGMENT = /* glsl */ `
uniform vec3 uCentre;
uniform float uRadius;
uniform float uThickness;
uniform vec3 uColour;
uniform float uStrength;
uniform vec3 uSun;
varying vec3 vWorld;
void main() {
  vec3 dir = normalize(vWorld - cameraPosition);
  float along = dot(uCentre - cameraPosition, dir);
  if (along <= 0.0) discard;
  // How close this line of sight passes to the planet's centre.
  vec3 closest = cameraPosition + dir * along;
  float d = length(closest - uCentre);
  float glow = d >= uRadius
    ? pow(clamp(1.0 - (d - uRadius) / uThickness, 0.0, 1.0), 2.0)
    : pow(d / uRadius, 40.0);
  float lit = smoothstep(-0.3, 0.3, dot(normalize(closest - uCentre), uSun));
  gl_FragColor = vec4(uColour * glow * uStrength * mix(0.08, 1.0, lit), 1.0);
  #include <colorspace_fragment>
}
`;

/**
 * The air at the planet's rim: a thin shell just outside the sphere, brightest
 * at the rim, clear over the middle and added to what is behind it. Null for a
 * planet with no atmosphere and for a map with no planet.
 */
export function buildAtmosphere(
  scene: THREE.Scene,
  disposables: { dispose(): void }[],
  radius: number,
  look: PlanetLook,
): THREE.Mesh | null {
  const air = look.kind === "planet" ? look.planet.atmosphere : undefined;
  if (!air) return null;
  const thickness = radius * ATMOSPHERE_THICKNESS;
  const geometry = new THREE.SphereGeometry(radius + thickness, 128, 64);
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: ATMOSPHERE_FRAGMENT,
    uniforms: {
      uCentre: { value: planetCentre(radius) },
      uRadius: { value: radius },
      uThickness: { value: thickness },
      uColour: { value: linear(air.colour) },
      uStrength: { value: air.strength },
      uSun: { value: new THREE.Vector3(...TERRAIN_SUN) },
    },
    // The far side of the shell, so it shows from inside it too.
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  disposables.push(geometry, material);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "globe-atmosphere";
  // Behind the land past the map's edge, which writes depth where it has faded
  // away. See terrainMesh.ts.
  mesh.renderOrder = -6;
  mesh.position.copy(planetCentre(radius));
  mesh.raycast = () => {};
  scene.add(mesh);
  return mesh;
}
