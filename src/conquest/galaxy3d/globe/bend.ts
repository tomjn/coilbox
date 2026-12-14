import * as THREE from "three";

/**
 * Bends the flat land map onto one region of a planet.
 *
 * The flat world has Y up, with the sheet centred on the origin. The planet
 * has radius R and its centre is at (0, -R, 0), so the middle of the map stays
 * where it is. This is an azimuthal equidistant projection: distances from the
 * map's centre are kept, and widths across that direction shrink by sin(a) / a
 * at the angle a from the centre. A radius of 0 means flat.
 */

/** The angle the sheet's longer side spans on the planet, in radians. */
export const GLOBE_CAP_ANGLE = Math.PI / 2;

/** The planet's radius in world units, for a sheet with this longer side. */
export function globeRadius(longSide: number): number {
  return longSide / GLOBE_CAP_ANGLE;
}

/**
 * {@link createBend}'s `bend` as a shader function, line for line, so keep the
 * two in step. `world` is a flat world position.
 */
export const GLOBE_BEND_GLSL = /* glsl */ `
uniform float uGlobeRadius;

vec3 globeBend(vec3 world) {
  float radius = uGlobeRadius;
  if (radius == 0.0) return world;
  float r = sqrt(world.x * world.x + world.z * world.z);
  if (r == 0.0) return world;
  float a = r / radius;
  float h = radius + world.y;
  return vec3(sin(a) * h * world.x / r, cos(a) * h - radius, sin(a) * h * world.z / r);
}
`;

/** The bend for a planet of `radius`. Nothing passed in is changed. */
export function createBend(radius: number) {
  return {
    bend(point: THREE.Vector3): THREE.Vector3 {
      if (radius === 0) return point.clone();
      const r = Math.sqrt(point.x * point.x + point.z * point.z);
      if (r === 0) return point.clone();
      const a = r / radius;
      const h = radius + point.y;
      return new THREE.Vector3(
        (Math.sin(a) * h * point.x) / r,
        Math.cos(a) * h - radius,
        (Math.sin(a) * h * point.z) / r,
      );
    },

    /** The flat point that {@link bend} moves to `point`. */
    unbend(point: THREE.Vector3): THREE.Vector3 {
      if (radius === 0) return point.clone();
      const v = new THREE.Vector3(point.x, point.y + radius, point.z);
      const y = v.length() - radius;
      const across = Math.hypot(v.x, v.z);
      if (across === 0) return new THREE.Vector3(0, y, 0);
      const r = Math.atan2(across, v.y) * radius;
      return new THREE.Vector3((v.x / across) * r, y, (v.z / across) * r);
    },

    /**
     * Which way `direction`, at the flat point `point`, points once bent. It
     * turns by the angle the ground under `point` turns by, so lengths and the
     * angles between directions are kept.
     */
    bendDirection(
      point: THREE.Vector3,
      direction: THREE.Vector3,
    ): THREE.Vector3 {
      const r = Math.hypot(point.x, point.z);
      if (radius === 0 || r === 0) return direction.clone();
      const axis = new THREE.Vector3(point.z / r, 0, -point.x / r);
      return direction.clone().applyAxisAngle(axis, r / radius);
    },
  };
}

/**
 * A sphere that holds the bent shape of everything inside `sphere`, for culling
 * an object that keeps its bounds on a globe. Heights above the planet's surface
 * stretch sideways by (R + y) / R, so the radius grows by that at the most.
 */
export function bendSphere(sphere: THREE.Sphere, radius: number): THREE.Sphere {
  if (radius === 0) return sphere.clone();
  const stretch = (radius + sphere.center.y + sphere.radius) / radius;
  return new THREE.Sphere(
    createBend(radius).bend(sphere.center),
    sphere.radius * Math.max(1, stretch),
  );
}

/** three.js's `project_vertex`, with the bend between the world and the view. */
const BENT_PROJECT_VERTEX = /* glsl */ `
vec4 mvPosition = vec4(transformed, 1.0);
#ifdef USE_BATCHING
mvPosition = batchingMatrix * mvPosition;
#endif
#ifdef USE_INSTANCING
mvPosition = instanceMatrix * mvPosition;
#endif
mvPosition = modelMatrix * mvPosition;
mvPosition.xyz = globeBend(mvPosition.xyz);
mvPosition = viewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;
`;

/**
 * `project_vertex` for a mesh that is turned to face the drawing camera, such
 * as a badge. Its own origin is bent, and its vertices keep their offsets from
 * it, so it stays flat and faces the camera.
 */
const RIGID_PROJECT_VERTEX = /* glsl */ `
vec4 mvPosition = vec4(mat3(modelMatrix) * transformed, 1.0);
mvPosition.xyz += globeBend(modelMatrix[3].xyz);
mvPosition = viewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;
`;

/** The line of three.js's sprite shader that places the sprite's centre. */
const SPRITE_CENTRE = "vec4 mvPosition = modelViewMatrix[ 3 ];";
const BENT_SPRITE_CENTRE =
  "vec4 mvPosition = viewMatrix * vec4( globeBend( modelMatrix[ 3 ].xyz ), 1.0 );";

/** A radius that draws flat, for a layer built with no planet to bend onto. */
export const FLAT_RADIUS: THREE.IUniform<number> = Object.freeze({ value: 0 });

const bent = new WeakSet<THREE.Material>();

/**
 * Draw a built-in three.js material through the bend. `radius` is shared, so
 * one assignment to its value changes every material given it. A
 * `ShaderMaterial` calls {@link GLOBE_BEND_GLSL} itself instead.
 *
 * `applyTerrainShader` assigns `onBeforeCompile` without calling the one
 * already there, so the bend is held in accessors: a hook assigned later runs
 * inside it, and the order of the two does not matter.
 *
 * A sprite is always bent at its centre. With `rigid`, a mesh is too: give it
 * for a mesh that is turned to face the camera.
 */
export function bendMaterial(
  material: THREE.Material,
  radius: THREE.IUniform<number>,
  rigid = false,
): void {
  if (bent.has(material)) return;
  bent.add(material);

  let hook = material.onBeforeCompile;
  const compile: THREE.Material["onBeforeCompile"] = (shader, renderer) => {
    hook.call(material, shader, renderer);
    shader.uniforms.uGlobeRadius = radius;
    shader.vertexShader = `${GLOBE_BEND_GLSL}${shader.vertexShader
      .replace(
        "#include <project_vertex>",
        rigid ? RIGID_PROJECT_VERTEX : BENT_PROJECT_VERTEX,
      )
      .replace(SPRITE_CENTRE, BENT_SPRITE_CENTRE)}`;
  };
  Object.defineProperty(material, "onBeforeCompile", {
    get: () => compile,
    set: (next: THREE.Material["onBeforeCompile"]) => {
      hook = next;
    },
  });

  let key = material.customProgramCacheKey;
  // three.js's own key is the source of `onBeforeCompile`, which is now the
  // same for every bent material, so read the inner hook's source instead.
  const cacheKey = () =>
    `globe:${rigid ? "rigid:" : ""}${
      key === THREE.Material.prototype.customProgramCacheKey
        ? hook.toString()
        : key.call(material)
    }`;
  Object.defineProperty(material, "customProgramCacheKey", {
    get: () => cacheKey,
    set: (next: THREE.Material["customProgramCacheKey"]) => {
      key = next;
    },
  });
}

/**
 * Bend everything drawn by `object` and its children, and on a globe stop
 * three.js culling them: it culls by their flat bounds. A `ShaderMaterial` is
 * left alone apart from that, since it bends itself. `rigid` is as for
 * {@link bendMaterial}.
 */
export function bendObject(
  object: THREE.Object3D,
  radius: THREE.IUniform<number>,
  rigid = false,
): void {
  object.traverse((child) => {
    const { material } = child as THREE.Mesh;
    if (!material) return;
    for (const each of Array.isArray(material) ? material : [material]) {
      if (!(each instanceof THREE.ShaderMaterial))
        bendMaterial(each, radius, rigid);
    }
    if (radius.value !== 0) child.frustumCulled = false;
  });
}
