import * as THREE from "three";
import { hashString, mulberry32 } from "../rng";
import { createBend, FLAT_RADIUS, GLOBE_BEND_GLSL } from "./globe/bend";
import { particleGround } from "./particleGround";
import { GALAXY_MIN_DISTANCE, type TerrainSurface } from "./terrain";
import type { TerrainExtension } from "./terrainMesh";
import { PARTICLE_CELLS, PARTICLE_SPRITES, particleAtlas } from "./textures";

/**
 * The particles over a terrain map, which its fire, smoke and weather are
 * drawn with. It takes a list of emitters and draws nothing without one.
 *
 * Every particle is a quad, in one instanced draw. It is turned to face the
 * camera unless its emitter lays it along the wind or flat over the ground.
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
  /**
   * Which side of the shore its particles are seen on. Those kept to the land
   * are gone before the shore, and those kept to the sea reach a little past
   * it. Both sides without this, and on a map with no shore all of it is land.
   * `low` is for a map with no shore. Its particles thin out where the ground
   * rises to them, wherever that is.
   */
  keepTo?: "land" | "sea" | "low";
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
  /**
   * Lays each particle flat, this far over the ground its emitter stands on,
   * in place of turning it to the camera. For a wide patch, which would cut
   * into the ground if it faced a tilted camera. One that keeps to the sea
   * thins out where the ground rises to meet it.
   */
  flat?: number;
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
  /**
   * Draws each particle as a streak along the wind, this many times longer than
   * it is wide. It follows the ground if the box does.
   */
  streak?: number;
  /** Stands the box on the ground, up hill and down, and not on sea level. */
  low?: boolean;
  /**
   * Shows the particles only where a gust is. This is about how long and how
   * wide a gust is, and the gap to the next is of the same order. Gusts move
   * with the wind at `drift`, and are at the same places for every emitter with
   * the same gusts and drift.
   */
  gusts?: readonly [number, number];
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

/**
 * What {@link EmitterLook.keepTo} is to the shader: the side the shore's sign is
 * on, or -2 to go by the ground alone.
 */
const SIDES = { land: 1, sea: -1, low: -2 } as const;

/** The fade of an emitter with none, further off than any camera goes. */
const NO_FADE = [1e6, 2e6] as const;

/** Both shaders read the ground. See particleGround.ts. */
const GROUND_GLSL = /* glsl */ `
uniform sampler2D uGround;
uniform vec4 uGroundRect;

vec2 groundAt(vec2 at) {
  return texture2D(uGround, (at - uGroundRect.xy) / uGroundRect.zw).xy;
}
`;

const VERTEX = /* glsl */ `
${GLOBE_BEND_GLSL}
${GROUND_GLSL}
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
// 0 to face the camera, how many times longer than wide to lie along the wind,
// or -1 to lie flat. Then 1 to follow the ground, and the side of the shore it
// keeps to: 1 for land, -1 for sea, -2 for low ground, or 0.
attribute vec3 aLie;
// A gust's length and width, or 0 for none, and how far it moves in a second.
attribute vec3 aGust;
varying vec4 vColor;
varying vec2 vUv;
varying float vAdd;
// Where this corner is on the flat map, and the side of the shore it keeps to.
varying vec4 vPlace;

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

// Where the particle's middle is on the flat map, "age" of the way through its
// life.
vec3 particlePlace(float age, float zoom) {
  vec3 world = aStart;
  if (aBox.x > 0.0) {
    world = boxCorner() + inBox();
  } else {
    world.y += aMotion.z * age * zoom;
    world.xz += uWind * aMotion.w * age * age * zoom;
  }
  return world;
}

// The height of the ground a particle follows.
float groundUnder(vec3 place) {
  return aLie.y > 0.0 ? groundAt(place.xz).x : 0.0;
}

// A place on the flat map as the camera sees it. Up is bent with the rest, so
// on a globe it is away from the centre.
vec3 inView(vec3 place) {
  place.y += groundUnder(place);
  return (viewMatrix * vec4(globeBend((modelMatrix * vec4(place, 1.0)).xyz), 1.0)).xyz;
}

// Noise from 0 to 1, a cell to a unit.
float corner(vec2 cell) {
  return fract(sin(dot(mod(cell, 289.0), vec2(127.1, 311.7))) * 43758.5453);
}
float noise(vec2 at) {
  vec2 cell = floor(at);
  vec2 in01 = smoothstep(0.0, 1.0, at - cell);
  return mix(
    mix(corner(cell), corner(cell + vec2(1.0, 0.0)), in01.x),
    mix(corner(cell + vec2(0.0, 1.0)), corner(cell + vec2(1.0, 1.0)), in01.x),
    in01.y);
}

// How strong the gust at a place on the flat map is, 0 between gusts.
float gustAt(vec2 place) {
  vec2 at = vec2(dot(place, uWind) - aGust.z * uTime, dot(place, vec2(-uWind.y, uWind.x)));
  return smoothstep(0.55, 0.75, noise(at / aGust.xy));
}

// An air particle fades out at the box's sides and top, where it wraps, and
// close to the camera, where one would cover the map. One low over the ground
// only comes near the camera where the ground does, so it shows from nearer.
float airFade(float depth) {
  vec3 at = inBox();
  float side = length(at.xz / aBox.x - 0.5);
  return (1.0 - smoothstep(0.35, 0.5, side))
    * (1.0 - smoothstep(0.8, 1.0, at.y / aBox.y))
    * (aLie.y > 0.0
      ? smoothstep(0.1, 0.3, depth / uDistance)
      : smoothstep(0.25, 0.6, depth / uDistance));
}

void main() {
  float age = fract(uTime / aMotion.y + aMotion.x);
  float zoom = pow(uDistance / ${GALAXY_MIN_DISTANCE.toFixed(1)}, aZoom);
  vec3 place = particlePlace(age, zoom);
  float halfSize = 0.5 * mix(aSize.x, aSize.y, age) * zoom;
  float c = cos(aSize.z);
  float s = sin(aSize.z);
  vec2 turned = mat2(c, s, -s, c) * position.xy * halfSize;
  float middle = inView(place).z;
  vec4 view = vec4(0.0, 0.0, 0.0, 1.0);
  if (aLie.x > 0.0) {
    // Each end stands on its own ground, and the width is across the line
    // between them as it is seen, so a streak is as wide from any side. It is
    // raised over ground that swells between its ends, which would cut it.
    vec3 reach = vec3(uWind.x, 0.0, uWind.y) * halfSize * aLie.x;
    place.y += max(0.0, groundUnder(place) - 0.5 * (groundUnder(place - reach) + groundUnder(place + reach)));
    vec3 tail = inView(place - reach);
    vec3 head = inView(place + reach);
    view.xyz = position.x < 0.0 ? tail : head;
    view.xyz += normalize(cross(head - tail, view.xyz)) * position.y * halfSize;
    place += reach * position.x;
  } else if (aLie.x < 0.0) {
    // North is up the quad, so its face is to the sky.
    place.xz += vec2(turned.x, -turned.y);
    view.xyz = inView(place);
  } else {
    view.xyz = inView(place);
    view.xy += turned;
  }
  gl_Position = projectionMatrix * view;
  vPlace = vec4(place, aLie.z);

  // The quad is flat, and the ground would cut a straight line across one that
  // stands on it. Its depth is taken from half its width or more nearer the
  // camera, and never more than half the way there. One that lies flat does not
  // stand in the ground, and would show through the hills before it.
  // A streak can still graze the ground anywhere along it, so it goes by a tenth
  // of its length.
  float front = aLie.x < 0.0 ? aFront : max(halfSize * max(1.0, 0.1 * aLie.x), aFront);
  vec4 nearer = projectionMatrix * vec4(view.xy, min(view.z + front, view.z * 0.5), 1.0);
  gl_Position.z = nearer.z / nearer.w * gl_Position.w;

  float fade = aBox.x > 0.0
    ? airFade(-middle) * (aGust.x > 0.0 ? gustAt(place.xz) : 1.0)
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
${GROUND_GLSL}
uniform sampler2D uAtlas;
varying vec4 vColor;
varying vec2 vUv;
varying float vAdd;
varying vec4 vPlace;

// Thins a particle out towards the shore it keeps to one side of. One over land
// is gone before the shore, because a low camera sees it against what is behind
// it, and near the shore that is the sea. One over the sea reaches a little
// past the shore, and thins out where the ground rises to it. One over low
// ground only does the last.
float shoreFade() {
  vec2 ground = groundAt(vPlace.xz);
  if (vPlace.w > 0.0) return smoothstep(1.0, 6.0, ground.y);
  float clear = smoothstep(0.0, 1.0, vPlace.y - ground.x);
  return vPlace.w < -1.5 ? clear : clear * smoothstep(-3.0, 1.0, -ground.y);
}

void main() {
  gl_FragColor = texture2D(uAtlas, vUv) * vColor;
  if (vPlace.w != 0.0) gl_FragColor.a *= shoreFade();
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
  ["aLie", 3],
  ["aGust", 3],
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
  surface: TerrainSurface,
  /** Which way every particle is carried. See {@link mapWind}. */
  wind: readonly [number, number],
  /** Seconds, moved on by the view. */
  uTime: THREE.IUniform<number>,
  /** The planet's radius on a globe. See globe/bend.ts. */
  radius: THREE.IUniform<number> = FLAT_RADIUS,
  /** The land past the map's edge, and its shore. */
  extension?: Pick<TerrainExtension, "heights" | "margin" | "shore">,
): ParticleLayer {
  const atlas = particleAtlas(CELL);
  const uAim = { value: new THREE.Vector3() };
  const uDistance = { value: 1 };
  const uGround: THREE.IUniform<THREE.Texture | null> = { value: null };
  const uGroundRect = { value: new THREE.Vector4(0, 0, 1, 1) };
  /** Most maps have nothing that reads the ground, so it waits until one does. */
  const readGround = () => {
    if (uGround.value) return;
    const { texture, rect } = particleGround(surface, extension);
    uGround.value = texture;
    uGroundRect.value.copy(rect);
    disposables.push(texture);
  };
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      uTime,
      uWind: { value: new THREE.Vector2(...wind) },
      uAim,
      uDistance,
      uAtlas: { value: atlas },
      uGround,
      uGroundRect,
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
  const look = (emitter: ParticleEmitter) => {
    const point = emitter.kind === "point" ? emitter : undefined;
    const air = emitter.kind === "air" ? emitter : undefined;
    return [
      emitter.opacity,
      PARTICLE_SPRITES[emitter.sprite],
      emitter.blend === "add" ? 1 : 0,
      ...(air?.box ?? [0, 0]),
      ...(emitter.fade ?? NO_FADE),
      point?.zoom ?? 0,
      point?.front ?? 0,
      point?.flicker ?? 0,
      point?.flat !== undefined ? -1 : (air?.streak ?? 0),
      air?.low ? 1 : 0,
      emitter.keepTo ? SIDES[emitter.keepTo] : 0,
      ...(air?.gusts ? [...air.gusts, air.drift] : [0, 0, 0]),
    ];
  };
  const pointBlock = (emitter: PointEmitter): Block => {
    const { count, life, rise, drift, spread, size } = emitter;
    const [x, z] = surface.mapToWorldXZ(emitter.pos[0], emitter.pos[1]);
    // From the place alone, so an emitter kept in a new list does not jump.
    const random = mulberry32(hashString(emitter.pos.join(" ")));
    const vary = () => 1 + (random() * 2 - 1) * VARIATION;
    const colors = emitter.color.flatMap((c) => color.set(c).toArray());
    const looks = look(emitter);
    const lift = emitter.flat ?? 0;
    const data = new Float32Array(count * STRIDE);
    for (let i = 0; i < count; i++) {
      const angle = random() * Math.PI * 2;
      const out = Math.sqrt(random()) * spread;
      const px = x + Math.cos(angle) * out;
      const pz = z + Math.sin(angle) * out;
      const wide = vary();
      data.set(
        [
          ...[px, surface.groundHeightAtWorld(px, pz) + lift, pz],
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
    const looks = look(emitter);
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
      if (emitters.some((e) => e.keepTo || (e.kind === "air" && e.low)))
        readGround();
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
