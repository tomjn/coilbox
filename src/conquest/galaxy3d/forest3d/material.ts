/**
 * The material every tree is drawn with. It is matte: leaves take the sun on
 * a soft wrap round the crown, with no shine at all, and a fine noise breaks
 * each crown into clumps of leaf in light and shade. A crown is darker low
 * down and inside, and below the height its neighbours' shadow reaches.
 */
import * as THREE from "three";
import type { Planet } from "../../planets";
import { FLAT_RADIUS, GLOBE_BEND_GLSL } from "../globe/bend";
import { TERRAIN_SUN } from "../terrain";

const NOISE = /* glsl */ `
float hash(vec3 p) {
  return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
}
float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x),
        mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x),
        mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
`;

/**
 * A tree's colour at one point, from where it is, which way it faces, and how
 * much of the world one pixel spans there (`grain`). The fragment shader
 * works it out for each pixel. A distant tree works it out for each vertex
 * instead, as it is a pixel or two high, and `TREE_FACE` then stands in the
 * vertex's own normal for a rock's face.
 */
const COLOUR = /* glsl */ `
uniform vec3 uForest[6];
uniform vec3 uTrunk;
uniform vec3 uTwig;
uniform float uConifer;
uniform float uBare;
uniform float uRock;
uniform vec3 uRockCol[2];
uniform float uFrost;
uniform float uDim;
uniform vec3 uSun;
uniform vec4 uFrame;
uniform float uHaze;
uniform vec3 uFar;

vec3 treeColour(vec3 world, vec3 nrm, float foliage, float up, float y, vec4 tree, float grain) {
  // Clumps of leaf, a few to a crown, and a finer grain within them. Both
  // fade out as a crown shrinks toward a pixel, where they would only flicker.
  float showCoarse = 1.0 - smoothstep(0.012, 0.04, grain);
  float showFine = 1.0 - smoothstep(0.004, 0.014, grain);
  // Both noises go unused once the coarse one has faded out.
  float coarse = 0.5;
  float fineN = 0.5;
  if (showCoarse > 0.0) {
    coarse = vnoise(world * 34.0);
    fineN = vnoise(world * 95.0);
  }
  float clump = mix(0.5, coarse, showCoarse) * 0.65 + mix(0.5, fineN, showFine) * 0.35;

  vec3 n = normalize(nrm);
  // The clumps face a little every way, so no crown is a smooth ball.
  n = normalize(n + (vec3(coarse, fineN, coarse * fineN * 2.0) - 0.5) * 0.9 * showCoarse * foliage);
  // Light wraps round a crown: leaves pass some of it through.
  float wrap = clamp((dot(n, uSun) + 0.45) / 1.45, 0.0, 1.0);
  // Below the height the neighbours' shadow reaches, the sun is gone.
  float sunlit = smoothstep(tree.z - 0.2, tree.z + 0.15, y);
  // Low in a crown and between its clumps the light is cut.
  float inside = mix(0.36, 1.0, up) * mix(0.66, 1.08, clump);
  float light = wrap * wrap * mix(0.22, 1.0, sunlit) * inside;

  vec3 leaf = mix(mix(uForest[1], uForest[0], tree.x), mix(uForest[3], uForest[2], tree.x), uConifer);
  leaf = mix(leaf, mix(uForest[4], uForest[5], fract(tree.w * 7.3)), tree.y);
  // A bare tree is grey twigs with the last of its leaves.
  leaf = mix(leaf, mix(uTwig, leaf, 0.25), uBare);
  vec3 base = mix(uTrunk, leaf, foliage);
  // The sky lights what the sun does not, bluer than the sun.
  vec3 colour = base * (vec3(0.3, 0.34, 0.4) + vec3(1.18, 1.1, 0.96) * light);
  if (uRock > 0.5) {
    // Rock is hard edged: each face takes the light whole, with no wrap, and
    // its colour runs in bands of grain.
    vec3 face = TREE_FACE(world, nrm);
    vec3 rn = normalize(mix(normalize(nrm), face, 0.75));
    float hard = max(dot(rn, uSun), 0.0) * mix(0.22, 1.0, sunlit) * mix(0.7, 1.0, up);
    float band = vnoise(vec3(world.x * 9.0, world.y * 70.0, world.z * 9.0));
    vec3 rock = mix(uRockCol[0], uRockCol[1], clamp(tree.x * 0.7 + band * 0.3, 0.0, 1.0)) * mix(0.82, 1.1, clump);
    colour = rock * (vec3(0.3, 0.34, 0.4) + vec3(1.18, 1.1, 0.96) * hard);
    light = hard;
    n = rn;
  }

  // Snow lies on what faces up, on a cold world, and little of it on twigs.
  float snow = uFrost * foliage * mix(1.0, 0.3, uBare) * smoothstep(0.25, 0.75, n.y * 0.7 + up * 0.35 + (clump - 0.5) * 0.5);
  vec3 snowCol = mix(vec3(0.55, 0.62, 0.78), vec3(1.0, 0.96, 0.88), light);
  colour = mix(colour, snowCol, snow * 0.8);

  // Past the map's edge the land greys and hazes out, and its trees with it.
  vec2 past2 = max(abs(world.xz) - uFrame.xy, 0.0) / uFrame.zw;
  float past = max(past2.x, past2.y);
  if (uHaze > 0.0 && past > 0.0) {
    float beyond = smoothstep(0.0, uHaze / 3.0, past);
    float grey = dot(colour, vec3(0.2126, 0.7152, 0.0722));
    colour = mix(colour, vec3(grey), 0.35 * beyond);
    colour *= 1.0 - 0.12 * beyond;
    colour = mix(colour, uFar, smoothstep(0.0, uHaze, past));
  }
  // Hidden by fog, a town's trees are drawn dim and grey as the town is.
  if (uDim > 0.5)
    colour = mix(colour, vec3(dot(colour, vec3(0.2126, 0.7152, 0.0722))), 0.6) * 0.55;
  return colour;
}
`;

const VERTEX = /* glsl */ `
attribute float foliage;
attribute float up;
// Where the tree stands, then its width, height and turn.
attribute vec3 aAt;
attribute vec3 aSize;
// Its own shade, whether it is turning, how far up it is shaded, and a seed.
attribute vec4 aTree;
#ifdef DISTANT
varying vec3 vColour;
#define TREE_FACE(world, normal) normalize(normal)
#else
varying vec3 vWorld;
varying vec3 vNormal;
varying float vFoliage;
varying float vUp;
varying float vY;
varying vec4 vTree;
#endif
${GLOBE_BEND_GLSL}
${NOISE}
#ifdef DISTANT
${COLOUR}
#endif

void main() {
  // No two crowns swell alike, so one shape makes a forest of different trees.
  vec3 p = position;
  float swell = vnoise(position * 2.6 + aTree.w * 37.0) - 0.5;
  p += normal * swell * 0.4 * foliage;
  // A crown leans a little off its trunk.
  p.xz += (vec2(hash(vec3(aTree.w, 1.0, 2.0)), hash(vec3(aTree.w, 3.0, 4.0))) - 0.5) * 0.22 * p.y * foliage;
  float c = cos(aSize.z);
  float s = sin(aSize.z);
  vec3 q = vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
  vec3 n = vec3(c * normal.x + s * normal.z, normal.y, -s * normal.x + c * normal.z);
  vec3 world = aAt + q * vec3(aSize.x, aSize.y, aSize.x);
  vec3 worldNormal = normalize(n / vec3(aSize.x, aSize.y, aSize.x));
#ifdef DISTANT
  // A distant tree is drawn far coarser than a pixel's worth of the world,
  // where both noises have faded out, so any grain past 0.04 is exact.
  vColour = treeColour(world, worldNormal, foliage, up, p.y, aTree, 1.0);
#else
  vNormal = worldNormal;
  vWorld = world;
  vFoliage = foliage;
  vUp = up;
  vY = p.y;
  vTree = aTree;
#endif
  gl_Position = projectionMatrix * viewMatrix * vec4(globeBend(world), 1.0);
}
`;

const FRAGMENT = /* glsl */ `
#ifdef DISTANT
varying vec3 vColour;
#else
varying vec3 vWorld;
varying vec3 vNormal;
varying float vFoliage;
varying float vUp;
varying float vY;
varying vec4 vTree;
#define TREE_FACE(world, normal) normalize(cross(dFdx(world), dFdy(world)))
${NOISE}
${COLOUR}
#endif

void main() {
#ifdef DISTANT
  vec3 colour = vColour;
#else
  float grain = max(length(dFdx(vWorld)), length(dFdy(vWorld)));
  vec3 colour = treeColour(vWorld, vNormal, vFoliage, vUp, vY, vTree, grain);
#endif
  gl_FragColor = vec4(colour, 1.0);
  #include <colorspace_fragment>
}
`;

/** What the land past the map's edge fades into. See `TerrainFrame`. */
export interface ForestFrame {
  halfX: number;
  halfZ: number;
  width: number;
  depth: number;
  haze: number;
  far: THREE.Color;
}

const linear = (c: [number, number, number]) =>
  new THREE.Color().setRGB(
    c[0] / 255,
    c[1] / 255,
    c[2] / 255,
    THREE.SRGBColorSpace,
  );

/** Bark, in sRGB: grey brown, and pale for a birch. */
const BARK: [number, number, number] = [74, 62, 52];
const PALE_BARK: [number, number, number] = [176, 172, 160];
/** A bare crown's twigs. */
const TWIG: [number, number, number] = [112, 98, 90];

/**
 * The colours of what grows on a planet with no forest of its own, such as a
 * desert: sage bushes, then a cactus's green. First guesses, in sRGB.
 */
const DRY_PLANTS: NonNullable<Planet["forest"]> = {
  broadleaf: [
    [152, 150, 92],
    [88, 94, 58],
  ],
  conifer: [
    [118, 140, 88],
    [64, 88, 60],
  ],
  autumn: [
    [152, 150, 92],
    [88, 94, 58],
  ],
  turning: 0,
};
/** A cactus's flesh and a dead tree's weathered wood, in sRGB. */
export const CACTUS_STEM: [number, number, number] = [92, 118, 76];
export const DEAD_WOOD: [number, number, number] = [124, 114, 104];

/** The material for one kind of tree, plant or rock on `planet`. */
export function treeMaterial(
  planet: Planet,
  kind: {
    conifer: boolean;
    /** A birch: pale bark, and bare on a cold world. */
    pale?: boolean;
    rock?: boolean;
    /** The colour of its stem, in place of bark. */
    stem?: [number, number, number];
  },
  frame: ForestFrame | undefined,
  /** The planet's radius on a globe. See globe/bend.ts. */
  radius: THREE.IUniform<number> = FLAT_RADIUS,
  /** Light each vertex rather than each pixel, for a tree a pixel or two high. */
  distant = false,
): THREE.ShaderMaterial {
  const forest = planet.forest ?? DRY_PLANTS;
  const colours = [
    ...forest.broadleaf,
    ...forest.conifer,
    ...forest.autumn,
  ].map(linear);
  return new THREE.ShaderMaterial({
    defines: distant ? { DISTANT: "" } : {},
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      uForest: { value: colours },
      uTrunk: { value: linear(kind.stem ?? (kind.pale ? PALE_BARK : BARK)) },
      uTwig: { value: linear(TWIG) },
      uConifer: { value: kind.conifer ? 1 : 0 },
      // A birch stands bare on a cold world and in leaf on a mild one.
      uBare: { value: kind.pale && planet.frost ? 1 : 0 },
      uRock: { value: kind.rock ? 1 : 0 },
      uRockCol: { value: planet.steep.map(linear) },
      uFrost: { value: planet.frost ?? 0 },
      uDim: { value: 0 },
      uSun: { value: new THREE.Vector3(...TERRAIN_SUN) },
      uFrame: {
        value: frame
          ? new THREE.Vector4(
              frame.halfX,
              frame.halfZ,
              frame.width,
              frame.depth,
            )
          : new THREE.Vector4(1e6, 1e6, 1, 1),
      },
      uHaze: { value: frame ? frame.haze : 0 },
      uFar: { value: frame ? frame.far : new THREE.Color() },
      uGlobeRadius: radius,
    },
  });
}
