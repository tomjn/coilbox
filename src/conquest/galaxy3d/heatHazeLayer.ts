import * as THREE from "three";
import { FLAT_RADIUS, GLOBE_BEND_GLSL } from "./globe/bend";
import type { StillMap } from "./stillMap";
import { createMarginSurface, type TerrainSurface } from "./terrain";
import type { TerrainExtension } from "./terrainMesh";
import { TERRAIN_NOISE } from "./terrainShader";

/**
 * The air wavering over a land map's lava.
 *
 * One mesh lies just above the lava. It draws the saved picture of the still
 * map again, each pixel from a little to one side of its own place. So it can
 * only be drawn while there is such a picture, which is while nothing but the
 * effects moves. See stillMap.ts.
 */

/** How far above the ground the mesh is. */
const LIFT = 0.35;
/** How far inland the haze reaches, in world units. */
export const INLAND = 4;
/** The mesh's cells along its longer side, if it covered the whole map. */
const SEGMENTS = 256;

/**
 * Over the land's own lines, fills and badges, which it bends, and under the
 * particles.
 */
const ORDER = 0.9;

/** How long the haze takes to come in once the map holds still, in seconds. */
const FADE_IN = 1.5;
/**
 * How far the camera is from what it looks at as the haze starts to go, and as
 * it has gone, in world units. The weather's wide boxes of ash go with it.
 */
export const HAZE_FADE = [70, 105] as const;

/** How far the picture is moved at the most, about, in world units. */
const BEND = 0.1;

export interface HeatHazeLayer {
  /** The one mesh. It is not on layer 0, so an ordinary draw leaves it out. */
  readonly object: THREE.Mesh;
  /** Take the picture to bend. Called once, before the first draw. */
  read: (picture: StillMap["uniforms"]) => void;
  /**
   * Fade the haze for a camera this far from what it looks at. Called before
   * the picture is taken. The mesh is hidden once the haze has faded away.
   */
  follow: (distance: number) => void;
  /** Let the haze waver. Called before each draw over the picture, in seconds. */
  waver: (now: number) => void;
  /** Take the haze away at once, to come in again from nothing. */
  cut: () => void;
}

const VERTEX = /* glsl */ `
${GLOBE_BEND_GLSL}
// How much haze there is here, from 0 to 1.
attribute float aHaze;
varying float vHaze;
varying vec3 vWorld;
varying vec3 vUp;
// Pixels to a world unit one unit away, as a share of the picture's height.
varying float vZoom;
void main() {
  vHaze = aHaze;
  vWorld = globeBend(position);
  vUp = uGlobeRadius == 0.0 ? vec3(0.0, 1.0, 0.0) : vWorld + vec3(0.0, uGlobeRadius, 0.0);
  vZoom = projectionMatrix[1][1] * 0.5;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}
`;

/**
 * The bytes go to the canvas as the picture has them, with no change of colour
 * space, and are read from whole pixels so that nothing is blurred.
 */
const FRAGMENT = /* glsl */ `
precision highp sampler2D;
uniform sampler2D uPicture;
uniform sampler2D uPictureDepth;
// Seconds the map has held still.
uniform float uStill;
uniform float uDistance;
uniform float uStrength;
varying float vHaze;
varying vec3 vWorld;
varying vec3 vUp;
varying float vZoom;
${TERRAIN_NOISE}
void main() {
  if (vHaze <= 0.0) discard;
  ivec2 size = textureSize(uPicture, 0);
  float zoom = vZoom * float(size.y);
  // The waves are as wide on the screen everywhere, and rise up it.
  vec2 at = gl_FragCoord.xy * uDistance / zoom;
  vec2 slope = tNoise(at * vec2(0.55, 0.8) - vec2(0.0, 0.9 * uStill)).yz
    + 0.6 * tNoise(at * vec2(1.3, 1.7) + vec2(17.0, -2.3 * uStill)).yz;
  // The light goes through more of the hot air the lower the camera looks.
  float along = length(cross(normalize(vUp), normalize(vWorld - cameraPosition)));
  float bend = uStrength * vHaze * smoothstep(0.1, 0.95, along);
  // gl_FragCoord.w is one over how far away this is.
  vec2 moved = slope * bend * zoom * gl_FragCoord.w;
  ivec2 from = clamp(ivec2(floor(gl_FragCoord.xy + moved)), ivec2(0), size - 1);
  // What stands in front of the hot air is not seen through it.
  if (texelFetch(uPictureDepth, from, 0).r < gl_FragCoord.z) discard;
  gl_FragColor = texelFetch(uPicture, from, 0);
}
`;

/**
 * The haze's mesh: the cells of a grid over the land and the land past its edge
 * that are lava or near it. Undefined if there are none.
 */
function hazeGeometry(
  surface: TerrainSurface,
  { heights, margin }: Pick<TerrainExtension, "heights" | "margin">,
  shore: NonNullable<TerrainExtension["shore"]>,
): THREE.BufferGeometry | undefined {
  const wide = createMarginSurface(surface, heights, margin);
  const { worldWidth, worldDepth } = surface;
  const width = worldWidth + 2 * wide.reachX;
  const depth = worldDepth + 2 * wide.reachZ;
  const cell = Math.max(width, depth) / SEGMENTS;
  const across = Math.max(1, Math.round(width / cell));
  const down = Math.max(1, Math.round(depth / cell));
  const inland = (INLAND * (shore.width - 2 * margin)) / worldWidth;

  const places: { x: number; z: number; haze: number }[] = [];
  for (let j = 0; j <= down; j++) {
    for (let i = 0; i <= across; i++) {
      const column = Math.round((i / across) * (shore.width - 1));
      const row = Math.round((j / down) * (shore.height - 1));
      // Above 0 on land.
      const off = shore.distance[row * shore.width + column];
      places.push({
        x: (i / across - 0.5) * width,
        z: (j / down - 0.5) * depth,
        haze: 1 - THREE.MathUtils.smoothstep(off, 0, inland),
      });
    }
  }

  const positions: number[] = [];
  const hazes: number[] = [];
  const index: number[] = [];
  const made = new Map<number, number>();
  const vertex = (k: number) => {
    const before = made.get(k);
    if (before !== undefined) return before;
    const { x, z, haze } = places[k];
    const onMap =
      Math.abs(x) <= worldWidth / 2 && Math.abs(z) <= worldDepth / 2;
    const ground = (onMap ? surface.groundHeightAtWorld : wide.heightAtWorld)(
      x,
      z,
    );
    positions.push(x, ground + LIFT, z);
    hazes.push(haze);
    made.set(k, hazes.length - 1);
    return hazes.length - 1;
  };
  for (let j = 0; j < down; j++) {
    for (let i = 0; i < across; i++) {
      const k = j * (across + 1) + i;
      const corners = [k, k + 1, k + across + 1, k + across + 2];
      if (corners.every((c) => places[c].haze === 0)) continue;
      const [a, b, c, d] = corners.map(vertex);
      index.push(a, c, b, b, c, d);
    }
  }
  if (index.length === 0) return undefined;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setAttribute("aHaze", new THREE.Float32BufferAttribute(hazes, 1));
  geometry.setIndex(index);
  return geometry;
}

/**
 * Undefined on a map with no lava, or one that does not know where its shore
 * is. Only a generated map does.
 */
export function buildHeatHazeLayer(
  scene: THREE.Scene,
  disposables: { dispose(): void }[],
  surface: TerrainSurface,
  extension: Pick<TerrainExtension, "heights" | "margin" | "shore"> | undefined,
  /** The planet's radius on a globe. See globe/bend.ts. */
  radius: THREE.IUniform<number> = FLAT_RADIUS,
): HeatHazeLayer | undefined {
  const geometry =
    extension?.shore && hazeGeometry(surface, extension, extension.shore);
  if (!geometry) return undefined;
  const uStill = { value: 0 };
  const uDistance = { value: 1 };
  const uStrength = { value: 0 };
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: { uStill, uDistance, uStrength, uGlobeRadius: radius },
    // Drawn after the picture is copied to the canvas, which it replaces.
    transparent: true,
    blending: THREE.NoBlending,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "map-heat-haze";
  mesh.renderOrder = ORDER;
  mesh.raycast = () => {};
  // The shader bends the mesh, so three.js cannot tell where it is.
  mesh.frustumCulled = false;
  mesh.layers.disable(0);
  scene.add(mesh);
  disposables.push(geometry, material);

  /** When the map came to hold still. */
  let since: number | undefined;
  return {
    object: mesh,
    read: (picture) => {
      Object.assign(material.uniforms, picture);
    },
    follow: (distance) => {
      uDistance.value = distance;
      mesh.visible = distance < HAZE_FADE[1];
    },
    waver: (now) => {
      since ??= now;
      uStill.value = now - since;
      uStrength.value =
        BEND *
        THREE.MathUtils.smoothstep(uStill.value, 0, FADE_IN) *
        (1 - THREE.MathUtils.smoothstep(uDistance.value, ...HAZE_FADE));
    },
    cut: () => {
      since = undefined;
      uStrength.value = 0;
    },
  };
}
