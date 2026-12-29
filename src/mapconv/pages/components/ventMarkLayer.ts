/**
 * The marks on the Compile page's 3D view: the pictures Compile will stamp on
 * the texture at metal spots and geothermal vents (issues #6087 and #6497).
 *
 * Each patch is cut from the terrain's own grid, the same corners split into
 * the same triangles and lifted by the same relief as `heatmapLayer.ts` lifts
 * its drape, so it lies on the ground without dipping into it. The shader
 * leaves out what falls outside the picture. On a terrain with a fine grid each is
 * cut from that one's squares as well, and either is drawn only where its grid is.
 */

import * as THREE from "three";

import { FINE_GRID_FRAGMENT, FINE_GRID_VERTEX, flagGrid } from "@/lib/fineGrid";
import { followRelief } from "@/lib/heatmapLayer";
import type { MapScene3D } from "@/lib/mapScene";
import type { MapPoint } from "../../mapDoc";

/** What the patches are drawn under, so they can be found as one thing. */
export const VENT_MARK_ROOT_NAME = "map-vent-marks";

/** A mark's picture, as `mc_read_vent_mark` answers it. */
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

/** A picture and where its middle goes, in elmos. */
export interface PlacedPicture extends MapPoint {
  picture: VentPicture;
}

export interface VentMarkLayer {
  /** Draw each picture, a later one over an earlier one, replacing what was
   *  drawn before. */
  draw: (marks: readonly PlacedPicture[]) => void;
  dispose: () => void;
}

const VERTEX = /* glsl */ `
uniform sampler2D relief;
uniform float reliefScale;
uniform float reliefBias;
uniform bool hasRelief;
attribute vec2 markUv;
varying vec2 vMarkUv;
#ifdef FINE_GRID
${FINE_GRID_VERTEX}
uniform vec2 planeSize;
uniform vec2 marksAcross;
varying vec3 vGround;
#endif
void main() {
  vMarkUv = markUv;
  vec3 lifted = position;
  vec2 reliefAt = uv;
#ifdef FINE_GRID
  vec2 place = uv;
  if ( fineGrid > 0.5 ) {
    place = onFineGrid( uv );
    vMarkUv += vec2( place.x - uv.x, uv.y - place.y ) * marksAcross;
    lifted.xz = vec2( place.x - 0.5, 0.5 - place.y ) * planeSize;
  }
  vGround = vec3( place, fineGrid );
  reliefAt = place * reliefUv.xy + reliefUv.zw;
#endif
  if ( hasRelief ) lifted.y += texture2D( relief, reliefAt ).x * reliefScale + reliefBias;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( lifted, 1.0 );
}`;

const FRAGMENT = /* glsl */ `
uniform sampler2D mark;
varying vec2 vMarkUv;
#ifdef FINE_GRID
${FINE_GRID_FRAGMENT}
varying vec3 vGround;
#endif
void main() {
#ifdef FINE_GRID
  if ( insideFineGrid( vGround.xy, vec2( 0.0 ) ) != ( vGround.z > 0.5 ) ) discard;
#endif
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
  const { fineGrid } = handle;
  const cuts = [
    {
      cells: [grid?.widthSegments ?? 1, grid?.heightSegments ?? 1],
      fine: 0,
    },
  ];
  if (fineGrid?.mesh)
    cuts.push({ cells: fineGrid.uniforms.squares.value.toArray(), fine: 1 });

  const base = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      mark: { value: null },
      relief: { value: terrain?.material.displacementMap ?? null },
      reliefScale: { value: terrain?.material.displacementScale ?? 0 },
      reliefBias: { value: terrain?.material.displacementBias ?? 0 },
      hasRelief: { value: !!terrain?.material.displacementMap },
    },
    defines: fineGrid ? { FINE_GRID: "" } : {},
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    // In front of the terrain and behind the data layers drawn over it.
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  // One of each for each picture drawn.
  let textures: THREE.DataTexture[] = [];
  let materials: THREE.ShaderMaterial[] = [];
  const clear = () => {
    for (const patch of root.children) (patch as THREE.Mesh).geometry.dispose();
    root.clear();
    for (const texture of textures) texture.dispose();
    for (const material of materials) material.dispose();
    textures = [];
    materials = [];
  };

  const materialOf = (picture: VentPicture) => {
    const texture = new THREE.DataTexture(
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
    const material = base.clone();
    material.uniforms.mark.value = texture;
    // After the clone, which would copy what the terrain changes.
    if (fineGrid)
      Object.assign(material.uniforms, fineGrid.uniforms, {
        planeSize: {
          value: new THREE.Vector2(handle.planeWidth, handle.planeDepth),
        },
        // How many of the picture go across the map and down it.
        marksAcross: {
          value: new THREE.Vector2(
            worldWidth / picture.width,
            worldHeight / picture.height,
          ),
        },
      });
    textures.push(texture);
    materials.push(material);
    return material;
  };

  /** A grid's cells under a picture centred on `at`, or null when it is off the map. */
  const patch = (
    picture: VentPicture,
    at: MapPoint,
    { cells: [columns, rows], fine }: (typeof cuts)[number],
  ) => {
    // The corner Compile stamps from.
    const left = Math.round(at.x - picture.width / 2);
    const top = Math.round(at.z - picture.height / 2);
    const span = (from: number, size: number, world: number, cells: number) => {
      const held = (n: number) => Math.min(cells, Math.max(0, n));
      return [
        held(Math.floor((from / world) * cells)),
        held(Math.ceil(((from + size) / world) * cells)),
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
    if (fineGrid) flagGrid(geometry, fine);
    geometry.setIndex(index);
    return geometry;
  };

  return {
    draw: (marks) => {
      clear();
      const show = marks.length > 0 && worldWidth > 0 && worldHeight > 0;
      // A map with no mark leaves the scene as it is.
      if (!show && !root.parent) return;
      handle.scene.add(root);
      if (show) {
        const made = new Map<VentPicture, THREE.ShaderMaterial>();
        marks.forEach(({ picture, x, z }, i) => {
          for (const cut of cuts) {
            const geometry = patch(picture, { x, z }, cut);
            if (!geometry) continue;
            const material = made.get(picture) ?? materialOf(picture);
            made.set(picture, material);
            const mesh = new THREE.Mesh(geometry, material);
            // From 1 up to 2, in the order Compile stamps them.
            mesh.renderOrder = 1 + i / marks.length;
            // Its bounds are the flat grid's, not the lifted one's.
            mesh.frustumCulled = false;
            followRelief(mesh, material, terrain);
            root.add(mesh);
          }
        });
      }
      handle.render();
    },
    dispose: () => {
      clear();
      base.dispose();
      root.removeFromParent();
    },
  };
}
