import * as THREE from "three";
import { hashString, mulberry32 } from "../rng";
import { createBend, FLAT_RADIUS, GLOBE_BEND_GLSL } from "./globe/bend";
import { GALAXY_MIN_DISTANCE, type TerrainSurface } from "./terrain";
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

/** What every kind of emitter has. */
interface EmitterLook {
  sprite: keyof typeof PARTICLE_SPRITES;
  /** `add` brightens what is behind it, for flame. `alpha` covers it. */
  blend: "add" | "alpha";
  /** How many particles are in the air at once. */
  count: number;
  /** 0 to 1, at a particle's most solid. */
  opacity: number;
  /**
   * The camera's distances from what it looks at between which the emitter
   * fades away as the camera pulls back. It shows from anywhere without this.
   */
  fade?: readonly [number, number];
}

/**
 * Particles that leave one place on the ground and rise. Lengths are in world
 * units, and pairs run from a particle's first moment to its last. Each fades
 * in and out over its life.
 */
export interface PointEmitter extends EmitterLook {
  kind: "point";
  /** Where it stands, in map units, as a node's `pos`. */
  pos: readonly [number, number];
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
  /**
   * How much the emitter grows as the camera pulls back, so it can be seen
   * from far off: its height, drift and particles go up as the camera's
   * distance to this power. 0, the default, keeps them the size they are in
   * the world, and 1 would keep them the same size on screen. Every length
   * here is as seen from {@link GALAXY_MIN_DISTANCE}.
   */
  zoom?: number;
  /**
   * How much nearer the camera a particle is taken to be when the scene might
   * hide it, for an emitter that stands inside a building which would cut its
   * particles off along a line. Half a particle's width is the least, and the
   * default.
   */
  front?: number;
  /**
   * How far a particle's brightness drops as it flickers, from 0 to 1. Each
   * flickers out of step with the rest. 0, the default, is steady.
   */
  flicker?: number;
}

/**
 * Particles that fill the air round the point the camera looks at, for
 * weather. They stay where they are in the world as the camera pans, and one
 * that leaves the box on one side comes back in on the other. Lengths are in
 * world units. The camera should stand inside the box or close to it, so a view
 * from further off wants a bigger box.
 *
 * The box is on the flat map, and on a globe it is bent with the ground under
 * it. It follows the planet's curve, and its particles fall to the ground.
 */
export interface AirEmitter extends EmitterLook {
  kind: "air";
  /** How wide the box is each way, and how far it reaches above sea level. */
  box: readonly [number, number];
  /** How far a particle falls in a second. */
  fall: number;
  /** How far the wind carries a particle in a second. */
  drift: number;
  /** The narrowest particle and the widest. */
  size: readonly [number, number];
  color: THREE.ColorRepresentation;
}

export type ParticleEmitter = PointEmitter | AirEmitter;

export interface ParticleLayer {
  /** The one mesh, for drawing the particles apart from the rest of the map. */
  readonly object: THREE.Mesh;
  /** How many particles it draws. */
  readonly count: number;
  /**
   * Draw these emitters in place of the last ones. The caller asks for the
   * frame that shows them. An emitter that was already there carries on from
   * where it was. Emitters at one place draw in the order given, and air
   * emitters over the rest.
   */
  setEmitters: (emitters: readonly ParticleEmitter[]) => void;
  /**
   * Order the emitters far to near from `eye`, the drawing camera's position,
   * so a column draws over the one behind it. Called before each draw, and
   * does nothing until the camera or the emitters change.
   */
  sortFor: (eye: THREE.Vector3) => void;
  /**
   * Fill the air round `aim`, the point on the flat map the camera looks at
   * from `distance` away, and fade each emitter for that distance. Called
   * before each draw. The mesh is hidden once every emitter has faded away.
   */
  follow: (aim: THREE.Vector3, distance: number) => void;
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

/** The fade of an emitter with none, further off than any camera goes. */
const NO_FADE = [1e6, 2e6] as const;

const VERTEX = /* glsl */ `
${GLOBE_BEND_GLSL}
uniform float uTime;
uniform vec2 uWind;
// The point the camera looks at, on the flat map, and how far off it is.
uniform vec3 uAim;
uniform float uDistance;
attribute vec3 aStart;
// Phase from 0 to 1, life in seconds, climb, and distance along the wind. In
// the air the last two are for each second.
attribute vec4 aMotion;
// The width and height of the box of air it is in, or 0 for a point emitter.
attribute vec2 aBox;
attribute vec2 aFade;
// The power of the camera's distance it grows by.
attribute float aZoom;
attribute float aFront;
attribute float aFlicker;
// Width at the start and at the end, and the angle it is turned to.
attribute vec3 aSize;
attribute vec3 aColorStart;
attribute vec3 aColorEnd;
// Opacity, cell of the atlas, and 1 to add light or 0 to cover.
attribute vec3 aLook;
varying vec4 vColor;
varying vec2 vUv;
varying float vAdd;

// The corner of the box, which stands on sea level round the aim.
vec3 boxCorner() {
  return vec3(uAim.x - 0.5 * aBox.x, 0.0, uAim.z - 0.5 * aBox.x);
}

// Where an air particle is in its box, wrapped back in at the sides.
vec3 inBox() {
  vec3 world = aStart;
  world.y += aMotion.z * uTime;
  world.xz += uWind * aMotion.w * uTime;
  return mod(world - boxCorner(), aBox.xyx);
}

// Where the particle's middle is in the world, "age" of the way through its
// life. Up is bent with the rest, so on a globe it is away from the centre.
vec3 particleWorld(float age, float zoom) {
  vec3 world = aStart;
  if (aBox.x > 0.0) {
    world = boxCorner() + inBox();
  } else {
    world.y += aMotion.z * age * zoom;
    world.xz += uWind * aMotion.w * age * age * zoom;
  }
  return globeBend((modelMatrix * vec4(world, 1.0)).xyz);
}

// An air particle fades out at the box's sides and top, where it wraps, and
// close to the camera, where one would cover the map.
float airFade(float depth) {
  vec3 at = inBox();
  float side = length(at.xz / aBox.x - 0.5);
  return (1.0 - smoothstep(0.35, 0.5, side))
    * (1.0 - smoothstep(0.8, 1.0, at.y / aBox.y))
    * smoothstep(0.25, 0.6, depth / uDistance);
}

void main() {
  float age = fract(uTime / aMotion.y + aMotion.x);
  float zoom = pow(uDistance / ${GALAXY_MIN_DISTANCE.toFixed(1)}, aZoom);
  vec4 view = viewMatrix * vec4(particleWorld(age, zoom), 1.0);
  float halfSize = 0.5 * mix(aSize.x, aSize.y, age) * zoom;
  float c = cos(aSize.z);
  float s = sin(aSize.z);
  view.xy += mat2(c, s, -s, c) * position.xy * halfSize;
  gl_Position = projectionMatrix * view;

  // The quad is flat, and the ground would cut a straight line across one that
  // stands on it. Its depth is taken from half its width or more nearer the
  // camera, and never more than half the way there.
  float front = max(halfSize, aFront);
  vec4 nearer = projectionMatrix * vec4(view.xy, min(view.z + front, view.z * 0.5), 1.0);
  gl_Position.z = nearer.z / nearer.w * gl_Position.w;

  float fade = aBox.x > 0.0
    ? airFade(-view.z)
    : smoothstep(0.0, 0.15, age) * (1.0 - smoothstep(0.5, 1.0, age));
  fade *= 1.0 - smoothstep(aFade.x, aFade.y, uDistance);
  // Two waves whose rates share no beat, so no flicker repeats to the eye.
  float beat = aMotion.x * 97.0;
  fade *= 1.0 - aFlicker * (0.5 + 0.25 * sin(uTime * 17.0 + beat) + 0.25 * sin(uTime * 29.0 + beat * 1.7));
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
  ["aBox", 2],
  ["aFade", 2],
  ["aZoom", 1],
  ["aFront", 1],
  ["aFlicker", 1],
] as const;
const STRIDE = ATTRIBUTES.reduce((sum, [, size]) => sum + size, 0);

/** One point emitter's particles, ready to copy into the geometry. */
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
  const uAim = { value: new THREE.Vector3() };
  const uDistance = { value: 1 };
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      uTime,
      uWind: { value: new THREE.Vector2(...wind) },
      uAim,
      uDistance,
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
  /** The attributes from `aLook` on, which an emitter's particles share. */
  const look = (
    emitter: ParticleEmitter,
    box: readonly [number, number],
    zoom = 0,
    front = 0,
    flicker = 0,
  ) => [
    emitter.opacity,
    PARTICLE_SPRITES[emitter.sprite],
    emitter.blend === "add" ? 1 : 0,
    ...box,
    ...(emitter.fade ?? NO_FADE),
    zoom,
    front,
    flicker,
  ];
  const pointBlock = (emitter: PointEmitter): Block => {
    const { count, life, rise, drift, spread, size } = emitter;
    const [x, z] = surface.mapToWorldXZ(emitter.pos[0], emitter.pos[1]);
    // From the place alone, so an emitter kept in a new list does not jump.
    const random = mulberry32(hashString(emitter.pos.join(" ")));
    const vary = () => 1 + (random() * 2 - 1) * VARIATION;
    const colors = emitter.color.flatMap((c) => color.set(c).toArray());
    const { zoom, front, flicker } = emitter;
    const looks = look(emitter, [0, 0], zoom, front, flicker);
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
          ...looks,
        ],
        i * STRIDE,
      );
    }
    const ground = new THREE.Vector3(x, surface.groundHeightAtWorld(x, z), z);
    return { at: createBend(radius.value).bend(ground), data };
  };
  const airData = (emitter: AirEmitter): Float32Array => {
    const { count, box, fall, drift, size } = emitter;
    const [width, height] = box;
    // From the emitter alone, so weather kept in a new list does not jump.
    const random = mulberry32(hashString(JSON.stringify(emitter)));
    const vary = () => 1 + (random() * 2 - 1) * VARIATION;
    const rgb = color.set(emitter.color).toArray();
    const looks = look(emitter, box);
    const data = new Float32Array(count * STRIDE);
    for (let i = 0; i < count; i++) {
      const wide = size[0] + (size[1] - size[0]) * random();
      data.set(
        [
          ...[random() * width, random() * height, random() * width],
          ...[0, 1, -fall * vary(), drift * vary()],
          ...[wide, wide, random() * Math.PI * 2],
          ...rgb,
          ...rgb,
          ...looks,
        ],
        i * STRIDE,
      );
    }
    return data;
  };

  /** The distance by which every emitter has faded away. */
  let goneBy = 0;
  const showOrHide = () => {
    mesh.visible = geometry.instanceCount > 0 && uDistance.value < goneBy;
  };

  let blocks: Block[] = [];
  let air: Float32Array[] = [];
  /** The blocks as the geometry holds them, with the air after them. */
  let order: Block[] = [];
  const write = (next: Block[]) => {
    order = next;
    let offset = 0;
    for (const data of [...order.map((block) => block.data), ...air]) {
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
      blocks = emitters.filter((e) => e.kind === "point").map(pointBlock);
      air = emitters.filter((e) => e.kind === "air").map(airData);
      goneBy = Math.max(0, ...emitters.map((e) => (e.fade ?? NO_FADE)[1]));
      // three.js keeps the most instances a geometry can draw from its first
      // draw, so another count needs another geometry.
      geometry.dispose();
      ({ geometry, buffer } = quads(
        emitters.reduce((sum, e) => sum + e.count, 0),
      ));
      mesh.geometry = geometry;
      showOrHide();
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
    follow: (aim, distance) => {
      uAim.value.copy(aim);
      uDistance.value = distance;
      showOrHide();
    },
  };
}
