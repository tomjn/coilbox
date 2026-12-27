import * as THREE from "three";
import { hashString, mulberry32 } from "../rng";
import { FLAT_RADIUS, GLOBE_BEND_GLSL } from "./globe/bend";
import { createMarginSurface, type TerrainSurface } from "./terrain";
import type { TerrainExtension } from "./terrainMesh";

/**
 * The shadows of clouds that drift over a terrain map. The clouds themselves
 * are not drawn, because they would cover the map.
 *
 * One mesh lies over the land and sea like a dust sheet, above the trees and
 * raised over each town and landmark. It multiplies the colour of whatever is
 * behind it, so everything standing under it is shaded along with the ground.
 */

/** How far above the ground the mesh is, clear of the tallest tree. */
export const SHEET_LIFT = 1.2;
/** How far above a town or a landmark it is. */
const TOP_LIFT = 0.3;
/** The mesh's cells along its longer side. */
const SEGMENTS = 160;

/**
 * After what covers the ground, which is shaded: the land past a globe map's
 * edge, the province fills, a town's streets and the ground round a landmark.
 * Before the lines and marks, which are not: the home ring is at -2.3 and the
 * borders at -2.
 */
const ORDER = -2.36;
/** The `renderOrder` of a see-through part of a landmark, to be shaded. */
export const UNDER_SHADOWS = -2.38;
/**
 * The `renderOrder` of a solid marker, which has to be drawn after the shadows
 * to stay out of them. three.js draws solid things first of all, so its
 * material is marked `transparent` too.
 */
export const OVER_SHADOWS = -2.34;

/** How far the wind carries a shadow in a second. */
const DRIFT = 1.5;
/**
 * What the darkest part of a shadow leaves of the red, green and blue behind
 * it. The shader can brighten by twice at the most, so none goes under 0.5.
 */
const SHADE = [0.8, 0.82, 0.855] as const;

/** Texels along each side of the picture of the shadows. */
export const PICTURE_SIZE = 512;
/** World units from one cloud to the next, where neither is left out. */
const SPACING = 38;
/** How many of the places for a cloud are left clear. */
const CLEAR = 0.25;
/** Half a cloud's length, in world units, and its width as a share of that. */
const REACH = [9, 17] as const;
const NARROW = [0.5, 0.85] as const;
/** The round puffs one cloud is made of. */
const PUFFS = 24;

/** Something that stands on the ground, taller than a tree. */
export interface Standing {
  x: number;
  z: number;
  radius: number;
  /** The height of its top above sea level. */
  top: number;
}

export interface CloudShadowLayer {
  /** The one mesh, for drawing the shadows apart from the rest of the map. */
  readonly object: THREE.Mesh;
  /** Call before each draw, with where the camera is over the flat map. */
  follow: (eye: THREE.Vector3) => void;
}

const VERTEX = /* glsl */ `
${GLOBE_BEND_GLSL}
// How far this point is above the ground, and how far it would be with no town
// or landmark under it.
attribute vec2 aLift;
uniform float uRaise;
varying vec3 vWorld;
void main() {
  vWorld = globeBend(position + vec3(0.0, mix(aLift.y, aLift.x, uRaise), 0.0));
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}
`;

/**
 * The blend multiplies what is behind by `rgb + a`.
 *
 * A line of sight that passes over a hill goes into the mesh, out of its back
 * and in again on the land beyond. Each front darkens and each back undoes it,
 * so what is seen is shaded once however many times the line crosses.
 */
const FRAGMENT = /* glsl */ `
uniform float uGlobeRadius;
uniform sampler2D uShadows;
uniform float uPeriod;
uniform float uTime;
uniform vec2 uDrift;
uniform vec3 uShade;
uniform vec4 uFrame;
uniform float uHaze;
uniform sampler2D uGround;
// What the picture of the ground covers, and its average height and steepness.
uniform vec2 uSpan;
uniform float uLevel;
uniform float uSlope;
varying vec3 vWorld;

// Where the line of sight meets a level at this height, on the flat map, and how
// steeply it comes down there, from 0 along the ground to 1 straight down.
vec3 meet(vec3 line, float height) {
  if (uGlobeRadius == 0.0) {
    float away = max(cameraPosition.y - height, 0.0) / max(-line.y, 0.002);
    return vec3(cameraPosition.xz + line.xz * away, -line.y);
  }
  // The level is a sphere, and the place on it is unbent. See globe/bend.ts.
  vec3 from = cameraPosition + vec3(0.0, uGlobeRadius, 0.0);
  float level = uGlobeRadius + height;
  float nearest = -dot(from, line);
  float inside = level * level - dot(from, from) + nearest * nearest;
  vec3 at = from + line * max(nearest - sqrt(max(inside, 0.0)), 0.0);
  float across = max(length(at.xz), 1e-4);
  return vec3(at.xz / across * atan(across, at.y) * uGlobeRadius, -dot(at, line) / length(at));
}

// Whether the planet is in front of this point, or not behind it at all, where
// there is only sky.
bool offPlanet(vec3 line) {
  if (uGlobeRadius == 0.0) return false;
  vec3 from = cameraPosition + vec3(0.0, uGlobeRadius, 0.0);
  float nearest = -dot(from, line);
  return length(from + line * nearest) > uGlobeRadius
    || distance(vWorld, cameraPosition) > nearest;
}

// Where the line of sight meets the ground, so that a shadow keeps its place on
// the ground as the camera pans. It comes from the line alone and not from this
// point of the mesh, so every point the line crosses gives the same answer, and
// a front and a back cancel out. Near the horizon a hill would throw the answer
// about, so the ground there is taken as flatter.
vec2 groundSeen(vec3 line) {
  vec3 at = meet(line, uLevel);
  float down = max(at.z, 0.002);
  float relief = min(1.0, 0.5 * down / (uSlope * sqrt(1.0 - down * down) + 1e-4));
  for (int i = 0; i < 3; i++) {
    float height = texture2D(uGround, at.xy / uSpan + 0.5).r;
    at = meet(line, mix(uLevel, height, relief));
  }
  return at.xy;
}

void main() {
  vec3 line = normalize(vWorld - cameraPosition);
  if (offPlanet(line)) discard;
  vec2 ground = groundSeen(line);
  // Gone where the land past the map's edge has hazed away.
  vec2 past = max(abs(ground) - uFrame.xy, 0.0) / uFrame.zw;
  float shadow = texture2D(uShadows, (ground - uDrift * uTime) / uPeriod).r
    * (1.0 - smoothstep(0.0, uHaze, length(past)));
  if (shadow < 0.004) discard;
  vec3 left = mix(vec3(1.0), uShade, shadow);
  // three.js turns the faces round for a back side, so gl_FrontFacing is no use.
#ifdef BACK
  gl_FragColor = vec4(1.0 / left - 1.0, 1.0);
#else
  gl_FragColor = vec4(left, 0.0);
#endif
}
`;

/**
 * A picture of the shadows over a square `period` world units wide, one byte a
 * texel, 0 for sun and 255 for the middle of a shadow. Its opposite edges meet,
 * so it can repeat.
 */
export function cloudShadowPixels(period: number, seed: number): Uint8Array {
  const random = mulberry32(seed);
  const between = ([lo, hi]: readonly [number, number]) =>
    lo + (hi - lo) * random();
  const size = PICTURE_SIZE;
  const texels = size / period;
  const cloud = new Float32Array(size * size);
  const puff = (x: number, y: number, radius: number) => {
    for (let j = Math.ceil(y - radius); j <= y + radius; j++) {
      for (let i = Math.ceil(x - radius); i <= x + radius; i++) {
        const near = 1 - ((i - x) ** 2 + (j - y) ** 2) / radius ** 2;
        if (near <= 0) continue;
        const row = ((j % size) + size) % size;
        const column = ((i % size) + size) % size;
        cloud[row * size + column] += near * near;
      }
    }
  };
  const across = Math.max(1, Math.round(period / SPACING));
  for (let place = 0; place < across * across; place++) {
    if (random() < CLEAR) continue;
    const x = (((place % across) + random()) / across) * size;
    const y = ((Math.floor(place / across) + random()) / across) * size;
    const long = between(REACH) * texels;
    const wide = long * between(NARROW);
    const turn = random() * Math.PI;
    for (let k = 0; k < PUFFS; k++) {
      const angle = random() * Math.PI * 2;
      const out = Math.sqrt(random());
      const u = Math.cos(angle) * out * long * 0.75;
      const v = Math.sin(angle) * out * wide * 0.75;
      puff(
        x + u * Math.cos(turn) - v * Math.sin(turn),
        y + u * Math.sin(turn) + v * Math.cos(turn),
        wide * between([0.3, 0.65]),
      );
    }
  }
  return Uint8Array.from(cloud, (thick) => {
    const t = Math.min(1, Math.max(0, (thick - 0.1) / 1.3));
    return Math.round(t * t * (3 - 2 * t) * 255);
  });
}

function shadowTexture(period: number, seed: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(
    cloudShadowPixels(period, seed),
    PICTURE_SIZE,
    PICTURE_SIZE,
    THREE.RedFormat,
  );
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/**
 * The ground's height over `width` by `depth` world units, smoothed so that no
 * crag bends a shadow's edge, with its average height and its steepest slope.
 */
function smoothGround(
  width: number,
  depth: number,
  groundAt: (x: number, z: number) => number,
) {
  const texel = Math.max(width, depth) / SEGMENTS;
  const cols = Math.max(1, Math.round(width / texel));
  const rows = Math.max(1, Math.round(depth / texel));
  const heights = Float32Array.from({ length: cols * rows }, (_, i) =>
    groundAt(
      (((i % cols) + 0.5) / cols - 0.5) * width,
      ((Math.floor(i / cols) + 0.5) / rows - 0.5) * depth,
    ),
  );
  const at = (i: number, j: number) =>
    heights[
      Math.min(rows - 1, Math.max(0, j)) * cols +
        Math.min(cols - 1, Math.max(0, i))
    ];
  const smooth = heights.map((_, k) => {
    let sum = 0;
    for (let j = -2; j <= 2; j++)
      for (let i = -2; i <= 2; i++)
        sum += at((k % cols) + i, Math.floor(k / cols) + j);
    return sum / 25;
  });
  let total = 0;
  let slope = 0;
  smooth.forEach((height, k) => {
    total += height;
    if (k % cols > 0)
      slope = Math.max(slope, Math.abs(height - smooth[k - 1]) / texel);
    if (k >= cols)
      slope = Math.max(slope, Math.abs(height - smooth[k - cols]) / texel);
  });
  const texture = new THREE.DataTexture(
    Uint16Array.from(smooth, THREE.DataUtils.toHalfFloat),
    cols,
    rows,
    THREE.RedFormat,
    THREE.HalfFloatType,
  );
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  // Rows are packed, and three.js reads them as starting on every fourth byte.
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return { texture, level: total / smooth.length, slope };
}

export function buildCloudShadowLayer(
  scene: THREE.Scene,
  disposables: { dispose(): void }[],
  surface: TerrainSurface,
  mapId: string,
  /** Which way the shadows move. See `mapWind` in particleLayer.ts. */
  wind: readonly [number, number],
  /** Seconds, moved on by the view. */
  uTime: THREE.IUniform<number>,
  /** The towns and landmarks. */
  standing: readonly Standing[] = [],
  /** The planet's radius on a globe. See globe/bend.ts. */
  radius: THREE.IUniform<number> = FLAT_RADIUS,
  /** The land past the map's edge, which is shaded until it hazes away. */
  extension?: Pick<TerrainExtension, "heights" | "margin">,
): CloudShadowLayer {
  const wide =
    extension &&
    createMarginSurface(surface, extension.heights, extension.margin);
  const { worldWidth, worldDepth } = surface;
  const width = worldWidth + 2 * (wide?.reachX ?? 0);
  const depth = worldDepth + 2 * (wide?.reachZ ?? 0);
  const period = Math.max(width, depth);
  const cell = period / SEGMENTS;
  const groundAt = (x: number, z: number) =>
    wide ? wide.heightAtWorld(x, z) : surface.groundHeightAtWorld(x, z);
  /** How far the mesh is above the ground at a place, over what stands there. */
  const liftAt = (x: number, z: number, ground: number) => {
    let lift = SHEET_LIFT;
    for (const s of standing) {
      // A cell further out than it reaches, so no slope of the mesh cuts it.
      if (Math.hypot(x - s.x, z - s.z) <= s.radius + 1.5 * cell)
        lift = Math.max(lift, s.top + TOP_LIFT - ground);
    }
    return lift;
  };

  const geometry = new THREE.PlaneGeometry(
    width,
    depth,
    Math.max(1, Math.round(width / cell)),
    Math.max(1, Math.round(depth / cell)),
  );
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.getAttribute("position");
  const lifts = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    const [x, z] = [position.getX(i), position.getZ(i)];
    const ground = groundAt(x, z);
    position.setY(i, ground);
    lifts.set([liftAt(x, z, ground), SHEET_LIFT], i * 2);
  }
  geometry.setAttribute("aLift", new THREE.BufferAttribute(lifts, 2));

  const texture = shadowTexture(period, hashString(`${mapId}-clouds`));
  const ground = smoothGround(width, depth, groundAt);
  const uRaise = { value: 1 };
  const uniforms = {
    uTime,
    uRaise,
    uShadows: { value: texture },
    uGround: { value: ground.texture },
    uSpan: { value: new THREE.Vector2(width, depth) },
    uLevel: { value: ground.level },
    uSlope: { value: ground.slope },
    uPeriod: { value: period },
    uDrift: { value: new THREE.Vector2(...wind).multiplyScalar(DRIFT) },
    uShade: { value: new THREE.Vector3(...SHADE) },
    uFrame: {
      value: new THREE.Vector4(
        worldWidth / 2,
        worldDepth / 2,
        worldWidth,
        worldDepth,
      ),
    },
    // As far as the haze in terrainMesh.ts goes.
    uHaze: {
      value: Math.max(
        1e-3,
        Math.min(
          (wide?.reachX ?? 0) / worldWidth,
          (wide?.reachZ ?? 0) / worldDepth,
        ),
      ),
    },
    uGlobeRadius: radius,
  };
  const facing = (side: THREE.Side) =>
    new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms,
      defines: side === THREE.BackSide ? { BACK: "" } : {},
      side,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.DstColorFactor,
      blendDst: THREE.SrcAlphaFactor,
      // The page shows through the canvas, so its alpha is left as it is.
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
    });
  // Every front is drawn before any back. A back drawn first would brighten
  // past white, and the screen cannot hold that for the front to darken again.
  const materials = [facing(THREE.FrontSide), facing(THREE.BackSide)];
  materials.forEach((_, i) => {
    geometry.addGroup(0, Number.POSITIVE_INFINITY, i);
  });
  const mesh = new THREE.Mesh(geometry, materials);
  mesh.name = "map-cloud-shadows";
  mesh.renderOrder = ORDER;
  mesh.raycast = () => {};
  // The shader bends the mesh, so three.js cannot tell where it is.
  mesh.frustumCulled = false;
  scene.add(mesh);
  disposables.push(geometry, ...materials, texture, ground.texture);

  return {
    object: mesh,
    follow: (eye) => {
      // A camera inside the mesh would see nothing under it shaded, so over a
      // town the mesh comes down to stay below a camera that is lower.
      const under = groundAt(eye.x, eye.z);
      const over = liftAt(eye.x, eye.z, under) - SHEET_LIFT;
      const room = eye.y - under - SHEET_LIFT - TOP_LIFT;
      uRaise.value = over > 0 ? THREE.MathUtils.clamp(room / over, 0, 1) : 1;
    },
  };
}
