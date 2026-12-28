import * as THREE from "three";
import type { Drainage } from "../displayErosion";
import { type PlanetId, planetOf } from "../planets";
import type { RiverField, RiverLine } from "../rivers";
import { bendMaterial } from "./globe/bend";
import type { GroundShading } from "./groundShader";
import {
  apronHeights,
  apronPicture,
  apronPixels,
  commonEdgeColor,
  drawnPixels,
  flatGrid,
  seaEdgeColor,
} from "./handmadeEdge";
import {
  createMarginSurface,
  type HeightGrid,
  type MarginSurface,
  marginGeometry,
  type TerrainSurface,
  terrainCavityPixels,
  terrainNormalPixels,
  terrainShorePixels,
  terrainTriangles,
} from "./terrain";
import {
  bakePass,
  createTerrainBake,
  MARGIN_BAKE_SIZE,
  SHEET_BAKE_SIZE,
  type TerrainBake,
  takeKeptBake,
} from "./terrainBake";
import {
  applyTerrainShader,
  type TerrainFrame,
  type TerrainShading,
} from "./terrainShader";

/**
 * The terrain sheet as a three.js mesh: the map picture laid over a
 * {@link TerrainSurface}, raised where the surface is, lit and given surface
 * detail in its shader (`terrainShader.ts`). The maths lives in `terrain.ts`.
 */

/** Raw RGBA bytes, top row first, as a canvas or `ImageData` gives them. */
export interface ColorPixels {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

/**
 * The map picture: a URL the webview can load, a canvas or bitmap, or raw
 * RGBA pixels. A generator that already holds pixels passes them as they are.
 */
export type TerrainColorSource =
  | string
  | HTMLCanvasElement
  | OffscreenCanvas
  | ImageBitmap
  | ColorPixels;

/** Shown until a picture given as a URL has loaded, and if it fails to. */
const PLACEHOLDER_COLOR = 0x2a3242;

/** Sheet geometry for a surface: positions and picture coordinates. */
export function terrainGeometry(surface: TerrainSurface): THREE.BufferGeometry {
  const { segmentsX, segmentsY, vertexHeights } = surface;
  const cols = segmentsX + 1;
  const count = cols * (segmentsY + 1);
  const positions = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  for (let j = 0; j <= segmentsY; j++) {
    for (let i = 0; i <= segmentsX; i++) {
      const v = j * cols + i;
      const u = i / segmentsX;
      const w = j / segmentsY;
      const [x, z] = surface.mapToWorldXZ(
        u * surface.width,
        w * surface.height,
      );
      positions.set([x, vertexHeights[v], z], v * 3);
      // The top of the picture is v = 0. Every texture below turns flipY off
      // to match, so a URL, a canvas and raw pixels all land the same way up.
      uvs.set([u, w], v * 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(
    new THREE.BufferAttribute(terrainTriangles(segmentsX, segmentsY), 1),
  );
  return geo;
}

/**
 * The average colour of a picture's outermost ring of pixels, as 0 to 255 per
 * channel. For a map drawn with land past its edge this is where the land
 * beyond has hazed to, so it is the haze's colour and the scene's background.
 */
export function outerRingColor(pixels: ColorPixels): [number, number, number] {
  const { data, width, height } = pixels;
  const sum = [0, 0, 0];
  let count = 0;
  const add = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    sum[0] += data[i];
    sum[1] += data[i + 1];
    sum[2] += data[i + 2];
    count++;
  };
  for (let x = 0; x < width; x++) {
    add(x, 0);
    if (height > 1) add(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    add(0, y);
    if (width > 1) add(width - 1, y);
  }
  return [sum[0] / count, sum[1] / count, sum[2] / count];
}

/**
 * A generated map's picture and heights with land drawn past its edge, as
 * `extendTerrain` builds them: the map's own in the middle, `margin` pixels
 * round it.
 */
export interface TerrainExtension {
  image: ColorPixels;
  heights: HeightGrid;
  margin: number;
  /**
   * `heights` before they were rounded to a byte, for the light alone. The
   * ground's shape stays `heights`.
   */
  relief?: HeightGrid;
  /**
   * Where water runs on `relief`, the same size, for drawing gullies. Left
   * out for a world with no water courses. See {@link Drainage}.
   */
  drainage?: Drainage;
  /**
   * The rivers on this picture, in its pixels, and how far each point lies
   * from one. Left out for a world with none. See `rivers.ts`.
   */
  rivers?: {
    lines: RiverLine[];
    field: RiverField;
    look: "water" | "frozen";
  };
  /** The generator's weights at this picture's size. */
  biomes?: BiomePixels;
  /**
   * How far each pixel is from the water line, in map pixels and above 0 on
   * land, and how deep the sea is there, as the generator's `shore` and
   * `seaDepth`. The bake draws the coast and colours the sea from them. Left
   * out, the coast is drawn from the heights and the sea from the picture.
   */
  shore?: {
    distance: Float32Array;
    depth: Float32Array;
    width: number;
    height: number;
  };
}

/**
 * A generator's biome weights as RGBA bytes: `a` holds slots 0 to 3 and `b`
 * slots 4 to 7. Row by row from the top left, the same size as the picture
 * they go with.
 */
export interface BiomePixels {
  a: Uint8Array;
  b: Uint8Array;
  width: number;
  height: number;
  planet: PlanetId;
}

/**
 * Wall the sheet's rim down to sea level, so a raised edge with no land past it
 * does not hang over the planet under a globe map. The wall shows the picture's
 * edge pixels, lit as the ground at the edge is.
 */
function addSkirt(geo: THREE.BufferGeometry, surface: TerrainSurface): void {
  const { segmentsX, segmentsY } = surface;
  const cols = segmentsX + 1;
  // The rim's vertices, clockwise seen from above, so the wall faces outward.
  const rim: number[] = [];
  for (let i = 0; i < segmentsX; i++) rim.push(i);
  for (let j = 0; j < segmentsY; j++) rim.push(j * cols + segmentsX);
  for (let i = segmentsX; i > 0; i--) rim.push(segmentsY * cols + i);
  for (let j = segmentsY; j > 0; j--) rim.push(j * cols);

  const position = geo.getAttribute("position") as THREE.BufferAttribute;
  const uv = geo.getAttribute("uv") as THREE.BufferAttribute;
  const count = position.count;
  const positions = new Float32Array((count + rim.length) * 3);
  const uvs = new Float32Array((count + rim.length) * 2);
  positions.set(position.array);
  uvs.set(uv.array);
  const index = Array.from((geo.getIndex() as THREE.BufferAttribute).array);
  rim.forEach((v, k) => {
    positions.set([position.getX(v), 0, position.getZ(v)], (count + k) * 3);
    uvs.set([uv.getX(v), uv.getY(v)], (count + k) * 2);
    const next = (k + 1) % rim.length;
    index.push(v, rim[next], count + k, rim[next], count + next, count + k);
  });
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(Uint32Array.from(index), 1));
}

/**
 * Draw the land past the sheet's edge with the sheet's own material, so the
 * two are one surface with one shading. The ring meets the sheet at the
 * sheet's edge vertices and never lies under or over it, so nothing is
 * coplanar with the sea and the two never fight for depth.
 */
function buildMargin(
  scene: THREE.Scene,
  disposables: { dispose(): void }[],
  surface: TerrainSurface,
  margin: MarginSurface,
  mat: THREE.Material,
): THREE.Mesh {
  const data = marginGeometry(surface, margin);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(data.positions, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(data.uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(data.index, 1));
  disposables.push(geo);
  const ring = new THREE.Mesh(geo, mat);
  ring.name = "terrain-margin";
  // Decoration: picking goes to the map and what stands on it.
  ring.raycast = () => {};
  scene.add(ring);
  return ring;
}

export function isColorPixels(
  source: TerrainColorSource,
): source is ColorPixels {
  return (
    typeof source === "object" &&
    "data" in source &&
    ArrayBuffer.isView(source.data)
  );
}

/** The terrain sheet, and the work left before it is drawn at its best. */
export interface TerrainSheet {
  mesh: THREE.Mesh;
  /** The detail's bake, on a generated map with detail on. See terrainBake.ts. */
  bake: TerrainBake | null;
  /**
   * Call with the renderer before each draw. The first call sets the
   * pictures' filtering from what the GPU offers, and each call draws one
   * tile of the bake. Answers whether there is more to do, so the caller asks
   * for another frame.
   */
  prepare(renderer: THREE.WebGLRenderer): boolean;
  /**
   * The colour at the edge of the map's picture, which the land past the edge
   * hazes into. It changes in place when a picture that is still loading
   * arrives.
   */
  far: THREE.Color;
}

/**
 * Build the terrain sheet into `scene` and return it. The mesh writes
 * depth, so anything behind a hill is hidden by it, and it stays raycastable
 * so later layers can pick against the ground.
 *
 * A picture given as a URL loads in the background: the sheet shows a plain
 * placeholder colour until it arrives, then `renderRef` redraws. A picture
 * that fails to load is reported once and the placeholder stays.
 *
 * `heights` lights the sheet's slopes per pixel. A generated map, whose
 * picture comes as pixels, also gets procedural texture by biome unless
 * `detail` is off, as it is in performance mode. A hand-made map's painted
 * picture is left as its author drew it.
 *
 * `extension` draws the land past a map's edge as one surface with the sheet,
 * greyed a little past the edge and hazing into the scene's background. Its
 * picture is then the one drawn, in place of `color`. A generated map always
 * has one, and a hand-made map has one when it comes with a surround. A map
 * without one gets a short apron the same way instead. See handmadeEdge.ts.
 *
 * `ground` paints roads into the sheet.
 *
 * `globe` bends the sheet, its baked tiles and the land past its edge onto a
 * planet (`globe/bend.ts`), while the bake itself draws flat. They are lit as
 * the flat map is, seen from `globe.eye`. With `detail` off a globe draws no
 * land past its edge, and walls the edge down to the planet instead.
 */
export function buildTerrainMesh(
  scene: THREE.Scene,
  disposables: { dispose(): void }[],
  surface: TerrainSurface,
  color: TerrainColorSource,
  renderRef: { current: (() => void) | null },
  heights?: HeightGrid,
  detail = true,
  extension?: TerrainExtension,
  /** Roads painted into the ground. See `groundShader.ts`. */
  ground?: GroundShading,
  /** The map's own weights, which go with `color` when it is pixels. */
  biomes?: BiomePixels,
  /** Where the trees stand, from the forest layer. */
  forestCover?: THREE.Texture,
  /** The view's one planet radius, 0 for a flat map, and the flat camera's position. */
  globe?: {
    radius: THREE.IUniform<number>;
    eye: THREE.IUniform<THREE.Vector3>;
  },
  /**
   * What the land was built from, to keep the ground's bake for the next view
   * of it. See `KeptBake` in terrainBake.ts.
   */
  keep?: readonly unknown[],
): TerrainSheet {
  const geo = terrainGeometry(surface);
  // Unlit: the shader lights the sheet itself, which leaves the scene's
  // lights to the few lit objects that expect them.
  const mat = new THREE.MeshBasicMaterial();
  disposables.push(geo, mat);

  // With land past the edge, the picture and heights are the wider ones and
  // the sheet's picture coordinates move into their middle.
  const ext =
    extension && heights && surface.maxHeight > 0 ? extension : undefined;
  // A map with no land past its edge gets a short apron in the same shape.
  const apronFrom =
    heights && surface.maxHeight > 0
      ? heights
      : flatGrid(surface.worldWidth, surface.worldDepth);
  const apron = ext
    ? undefined
    : {
        heights: apronHeights(apronFrom, apronPixels(apronFrom)),
        margin: apronPixels(apronFrom),
      };
  const wide = ext ?? apron;
  const margin = wide
    ? createMarginSurface(surface, wide.heights, wide.margin)
    : undefined;
  if (wide && margin) {
    const uv = geo.getAttribute("uv") as THREE.BufferAttribute;
    const across = wide.heights.width;
    const down = wide.heights.height;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(
        i,
        (uv.getX(i) * margin.mapPixels + wide.margin) / across,
        (uv.getY(i) * (down - 2 * wide.margin) + wide.margin) / down,
      );
    }
  }
  // The apron's picture is the map's own, widened by its edge pixels.
  const widened = (picture: ColorPixels): ColorPixels =>
    apron
      ? apronPicture(picture, apronFrom.width, apronFrom.height, apron.margin)
      : picture;

  // On a globe the land past the edge fades onto the planet under it, and
  // performance mode leaves it out.
  const onGlobe = !!globe && globe.radius.value !== 0;
  const bare = onGlobe && !detail;
  if (bare && surface.maxHeight > 0) addSkirt(geo, surface);

  let normals: THREE.DataTexture | null = null;
  const grid = wide && surface.maxHeight > 0 ? wide.heights : heights;
  // World units the grid covers, when it reaches past the sheet.
  const span = margin
    ? {
        width: surface.worldWidth + 2 * margin.reachX,
        depth: surface.worldDepth + 2 * margin.reachZ,
      }
    : undefined;
  if (grid && surface.maxHeight > 0) {
    normals = new THREE.DataTexture(
      terrainNormalPixels(surface, grid, span, ext?.relief),
      grid.width,
      grid.height,
      THREE.RGBAFormat,
    );
    normals.flipY = false;
    normals.magFilter = THREE.LinearFilter;
    normals.minFilter = THREE.LinearMipmapLinearFilter;
    normals.generateMipmaps = true;
    normals.needsUpdate = true;
    disposables.push(normals);
  }

  // The weights for the picture the mesh draws: the extension's with the
  // extension, otherwise the map's, widened as its picture is. Data, so they
  // take no colour space.
  let biomeTextures: {
    a: THREE.Texture;
    b: THREE.Texture;
    planet: PlanetId;
  } | null = null;
  const weights = ext ? ext.biomes : biomes;
  if (detail && weights && isColorPixels(color)) {
    const texture = (data: Uint8Array): THREE.Texture => {
      const picture = { data, width: weights.width, height: weights.height };
      const drawn = ext ? picture : widened(picture);
      const tex = new THREE.DataTexture(
        drawn.data,
        drawn.width,
        drawn.height,
        THREE.RGBAFormat,
      );
      tex.flipY = false;
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.generateMipmaps = true;
      tex.needsUpdate = true;
      disposables.push(tex);
      return tex;
    };
    biomeTextures = {
      a: texture(weights.a),
      b: texture(weights.b),
      planet: weights.planet,
    };
  }

  // The cavity fields the bake reads, from the same heights as the normals.
  let cavity: THREE.Texture | null = null;
  if (normals && biomeTextures && grid) {
    cavity = new THREE.DataTexture(
      terrainCavityPixels(surface, grid, span, ext?.relief),
      grid.width,
      grid.height,
      THREE.RGBAFormat,
    );
    cavity.flipY = false;
    cavity.magFilter = THREE.LinearFilter;
    cavity.minFilter = THREE.LinearMipmapLinearFilter;
    cavity.generateMipmaps = true;
    cavity.needsUpdate = true;
  }
  // The water courses the bake draws gullies along.
  let drainage: THREE.Texture | null = null;
  if (cavity && ext?.drainage) {
    drainage = new THREE.DataTexture(
      ext.drainage.data,
      ext.drainage.width,
      ext.drainage.height,
      THREE.RGFormat,
    );
    drainage.flipY = false;
    drainage.unpackAlignment = 2;
    drainage.magFilter = THREE.LinearFilter;
    drainage.minFilter = THREE.LinearMipmapLinearFilter;
    drainage.generateMipmaps = true;
    drainage.needsUpdate = true;
  }

  // The water line and the sea's depth, which the bake draws the coast from.
  let shore: THREE.Texture | null = null;
  if (cavity && ext?.shore) {
    shore = new THREE.DataTexture(
      terrainShorePixels(ext.shore.distance, ext.shore.depth),
      ext.shore.width,
      ext.shore.height,
      THREE.RGFormat,
    );
    shore.flipY = false;
    shore.unpackAlignment = 2;
    shore.magFilter = THREE.LinearFilter;
    shore.minFilter = THREE.LinearMipmapLinearFilter;
    shore.generateMipmaps = true;
    shore.needsUpdate = true;
  }

  let frame: TerrainFrame | undefined;
  // The haze's colour, and the background's. An apron round a picture still
  // loading takes the placeholder's until the picture arrives.
  const far = new THREE.Color(PLACEHOLDER_COLOR);
  const hazeTo = (picture: ColorPixels) => {
    const [r, g, b] = (ext ? outerRingColor : commonEdgeColor)(picture);
    far.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
  };
  if (ext) hazeTo(ext.image);
  else if (isColorPixels(color)) hazeTo(color);
  // With no land past its edge a globe has a hard line there, so the planet
  // takes the colour the map's own sea is drawn in.
  if (bare && biomes && heights && isColorPixels(color)) {
    const [r, g, b] =
      seaEdgeColor(color, heights) ?? planetOf(biomes.planet).sea.deep;
    far.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
  }
  if (margin) {
    scene.background = far;
    frame = {
      halfX: surface.worldWidth / 2,
      halfZ: surface.worldDepth / 2,
      width: surface.worldWidth,
      depth: surface.worldDepth,
      // Hazed out by the time the margin ends, so its end never shows.
      haze: Math.min(
        margin.reachX / surface.worldWidth,
        margin.reachZ / surface.worldDepth,
      ),
      far,
      greyBeyond: !apron,
      clear: onGlobe,
    };
  }
  const ring =
    margin && !bare
      ? buildMargin(scene, disposables, surface, margin, mat)
      : undefined;
  const shading: TerrainShading = {
    normals,
    cavity,
    drainage,
    shore,
    biomes: biomeTextures,
    detail: detail && isColorPixels(color),
    frame,
    ground,
    forestCover,
    eye: globe?.eye,
  };
  // Every material that shows the map picture.
  const pictured: THREE.MeshBasicMaterial[] = [mat];
  let bake: TerrainBake | null = null;
  if (shading.detail && biomeTextures && normals) {
    // The detail is drawn once into a picture for the sheet, and one for the
    // land past its edge, which also holds the sheet so its mipmaps never
    // blend in empty texels at the edge.
    const draw = new THREE.MeshBasicMaterial({
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
      // Keeps the alpha, which carries the glint.
      blending: THREE.NoBlending,
    });
    const rect = { value: new THREE.Vector4() };
    applyTerrainShader(
      draw,
      { ...shading, bake: { kind: "draw", rect } },
      disposables,
    );
    pictured.push(draw);
    const ready = { value: 0 };
    const count = ring ? 2 : 1;
    const from = keep ? takeKeptBake(keep) : null;
    const baked = from?.targets.length === count ? from.targets : [];
    if (from && !baked.length) {
      for (const target of from.targets) target.dispose();
    }
    const passes = [bakePass([geo], SHEET_BAKE_SIZE, baked[0])];
    if (ring) {
      passes.push(bakePass([geo, ring.geometry], MARGIN_BAKE_SIZE, baked[1]));
    }
    const reads = [mat];
    if (ring) {
      const ringMat = new THREE.MeshBasicMaterial();
      disposables.push(ringMat);
      ring.material = ringMat;
      reads.push(ringMat);
      pictured.push(ringMat);
    }
    reads.forEach((m, i) => {
      applyTerrainShader(
        m,
        {
          ...shading,
          bake: {
            kind: "read",
            look: passes[i].target.texture,
            rect: passes[i].rect,
            ready,
          },
        },
        disposables,
      );
    });
    bake = createTerrainBake(
      draw,
      rect,
      passes,
      ready,
      [
        biomeTextures.a,
        biomeTextures.b,
        ...(cavity ? [cavity] : []),
        ...(drainage ? [drainage] : []),
        ...(shore ? [shore] : []),
      ],
      keep && { key: keep, from: baked.length ? from : null },
    );
    disposables.push(bake);
  } else {
    applyTerrainShader(mat, shading, disposables);
    // Fading to clear makes the ring transparent, which the sheet must not be.
    if (ring && onGlobe) {
      const ringMat = new THREE.MeshBasicMaterial();
      disposables.push(ringMat);
      applyTerrainShader(ringMat, shading, disposables);
      ring.material = ringMat;
      pictured.push(ringMat);
    }
  }
  if (ring && onGlobe) {
    (ring.material as THREE.Material).transparent = true;
    // Before everything else that is see-through, which all lies on the land.
    ring.renderOrder = -5;
  }
  // Mipmaps alone blur ground seen at an angle, which is how the camera sees
  // it. Set from the GPU once the renderer is known, outside performance mode.
  let anisotropy = 1;

  const pixelTexture = (picture: ColorPixels): THREE.Texture => {
    const tex = new THREE.DataTexture(
      picture.data,
      picture.width,
      picture.height,
      THREE.RGBAFormat,
    );
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    return tex;
  };

  const applyTexture = (tex: THREE.Texture) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.flipY = false;
    tex.anisotropy = anisotropy;
    tex.needsUpdate = true;
    for (const m of pictured) {
      m.map = tex;
      m.color.set(0xffffff);
      m.needsUpdate = true;
    }
  };

  if (ext) {
    const tex = pixelTexture(ext.image);
    applyTexture(tex);
    disposables.push(tex);
  } else if (typeof color === "string") {
    for (const m of pictured) m.color.set(PLACEHOLDER_COLOR);
    let disposed = false;
    let loaded: THREE.Texture | undefined;
    disposables.push({
      dispose: () => {
        disposed = true;
        loaded?.dispose();
      },
    });
    new THREE.TextureLoader().load(
      color,
      (arrived) => {
        // The view was torn down while the picture was on its way.
        if (disposed) {
          arrived.dispose();
          return;
        }
        let tex: THREE.Texture = arrived;
        if (apron) {
          // Widen the picture by its edge for the apron, and haze to it.
          const picture = drawnPixels(arrived.image);
          hazeTo(picture);
          arrived.dispose();
          tex = pixelTexture(widened(picture));
        }
        loaded = tex;
        applyTexture(tex);
        renderRef.current?.();
      },
      undefined,
      () => {
        if (!disposed) console.warn("terrain image failed to load", color);
      },
    );
  } else {
    let tex: THREE.Texture;
    if (isColorPixels(color)) {
      tex = pixelTexture(widened(color));
    } else if (apron) {
      const picture = drawnPixels(color);
      hazeTo(picture);
      tex = pixelTexture(widened(picture));
    } else {
      tex = new THREE.CanvasTexture(color);
    }
    applyTexture(tex);
    disposables.push(tex);
  }

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "terrain";
  scene.add(mesh);
  if (globe) {
    for (const m of [mat, ring?.material as THREE.Material | undefined]) {
      if (m) bendMaterial(m, globe.radius);
    }
    // Culling tests the flat bounds, which the bent land has left.
    if (globe.radius.value !== 0) {
      mesh.frustumCulled = false;
      if (ring) ring.frustumCulled = false;
    }
  }
  let prepared = false;
  return {
    mesh,
    bake,
    far,
    prepare(renderer) {
      if (!prepared) {
        prepared = true;
        if (detail) {
          anisotropy = renderer.capabilities.getMaxAnisotropy();
          // Before its first upload, which is when three.js applies it.
          if (mat.map) mat.map.anisotropy = anisotropy;
        }
      }
      return bake?.step(renderer) ?? false;
    },
  };
}
