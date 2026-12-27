import * as THREE from "three";
import { hashString, mulberry32 } from "../rng";
import { createBend, FLAT_RADIUS, GLOBE_BEND_GLSL } from "./globe/bend";
import type { TerrainSurface } from "./terrain";
import { PARTICLE_CELLS, PARTICLE_SPRITES, particleAtlas } from "./textures";

/**
 * The particles over a terrain map, which its fire, smoke and weather are
 * drawn with. It takes a list of emitters and draws nothing without one.
 *
 * Every particle is a quad turned to face the camera, in one instanced draw.
 * The vertex shader works out where each is from its own numbers and the
 * time, so nothing is moved in JavaScript. The scene's depth hides a particle
 * behind a hill, and particles write no depth of their own.
 */

/**
 * Particles that leave one place on the ground and rise. Lengths are in world
 * units, and pairs run from a particle's first moment to its last.
 */
export interface PointEmitter {
  kind: "point";
  /** Where it stands, in map units, as a node's `pos`. */
  pos: readonly [number, number];
  sprite: keyof typeof PARTICLE_SPRITES;
  /** `add` brightens what is behind it, for flame. `alpha` covers it. */
  blend: "add" | "alpha";
  /** How many particles are in the air at once. */
  count: number;
  /** Seconds a particle lasts. */
  life: number;
  /** How far a particle climbs. On a globe, away from the planet's centre. */
  rise: number;
  /** How far the wind carries a particle, most of it late in its life. */
  drift: number;
  /** Radius of the patch of ground the particles leave from. */
  spread: number;
  /** How wide a particle is. */
  size: readonly [number, number];
  color: readonly [THREE.ColorRepresentation, THREE.ColorRepresentation];
  /** 0 to 1, at a particle's most solid. It fades in and out from there. */
  opacity: number;
}

export type ParticleEmitter = PointEmitter;

export interface ParticleLayer {
  /** The one mesh, for drawing the particles apart from the rest of the map. */
  readonly object: THREE.Mesh;
  /** How many particles it draws. */
  readonly count: number;
  /**
   * Draw these emitters in place of the last ones. The caller asks for the
   * frame that shows them. An emitter that was already there carries on from
   * where it was. Emitters at one place draw in the order given.
   */
  setEmitters: (emitters: readonly ParticleEmitter[]) => void;
  /**
   * Order the emitters far to near from `eye`, the drawing camera's position,
   * so a column draws over the one behind it. Called before each draw, and
   * does nothing until the camera or the emitters change.
   */
  sortFor: (eye: THREE.Vector3) => void;
}

/**
 * Which way the wind blows over a map, as a unit vector along world x and z.
 * One map has one wind, and every effect on it leans along it.
 */
export function mapWind(mapId: string): [number, number] {
  const angle = (hashString(mapId) / 2 ** 32) * Math.PI * 2;
  return [Math.cos(angle), Math.sin(angle)];
}

/** Pixels across one cell of the texture. */
const CELL = 128;

/** How much the particles of one emitter differ in life, height and size. */
const VARIATION = 0.25;

/** Over the land's own lines and fills, under the marks drawn on a location. */
const ORDER = 1;

const VERTEX = /* glsl */ `
${GLOBE_BEND_GLSL}
uniform float uTime;
uniform vec2 uWind;
attribute vec3 aStart;
// Phase from 0 to 1, life in seconds, climb, and distance along the wind.
attribute vec4 aMotion;
// Width at the start and at the end, and the angle it is turned to.
attribute vec3 aSize;
attribute vec3 aColorStart;
attribute vec3 aColorEnd;
// Opacity, cell of the atlas, and 1 to add light or 0 to cover.
attribute vec3 aLook;
varying vec4 vColor;
varying vec2 vUv;
varying float vAdd;

// Where the particle's middle is in the world, "age" of the way through its
// life. Up is bent with the rest, so on a globe it is away from the centre.
vec3 particleWorld(float age) {
  vec3 world = aStart;
  world.y += aMotion.z * age;
  world.xz += uWind * aMotion.w * age * age;
  return globeBend((modelMatrix * vec4(world, 1.0)).xyz);
}

void main() {
  float age = fract(uTime / aMotion.y + aMotion.x);
  vec4 view = viewMatrix * vec4(particleWorld(age), 1.0);
  float halfSize = 0.5 * mix(aSize.x, aSize.y, age);
  float c = cos(aSize.z);
  float s = sin(aSize.z);
  view.xy += mat2(c, s, -s, c) * position.xy * halfSize;
  gl_Position = projectionMatrix * view;

  // The quad is flat, and the ground would cut a straight line across one that
  // stands on it. Its depth is taken from half its width nearer the camera, and
  // never more than half the way there.
  vec4 nearer = projectionMatrix * vec4(view.xy, min(view.z + halfSize, view.z * 0.5), 1.0);
  gl_Position.z = nearer.z / nearer.w * gl_Position.w;

  float fade = smoothstep(0.0, 0.15, age) * (1.0 - smoothstep(0.5, 1.0, age));
  vColor = vec4(mix(aColorStart, aColorEnd, age), aLook.x * fade);
  vUv = vec2((aLook.y + position.x * 0.5 + 0.5) / ${PARTICLE_CELLS.toFixed(1)}, position.y * 0.5 + 0.5);
  vAdd = aLook.z;
}
`;

/**
 * The colour goes out multiplied by its alpha, so the one blend does both
 * modes: with an alpha of 0 the colour is only added to what is behind.
 */
const FRAGMENT = /* glsl */ `
uniform sampler2D uAtlas;
varying vec4 vColor;
varying vec2 vUv;
varying float vAdd;

void main() {
  gl_FragColor = texture2D(uAtlas, vUv) * vColor;
  if (gl_FragColor.a < 0.002) discard;
  #include <colorspace_fragment>
  gl_FragColor.rgb *= gl_FragColor.a;
  gl_FragColor.a *= 1.0 - vAdd;
}
`;

/** Each attribute the shader reads for a particle, and its size in numbers. */
const ATTRIBUTES = [
  ["aStart", 3],
  ["aMotion", 4],
  ["aSize", 3],
  ["aColorStart", 3],
  ["aColorEnd", 3],
  ["aLook", 3],
] as const;
const STRIDE = ATTRIBUTES.reduce((sum, [, size]) => sum + size, 0);

/** One emitter's particles, ready to copy into the geometry. */
interface Block {
  /** Where the emitter is drawn, for ordering it against the others. */
  at: THREE.Vector3;
  data: Float32Array;
}

/** A geometry with room for `count` particles. */
function quads(count: number): {
  geometry: THREE.InstancedBufferGeometry;
  buffer: THREE.InstancedInterleavedBuffer;
} {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
      3,
    ),
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const buffer = new THREE.InstancedInterleavedBuffer(
    new Float32Array(count * STRIDE),
    STRIDE,
  );
  let offset = 0;
  for (const [name, size] of ATTRIBUTES) {
    geometry.setAttribute(
      name,
      new THREE.InterleavedBufferAttribute(buffer, size, offset),
    );
    offset += size;
  }
  geometry.instanceCount = count;
  return { geometry, buffer };
}

export function buildParticleLayer(
  scene: THREE.Scene,
  disposables: { dispose(): void }[],
  surface: Pick<TerrainSurface, "mapToWorldXZ" | "groundHeightAtWorld">,
  /** Which way every particle is carried. See {@link mapWind}. */
  wind: readonly [number, number],
  /** Seconds, moved on by the view. */
  uTime: THREE.IUniform<number>,
  /** The planet's radius on a globe. See globe/bend.ts. */
  radius: THREE.IUniform<number> = FLAT_RADIUS,
): ParticleLayer {
  const atlas = particleAtlas(CELL);
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      uTime,
      uWind: { value: new THREE.Vector2(...wind) },
      uAtlas: { value: atlas },
      uGlobeRadius: radius,
    },
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
  });
  let { geometry, buffer } = quads(0);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "map-particles";
  mesh.renderOrder = ORDER;
  mesh.raycast = () => {};
  // The shader moves the quads, so three.js cannot tell where they are.
  mesh.frustumCulled = false;
  mesh.visible = false;
  scene.add(mesh);
  disposables.push(atlas, material, { dispose: () => geometry.dispose() });

  const color = new THREE.Color();
  const pointBlock = (emitter: PointEmitter): Block => {
    const { count, life, rise, drift, spread, size, opacity } = emitter;
    const [x, z] = surface.mapToWorldXZ(emitter.pos[0], emitter.pos[1]);
    // From the place alone, so an emitter kept in a new list does not jump.
    const random = mulberry32(hashString(emitter.pos.join(" ")));
    const vary = () => 1 + (random() * 2 - 1) * VARIATION;
    const colors = emitter.color.flatMap((c) => color.set(c).toArray());
    const data = new Float32Array(count * STRIDE);
    for (let i = 0; i < count; i++) {
      const angle = random() * Math.PI * 2;
      const out = Math.sqrt(random()) * spread;
      const px = x + Math.cos(angle) * out;
      const pz = z + Math.sin(angle) * out;
      const wide = vary();
      data.set(
        [
          ...[px, surface.groundHeightAtWorld(px, pz), pz],
          ...[(i + random()) / count, life * vary(), rise * vary(), drift],
          ...[size[0] * wide, size[1] * wide, random() * Math.PI * 2],
          ...colors,
          opacity,
          PARTICLE_SPRITES[emitter.sprite],
          emitter.blend === "add" ? 1 : 0,
        ],
        i * STRIDE,
      );
    }
    const ground = new THREE.Vector3(x, surface.groundHeightAtWorld(x, z), z);
    return { at: createBend(radius.value).bend(ground), data };
  };

  let blocks: Block[] = [];
  /** The blocks as the geometry holds them. */
  let order: Block[] = [];
  const write = (next: Block[]) => {
    order = next;
    let offset = 0;
    for (const { data } of order) {
      buffer.array.set(data, offset);
      offset += data.length;
    }
    buffer.needsUpdate = true;
  };
  const sortedFrom = new THREE.Vector3(Number.NaN);

  return {
    object: mesh,
    get count() {
      return geometry.instanceCount;
    },
    setEmitters: (emitters) => {
      blocks = emitters.map(pointBlock);
      // three.js keeps the most instances a geometry can draw from its first
      // draw, so another count needs another geometry.
      geometry.dispose();
      ({ geometry, buffer } = quads(
        emitters.reduce((sum, e) => sum + e.count, 0),
      ));
      mesh.geometry = geometry;
      mesh.visible = geometry.instanceCount > 0;
      write(blocks);
      sortedFrom.setScalar(Number.NaN);
    },
    sortFor: (eye) => {
      if (blocks.length < 2 || eye.equals(sortedFrom)) return;
      sortedFrom.copy(eye);
      const next = blocks
        .map((block) => ({ block, away: block.at.distanceToSquared(eye) }))
        .sort((a, b) => b.away - a.away)
        .map(({ block }) => block);
      if (next.some((block, i) => block !== order[i])) write(next);
    },
  };
}
