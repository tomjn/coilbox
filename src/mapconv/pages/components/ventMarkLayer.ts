/**
 * The vent mark on the Compile page's 3D view (issue #6087): the picture
 * Compile will stamp on the texture, drawn where each geothermal vent is.
 *
 * Each patch is cut from the terrain's own grid, the same corners split into
 * the same triangles and lifted by the same relief as `heatmapLayer.ts` lifts
 * its drape, so it lies on the ground without dipping into it. The shader
 * leaves out what falls outside the picture.
 */

import * as THREE from "three";

import { followRelief } from "@/lib/heatmapLayer";
import type { MapScene3D } from "@/lib/mapScene";
import type { MapPoint } from "../../mapDoc";

/** What the patches are drawn under, so they can be found as one thing. */
export const VENT_MARK_ROOT_NAME = "map-vent-marks";

/** The picked picture, as `mc_read_vent_mark` answers it. */
export interface VentPicture {
  /** The picture's own size: the ground it covers, in elmos. */
  width: number;
  height: number;
  /** The size of `rgba`, smaller than the picture for a very large one. */
  columns: number;
  rows: number;
  /** Premultiplied, the top row first. */
  rgba: Uint8Array;
}

export interface VentMarkLayer {
  /** Draw the picture at each of `vents`, replacing what was drawn before. A
   *  null picture draws nothing. */
  draw: (picture: VentPicture | null, vents: readonly MapPoint[]) => void;
  dispose: () => void;
}

const VERTEX = /* glsl */ `
uniform sampler2D relief;
uniform float reliefScale;
uniform float reliefBias;
uniform bool hasRelief;
attribute vec2 markUv;
varying vec2 vMarkUv;
void main() {
  vMarkUv = markUv;
  vec3 lifted = position;
  if ( hasRelief ) lifted.y += texture2D( relief, uv ).x * reliefScale + reliefBias;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( lifted, 1.0 );
}`;

const FRAGMENT = /* glsl */ `
uniform sampler2D mark;
varying vec2 vMarkUv;
void main() {
  if ( vMarkUv != clamp( vMarkUv, 0.0, 1.0 ) ) discard;
  gl_FragColor = texture2D( mark, vMarkUv );
  #include <colorspace_fragment>
}`;

export function createVentMarkLayer({
  handle,
  worldWidth,
  worldHeight,
}: {
  handle: MapScene3D;
  /** The map's size in elmos. */
  worldWidth: number;
  worldHeight: number;
}): VentMarkLayer {
  const root = new THREE.Group();
  root.name = VENT_MARK_ROOT_NAME;

  const terrain = handle.terrain;
  const grid = (terrain?.geometry as THREE.PlaneGeometry | undefined)
    ?.parameters;
  const columns = grid?.widthSegments ?? 1;
  const rows = grid?.heightSegments ?? 1;

  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      mark: { value: null },
      relief: { value: terrain?.material.displacementMap ?? null },
      reliefScale: { value: terrain?.material.displacementScale ?? 0 },
      reliefBias: { value: terrain?.material.displacementBias ?? 0 },
      hasRelief: { value: !!terrain?.material.displacementMap },
    },
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    // In front of the terrain and behind the data layers drawn over it.
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  let texture: THREE.DataTexture | null = null;
  const clear = () => {
    for (const patch of root.children) (patch as THREE.Mesh).geometry.dispose();
    root.clear();
    texture?.dispose();
    texture = null;
  };

  /** The terrain's cells under a picture centred on `vent`, or null when it is
   *  off the map. */
  const patch = (picture: VentPicture, vent: MapPoint) => {
    // The corner Compile stamps from.
    const left = Math.round(vent.x - picture.width / 2);
    const top = Math.round(vent.z - picture.height / 2);
    const span = (from: number, size: number, world: number, cells: number) => {
      const at = (n: number) => Math.min(cells, Math.max(0, n));
      return [
        at(Math.floor((from / world) * cells)),
        at(Math.ceil(((from + size) / world) * cells)),
      ];
    };
    const [west, east] = span(left, picture.width, worldWidth, columns);
    const [north, south] = span(top, picture.height, worldHeight, rows);
    if (east <= west || south <= north) return null;

    const position: number[] = [];
    const uv: number[] = [];
    const markUv: number[] = [];
    for (let j = north; j <= south; j++) {
      for (let i = west; i <= east; i++) {
        position.push(
          (i / columns - 0.5) * handle.planeWidth,
          0,
          (j / rows - 0.5) * handle.planeDepth,
        );
        uv.push(i / columns, 1 - j / rows);
        markUv.push(
          ((i / columns) * worldWidth - left) / picture.width,
          ((j / rows) * worldHeight - top) / picture.height,
        );
      }
    }
    const index: number[] = [];
    const across = east - west + 1;
    for (let j = 0; j < south - north; j++) {
      for (let i = 0; i < east - west; i++) {
        const a = j * across + i;
        const b = a + across;
        // Split as `PlaneGeometry` splits the terrain's cells.
        index.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(position, 3),
    );
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    geometry.setAttribute(
      "markUv",
      new THREE.Float32BufferAttribute(markUv, 2),
    );
    geometry.setIndex(index);
    return geometry;
  };

  return {
    draw: (picture, vents) => {
      clear();
      const show =
        !!picture && vents.length > 0 && worldWidth > 0 && worldHeight > 0;
      // A map with no mark leaves the scene as it is.
      if (!show && !root.parent) return;
      handle.scene.add(root);
      if (show) {
        texture = new THREE.DataTexture(
          picture.rgba,
          picture.columns,
          picture.rows,
          THREE.RGBAFormat,
          THREE.UnsignedByteType,
        );
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.magFilter = THREE.LinearFilter;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        texture.generateMipmaps = true;
        texture.needsUpdate = true;
        material.uniforms.mark.value = texture;
        for (const vent of vents) {
          const geometry = patch(picture, vent);
          if (!geometry) continue;
          const mesh = new THREE.Mesh(geometry, material);
          mesh.renderOrder = 1;
          // Its bounds are the flat grid's, not the lifted one's.
          mesh.frustumCulled = false;
          followRelief(mesh, material, terrain);
          root.add(mesh);
        }
      }
      handle.render();
    },
    dispose: () => {
      clear();
      material.dispose();
      root.removeFromParent();
    },
  };
}
