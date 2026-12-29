/**
 * A density field drawn on the 3D map, as a texture lying on the terrain
 * (issue #1151).
 *
 * Every other layer on the map is objects: a ring, a post, a sheet cut to a
 * zone. A heatmap is a field, so it is one texture over the whole ground.
 *
 * It does not project anything itself. The terrain is a flat plane whose
 * material lifts each vertex by a height texture, and this layer draws a
 * second mesh over the same plane, lifted by the same texture with the same
 * scale and bias. The two surfaces are the same surface, so the field stays
 * registered to the ground however the camera moves, and a polygon offset
 * decides which of the two is in front. A terrain with a fine grid (`fineGrid.ts`)
 * has a third and a fourth like them.
 *
 * Where a field's cell lands is decided by the terrain's own UVs: `u` runs
 * west to east and `v` runs south to north. `paintHeatField` is asked for its
 * rows south first to match. `heatmapLayer.test.ts` checks the corners with
 * numbers, because a mirrored picture looks as plausible as a right one.
 *
 * The field and its colours are `heatField.ts` and `heatRamp.ts`.
 */

import * as THREE from "three";

import { FINE_GRID_FRAGMENT, FINE_GRID_VERTEX } from "./fineGrid";
import type { HeatField } from "./heatField";
import { type HeatPaintOptions, paintHeatField } from "./heatRamp";
import type { MapScene3D } from "./mapScene";

/** What the layer is drawn under, so it can be found and removed as one thing. */
export const HEATMAP_ROOT_NAME = "map-heatmap";

const VERTEX = /* glsl */ `
uniform sampler2D relief;
uniform float reliefScale;
uniform float reliefBias;
uniform bool hasRelief;
uniform float waterLevel;
varying vec2 vHeatUv;
#ifdef FINE_GRID
${FINE_GRID_VERTEX}
uniform vec2 planeSize;
varying float vFine;
#endif
void main() {
  vHeatUv = uv;
  vec3 lifted = position;
  vec2 reliefAt = uv;
#ifdef FINE_GRID
  vFine = fineGrid;
  if ( fineGrid > 0.5 ) {
    vHeatUv = onFineGrid( mix( fineRect.xy, fineRect.zw, uv ) );
    lifted.xz = vec2( vHeatUv.x - 0.5, 0.5 - vHeatUv.y ) * planeSize;
  }
  reliefAt = vHeatUv * reliefUv.xy + reliefUv.zw;
#endif
  if ( hasRelief ) lifted.y += texture2D( relief, reliefAt ).x * reliefScale + reliefBias;
  lifted.y = max( lifted.y, waterLevel );
  gl_Position = projectionMatrix * modelViewMatrix * vec4( lifted, 1.0 );
}`;

const FRAGMENT = /* glsl */ `
uniform sampler2D heat;
varying vec2 vHeatUv;
#ifdef FINE_GRID
${FINE_GRID_FRAGMENT}
varying float vFine;
#endif
void main() {
  gl_FragColor = texture2D( heat, vHeatUv );
#ifdef FINE_GRID
  float shown = outsideFineGrid( vHeatUv );
  if ( vFine < 0.5 ) gl_FragColor.a *= shown;
#endif
  #include <colorspace_fragment>
}`;

/** Below any ground, so that nothing is lifted to it. */
const NO_WATER = -1e9;

export interface HeatmapLayerOptions {
  /**
   * Lie on the water where the ground is under it and the water is shown. The
   * water covers what lies on its bed, however clear it is.
   */
  onWater?: boolean;
}

export interface HeatmapLayer {
  root: THREE.Group;
  /**
   * Draw this field, replacing whatever was drawn before. Null, or a field
   * with nothing in it, draws nothing and holds no texture.
   */
  draw: (field: HeatField | null, options?: HeatPaintOptions) => void;
  /**
   * Draw a picture that is already coloured, replacing whatever was drawn
   * before, for a layer with colours of its own. `rgba` is straight alpha, one
   * pixel a cell, the south row first as `paintHeatField` writes them with
   * `southFirst`. Null draws nothing.
   */
  drawPixels: (
    rgba: Uint8ClampedArray | null,
    width: number,
    height: number,
  ) => void;
  dispose: () => void;
}

/**
 * The plane a flat scene's field is drawn on, when there is no terrain to
 * share. Built the way the preview builds its own: flat in XZ, north at
 * negative z.
 */
function flatPlane(handle: MapScene3D): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(
    handle.planeWidth,
    handle.planeDepth,
  );
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

/**
 * Keep a drape's relief uniforms on the terrain's. A new height range gives the
 * terrain a new relief without handing the scene over again, so they are read
 * back before each frame.
 */
export function followRelief(
  mesh: THREE.Mesh,
  material: THREE.ShaderMaterial,
  terrain: MapScene3D["terrain"],
) {
  if (!terrain) return;
  mesh.onBeforeRender = () => {
    const { displacementMap, displacementScale, displacementBias } =
      terrain.material;
    material.uniforms.relief.value = displacementMap;
    material.uniforms.reliefScale.value = displacementScale;
    material.uniforms.reliefBias.value = displacementBias;
    material.uniforms.hasRelief.value = displacementMap !== null;
    material.uniformsNeedUpdate = true;
  };
}

export function createHeatmapLayer(
  handle: MapScene3D,
  { onWater = false }: HeatmapLayerOptions = {},
): HeatmapLayer {
  const root = new THREE.Group();
  root.name = HEATMAP_ROOT_NAME;
  handle.scene.add(root);

  const terrain = handle.terrain;
  const reliefMap = terrain?.material.displacementMap ?? null;
  // The terrain's geometry belongs to the preview. Only a plane made here is
  // this layer's to free.
  const ownGeometry = terrain ? null : flatPlane(handle);
  const geometry = terrain ? terrain.geometry : ownGeometry;
  const { fineGrid } = handle;
  const water = onWater ? handle.water : undefined;

  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      heat: { value: null },
      relief: { value: reliefMap },
      reliefScale: { value: terrain?.material.displacementScale ?? 0 },
      reliefBias: { value: terrain?.material.displacementBias ?? 0 },
      hasRelief: { value: reliefMap !== null },
      waterLevel: { value: NO_WATER },
      ...fineGrid?.uniforms,
      ...(fineGrid && {
        planeSize: {
          value: new THREE.Vector2(handle.planeWidth, handle.planeDepth),
        },
      }),
    },
    defines: fineGrid ? { FINE_GRID: "" } : {},
    transparent: true,
    depthWrite: false,
    // Drawn on the terrain's own surface, so without this the two would fight
    // over every pixel.
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const drape = (on: THREE.BufferGeometry) => {
    const mesh = new THREE.Mesh(on, material);
    mesh.renderOrder = 2;
    mesh.visible = false;
    // The bounds of either grid are not where the shader puts it.
    if (fineGrid) mesh.frustumCulled = false;
    followRelief(mesh, material, terrain);
    if (water) {
      const follow = mesh.onBeforeRender;
      mesh.onBeforeRender = (...args) => {
        follow.apply(mesh, args);
        material.uniforms.waterLevel.value = water.visible
          ? water.position.y
          : NO_WATER;
        material.uniformsNeedUpdate = true;
      };
    }
    root.add(mesh);
    return mesh;
  };
  const meshes = [drape(geometry as THREE.BufferGeometry)];
  if (fineGrid?.mesh) meshes.push(drape(fineGrid.mesh.geometry));
  const show = (on: boolean) => {
    for (const mesh of meshes) mesh.visible = on;
  };

  let texture: THREE.DataTexture | null = null;
  const dropTexture = () => {
    texture?.dispose();
    texture = null;
    material.uniforms.heat.value = null;
  };

  const drawPixels = (
    rgba: Uint8ClampedArray | null,
    width: number,
    height: number,
  ) => {
    dropTexture();
    if (!rgba) {
      show(false);
      handle.render();
      return;
    }
    texture = new THREE.DataTexture(
      rgba,
      width,
      height,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    material.uniforms.heat.value = texture;
    show(true);
    handle.render();
  };

  return {
    root,
    draw: (field, options) => {
      if (!field || field.peak <= 0) {
        drawPixels(null, 0, 0);
        return;
      }
      drawPixels(
        paintHeatField(field, { ...options, southFirst: true }),
        field.width,
        field.height,
      );
    },
    drawPixels,
    dispose: () => {
      dropTexture();
      material.dispose();
      ownGeometry?.dispose();
      root.clear();
      root.removeFromParent();
    },
  };
}
