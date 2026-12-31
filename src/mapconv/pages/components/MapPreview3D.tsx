import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import {
  ArrowDownToDot,
  CloudOff,
  Focus,
  ImageOff,
  Loader2,
  Maximize2,
  Minimize2,
} from "lucide-react";
import {
  type Ref,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { DDSLoader } from "three/addons/loaders/DDSLoader.js";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { SplatChannels } from "@/content/bindings";
import {
  COARSE,
  FINE_GRID_FRAGMENT,
  FINE_GRID_VERTEX,
  type FineGrid,
  fineRectAt,
  fineSide,
  flagGrid,
  reliefUvOf,
} from "@/lib/fineGrid";
import {
  createFeaturesLayer,
  type FeatureGround,
  type FeaturesLayer,
  type MapFeatureSet,
} from "@/lib/mapFeatures/featuresLayer";
import type { MapScene3D, RoomGroundCut } from "@/lib/mapScene";
import { useCanvas3D } from "@/lib/useCanvas3D";
import { cancelViewFrame, requestViewFrame, viewNow } from "@/lib/viewHold";
import { groundHeight, type HeightField } from "@/placement/terrain";
import { useReduceMotion } from "../../../general/display";
import type { MapAppearance, SeaFloor } from "../../bindings";
import {
  ENGINE_FLOOR_CHUNK,
  ENGINE_FLOOR_UNIFORMS,
  ENGINE_SURFACE_CHUNK,
  ENGINE_SURFACE_UNIFORMS,
  engineSea,
  meanSea,
  outerFloor,
  outerSea,
  PAINTED_SEA_CHUNK,
  PAINTED_SEA_NORMAL_CHUNK,
  PAINTED_SEA_UNIFORMS,
  PATCH_CHUNK,
  PATCH_UNIFORMS,
  paintedSea,
  TILE_FLOOR_CHUNK,
  type TileSea,
  tileSeaTexel,
} from "../../engineSea";
import type { Painted, PaintSquares } from "../../groundPaint";
import {
  type DecimatedHeights,
  decimateHeights,
  type HeightWords,
  northUpSamples,
  samplesFromPixels,
} from "../../heightGrid";
import { HEIGHTS_DELAY_MS } from "../../heightsDelay";
import { getHeightWords, getImageInfo } from "../../imageCache";
import { useImageVersion } from "../../imageFiles";
import { type LiveHeights, useLiveHeights } from "../../liveHeights";
import { drawFogByDistance, mapFog, sightRange } from "../../mapFog";
import type { ShownMaterials } from "../../materialLayers";
import {
  CELLS_DEFINE,
  COVER_CHUNK,
  COVER_DEFINE,
  COVER_UNIFORMS,
  LAID_DEFINE,
  PAINT_CHUNK,
  PAINT_DEFINE,
  RULES_DEFINE,
  WALLS_DEFINE,
} from "../../materialShader";
import { COPIES_NAME, WATER_NAME } from "../../minimapRender";
import {
  CUT_DEFINE,
  CUT_FRAGMENT_CHUNK,
  CUT_FRAGMENT_HEAD,
  CUT_VERTEX_HEAD,
  cutVertexChunk,
} from "../../roomCutShader";
import { SQUARE } from "../../roomShapes";
import { patternNumber } from "../../seaFloorShader";
import {
  type SkyboxProblem,
  skyboxFromDds,
  skyboxNote,
} from "../../skyboxNote";
import {
  gameSkyCanvas,
  generatedSkyCanvas,
  spaceSkyCanvas,
} from "../../skyCanvas";
import { unmirroredSky } from "../../skyCube";
import { skyboxImageKind } from "../../skyPanorama";
import { PREVIEW_SUN_DIR } from "../../sunAngles";
import { NO_TILE } from "../../tileGround";
import type { GroundArt } from "../../useTileGround";
import { cameraFloor } from "./cameraFloor";
import { createShownGround, GroundReadout } from "./GroundReadout";
import { HeightTexture, reliefTexture } from "./heightTexture";
import {
  type ColourSplats,
  detailTiling,
  type MapSplats,
} from "./mapDetailTexture";
import { outerSeaGeometry } from "./outerSeaGeometry";
import { GROUND_NORMAL_CHUNK } from "./reliefNormalShader";
import { placeSunLight, SUN_MARK_NAME } from "./sunMark";
import { type ExpandBounds, useExpandedFrame } from "./useExpandedFrame";
import { useGroundArt } from "./useGroundArt";
import { type MaterialStage, useMaterialLayer } from "./useMaterialLayer";
import { type SeaFloorStage, useSeaFloorLayer } from "./useSeaFloorLayer";
import { type KeepTexture, useTextures } from "./useTextures";
import { useWholeMapView } from "./useWholeMapView";
import { waterRipples } from "./waterRipples";
import { WheelCoalescer } from "./wheelCoalescer";
import { groundHit } from "./wheelGate";

type Rgb = [number, number, number];

/** A colour of 0 to 255 in parts from 0 to 1. */
const fraction = ([r, g, b]: Rgb): Rgb => [r / 255, g / 255, b / 255];

/** A three.js colour from a mapinfo `{r,g,b}` (0–1) triple, or a hex fallback. It takes the
 *  triple for an amount of light, as the strengths of the lights here were set for. A colour
 *  that the engine puts on the screen as it is goes through `setRGB` as sRGB instead. */
function colorFrom(rgb: Rgb | null | undefined, fallback: number): THREE.Color {
  return rgb
    ? new THREE.Color(rgb[0], rgb[1], rgb[2])
    : new THREE.Color(fallback);
}

/** A small tiling grey-centred noise texture, the detail texture when neither
 * the map's own nor the engine's will read. Grey (~0.5) adds nothing under the
 * shader's `detail * 2 - 1`; the noise breaks up base-texture blur when zoomed
 * in and mip-averages back to neutral from a distance. Mirrored wrapping tiles
 * it seamlessly (no visible seam grid). */
function makeProceduralDetail(): THREE.Texture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const img = ctx.createImageData(size, size);
    for (let i = 0; i < size * size; i++) {
      const v = 112 + Math.floor(Math.random() * 32); // ~grey, modest contrast
      img.data[i * 4] = v;
      img.data[i * 4 + 1] = v;
      img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.MirroredRepeatWrapping;
  tex.wrapT = THREE.MirroredRepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

/** A soft, tiling cloud alpha texture: overlapping white radial blobs on a
 * transparent field, so a translucent plane tinted with `cloudColor` reads as a
 * faint high overcast. The RGB stays white (the plane's material colour supplies
 * the tint); only the alpha varies. Repeat-wrapped so it can drift and tile. */
function makeProceduralCloud(): THREE.Texture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    // A faint continuous base so the gaps between blobs read as thinner overcast
    // rather than clear holes (which looked like confetti on glass).
    ctx.fillStyle = "rgba(255,255,255,0.1)";
    ctx.fillRect(0, 0, size, size);
    // Large, soft, heavily overlapping blobs (with a plateaued core) build up a
    // lumpy but continuous cloud field rather than scattered specks.
    for (let i = 0; i < 22; i++) {
      const cx = Math.random() * size;
      const cy = Math.random() * size;
      const r = size * (0.22 + Math.random() * 0.28);
      const g = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, r);
      g.addColorStop(0, "rgba(255,255,255,0.45)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

/** Shape of `DDSLoader.parse` output (three doesn't export this type). */
type DdsData = {
  isCubemap: boolean;
  mipmaps: { data: Uint8Array; width: number; height: number }[];
  width: number;
  height: number;
  format: number | null;
  mipmapCount: number;
};

type SkyboxLoad =
  | { sky: THREE.Texture; problem?: undefined }
  | { sky?: undefined; problem: SkyboxProblem };

/**
 * Decode a map's skybox `data:` URL into a texture usable as
 * `scene.background`, or say why it could not be.
 *
 * Recoil takes either a DDS cube map or a flat 2D image, PNG or JPG, which it
 * reads as a 2:1 panorama (#5089). The panorama is handed to three as an
 * equirectangular map, which samples the same pixel for a direction as the
 * engine's converter does, so no conversion happens here.
 */
async function loadSkybox(src: string): Promise<SkyboxLoad> {
  try {
    const buffer = await (await fetch(src)).arrayBuffer();
    const kind = skyboxImageKind(new Uint8Array(buffer, 0, 4));
    if (kind === "dds") return ddsSkyboxCube(buffer);
    if (kind !== "png" && kind !== "jpeg") return { problem: "unreadable" };
    // The `data:` URL says octet-stream, which an image element will not
    // decode, so the bytes go back in with their real type.
    const url = URL.createObjectURL(
      new Blob([buffer], { type: kind === "png" ? "image/png" : "image/jpeg" }),
    );
    try {
      const tex = await new THREE.TextureLoader().loadAsync(url);
      tex.mapping = THREE.EquirectangularReflectionMapping;
      tex.colorSpace = THREE.SRGBColorSpace;
      return { sky: tex };
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return { problem: "unreadable" };
  }
}

/**
 * A skybox DDS as a `CompressedCubeTexture`.
 *
 * `DDSLoader.load` yields a plain `CompressedTexture` that three's background
 * renderer treats as a flat plane (it only takes the cube path for
 * `isCubeTexture`). So we `parse()` the bytes ourselves and assemble the six faces
 * into a `CompressedCubeTexture` (`isCubeTexture === true`) — the same face layout
 * `CompressedTextureLoader` builds internally.
 */
function ddsSkyboxCube(buffer: ArrayBuffer): SkyboxLoad {
  const data = new DDSLoader().parse(buffer, true) as unknown as DdsData;
  const problem = skyboxFromDds(data);
  if (problem) return { problem };
  const faces = [];
  for (let f = 0; f < 6; f++) {
    const mipmaps = [];
    for (let i = 0; i < data.mipmapCount; i++) {
      mipmaps.push(data.mipmaps[f * data.mipmapCount + i]);
    }
    faces.push({
      mipmaps,
      width: data.width,
      height: data.height,
      format: data.format,
    });
  }
  // three types the `images` param as CompressedTexture[], but the loader really
  // passes these lightweight face records (mipmaps + dimensions + format).
  const tex = new THREE.CompressedCubeTexture(
    faces as unknown as THREE.CompressedTexture[],
    data.format as THREE.CompressedPixelFormat,
    THREE.UnsignedByteType,
  );
  // No mip chain in the file — don't ask the sampler for levels that don't exist.
  if (data.mipmapCount === 1) tex.minFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return { sky: tex };
}

/** The sky of a map with no skybox of its own, from its `mapinfo.lua` colours. Those are the
 *  values the screen shows (#7585). */
function gameSkyTexture(appearance?: MapAppearance | null): THREE.Texture {
  const tex = new THREE.CanvasTexture(gameSkyCanvas(appearance));
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** The sky that metal mirrors in the minimap of such a map. It is lighter than a game's,
 *  and stays so that a minimap made again comes out as it was. */
function minimapSkyTexture(appearance?: MapAppearance | null): THREE.Texture {
  const tex = new THREE.CanvasTexture(generatedSkyCanvas(appearance));
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  return tex;
}

/** The stars of a map that hangs in space, before Compile has written them. In the colours of a
 *  picture of the sky, which they will be. */
function starrySkyTexture(): THREE.Texture {
  const tex = new THREE.CanvasTexture(spaceSkyCanvas());
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Longest sides requested from `mc_image_info`. The relief normally comes from
 * the heightmap's own words now, so `HEIGHT_MAX` is only the fallback for a file
 * that would not read as words. */
const HEIGHT_MAX = 1024;
const TEXTURE_MAX = 2048;
/** Plane subdivisions. ~524k tris, still cheap. */
const SEGMENTS = COARSE;
/** Samples a height grid is decimated to on each axis before it becomes a
 * texture. The mesh has this many vertices a side, so horizontal detail past it
 * cannot be drawn, and a 2049 sample grid held at full resolution in floats
 * would be 16 MB rather than the 1 MB this is (issue #1730). */
const GRID_MAX = SEGMENTS + 1;
/** Far coarser grid for the wireframe render: at the full `SEGMENTS` the edges
 * merge into a solid fill, so a visible mesh grid needs a low subdivision. Relief
 * still comes from the per-vertex `displacementMap`, just sampled more coarsely. */
const WIRE_SEGMENTS = 70;
/** Where the fine grid is while there is none, and a height texture's place on the map where
 *  it is stretched over all of it (`fineGrid.ts`). */
const NO_RECT = [0, 0, 0, 0] as const;
const WHOLE_TEXTURE = [1, 1, 0, 0] as const;
/** Horizontal extent the longer map side is normalised to, keeping scene
 * coordinates friendly regardless of true map size. Height is scaled by the
 * same factor, so vertical proportions stay physically correct. */
const BASE = 100;
/** How far the sea is put under a map with no ground below it. The depth buffer tells the
 *  two apart at that from as far as the camera goes. */
const DRY_SEA_DROP = BASE * 0.005;
/** Water plane subdivisions — dense enough to resolve fine animated ripple
 * normals without aliasing (the preview is viewed from a height, so ripples read
 * as many small crests, not a few large waves). */
const WATER_SEG = 240;

/** How far from the middle of the map the sea past its edge goes. */
const OUTER_SEA = BASE * 50;

/** Pixels each way of the picture the colour of a painted sea is averaged from. */
const SEA_SAMPLES = 256;

/** The scene as it stands before any of the map's own pictures are on it, and
 *  the ways to put them there. */
type Stage = {
  handle: MapScene3D & {
    terrain: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  };
  /** Lift the ground by a height texture whose 0 and 1 are `min` and `max`
   *  in engine heights, or lay it flat again with null. */
  setRelief: (
    relief: {
      tex: THREE.Texture;
      min: number;
      max: number;
      /** Whether the texture has every height, as `everyHeight` says. */
      every: boolean;
    } | null,
  ) => void;
  /** The heights across and down for this stage to draw all of them, or null where it
   *  cannot. */
  everyHeight: { width: number; height: number } | null;
  /** As `MapScene3D.heights.near`. */
  near: (at: { x: number; z: number } | null) => void;
  /** Lift the ground by the texture it has, which has been written again, with its 0
   *  and 1 now `min` and `max`. What the water mirrors stays until `reflect`. */
  moveRelief: (min: number, max: number) => void;
  /** Have the water mirror the ground as it is now. */
  reflect: () => void;
  /** Drape the colour, or take it off with null. */
  setColour: (colour: THREE.Texture | null) => void;
  /** Lay the detail texture over the colour, or take it off with null. */
  setDetail: (detail: THREE.Texture | null) => void;
  /** Lay colour splats over the colour in place of the detail texture, or
   *  go back to the detail texture with null. */
  setSplats: (splats: SplatTextures | null) => void;
  /** Light the ground with detail normal splats in place of the detail
   *  texture and colour splats, or take them off with null. */
  setNormalSplats: (splats: NormalSplatTextures | null) => void;
  /** Tile and weigh whichever splats are on, without loading them again. */
  setSplatChannels: (channels: SplatChannels) => void;
  /** Light the ground with the map's detail normal texture, or take it off
   *  with null. */
  setDetailNormal: (normal: THREE.Texture | null) => void;
  /** The map's own sky, or null for the one built from its mapinfo. */
  setSky: (sky: THREE.Texture | null) => void;
  /** Light the map from this appearance's sun, and draw it in the built sky. */
  setSun: (appearance?: MapAppearance | null) => void;
  /** Say which squares of the map show a terrain tile, whose picture is not painted for
   *  the sea yet. Draws no frame. */
  setTileSeas: (seas: THREE.Texture | null) => void;
  /** Lay the patches over the colour, or take them off with null. */
  setPatches: (patches: THREE.Texture | null) => void;
  /** Give the sea past the edge the colour of the map's own, where the map's
   *  floor is painted. Both take fractions of the map's sides. */
  matchOuterSea: (
    heightAt: (u: number, v: number) => number,
    isTile: (u: number, v: number) => boolean,
    /** The colour that the floor is painted in, or null for the author's own. */
    painted: SeaFloor["colour"] | null,
  ) => void;
} & SeaFloorStage &
  Pick<MaterialStage, "setMaterials">;

/** A map's colour splats as the shader takes them: the four patterns, the
 *  distribution weighing them, and each channel's tiling and strength. */
type SplatTextures = {
  detail: THREE.Texture;
  distribution: THREE.Texture;
  texScales: ColourSplats["distribution"]["texScales"];
  texMults: ColourSplats["distribution"]["texMults"];
};

/** A map's detail normal splats as the shader takes them: one normal map
 *  per texture the engine loads, the distribution weighing them, each
 *  channel's tiling and strength, and whether alpha is detail colour. */
type NormalSplatTextures = Omit<SplatTextures, "detail"> & {
  normals: THREE.Texture[];
  alpha: boolean;
};

/** Weights, patterns and normals are data, which the engine uses as stored. */
async function loadData(
  keep: KeepTexture,
  src: string,
  wrap: THREE.Wrapping,
): Promise<THREE.Texture> {
  const tex = keep(await new THREE.TextureLoader().loadAsync(src));
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  return tex;
}

/** The texture the engine makes when one will not load (`CBitmap::AllocDummy`
 *  and `CreateSplatDetailTextures`): one pixel of `rgba`, read as data. */
function onePixel(rgba: [number, number, number, number]): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array(rgba), 1, 1);
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * The map's own heights as a displacement texture.
 *
 * Float rather than half float: half carries about 11 bits of mantissa, which
 * is a smaller version of the eight bit problem this exists to fix. WebGL2 does
 * not filter float textures without `OES_texture_float_linear`, so a context
 * without it samples nearest rather than silently drawing nothing.
 */
function heightWordsTexture(
  { data, width, height }: DecimatedHeights,
  renderer: THREE.WebGLRenderer,
): THREE.DataTexture {
  const smooth = renderer.extensions.has("OES_texture_float_linear");
  const filter = smooth ? THREE.LinearFilter : THREE.NearestFilter;
  const tex = reliefTexture(data, width, height, filter);
  tex.needsUpdate = true;
  return tex;
}

/**
 * A height picture's samples, read back through a canvas, or null when the
 * picture cannot be drawn into one. Eight bits deep, which is what the texture
 * made from the same picture displaces by.
 */
function pictureField(image: unknown): HeightField | null {
  if (!(image instanceof HTMLImageElement || image instanceof ImageBitmap)) {
    return null;
  }
  const { width, height } = image;
  if (!width || !height) return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, width, height).data;
  return { width, height, samples: samplesFromPixels(pixels, width, height) };
}

/** The ground's picture at a size to average it from, north at the top, or null
 * when it cannot be drawn into a canvas. */
function smallPicture(image: unknown): ImageData | null {
  if (
    !(
      image instanceof HTMLImageElement ||
      image instanceof ImageBitmap ||
      image instanceof HTMLCanvasElement
    )
  ) {
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = SEA_SAMPLES;
  canvas.height = SEA_SAMPLES;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0, SEA_SAMPLES, SEA_SAMPLES);
  return context.getImageData(0, 0, SEA_SAMPLES, SEA_SAMPLES);
}

/** Whether a place shows a terrain tile, in fractions of the map's sides. */
function showsTile(art: GroundArt, u: number, v: number): boolean {
  const { across, down, squares } = art.owners;
  const square = Math.floor(v * down) * across + Math.floor(u * across);
  return squares[square] !== NO_TILE;
}

/** The tile that a square of the map shows. */
function tileSea({ owners, tiles }: GroundArt, square: number): TileSea | null {
  const at = owners.squares[square];
  if (at === NO_TILE) return null;
  const { height, baseHeight, hasSea } = tiles[at];
  return { level: height - baseHeight, hasSea };
}

/** A texel for each square of the map, as `TILE_FLOOR_CHUNK` reads them. */
function tileSeaTexture(art: GroundArt | null): THREE.DataTexture {
  const { across, down } = art?.owners ?? { across: 1, down: 1 };
  const texels = new Float32Array(across * down * 2);
  for (let square = 0; square < across * down; square++)
    texels.set(tileSeaTexel(art && tileSea(art, square)), square * 2);
  const texture = new THREE.DataTexture(
    texels,
    across,
    down,
    THREE.RGFormat,
    THREE.FloatType,
  );
  texture.needsUpdate = true;
  return texture;
}

/** A layer of the things that stand on the ground, built from `set`. Shown or
 *  hidden by `visible` without being built again. */
function useStandingLayer(
  {
    stage,
    ground,
    posts,
    standOn,
    worldWidth,
    worldHeight,
  }: {
    stage: { handle: MapScene3D } | null;
    ground: {
      field: FeatureGround["field"];
      min: number;
      max: number;
    } | null;
    posts: boolean;
    standOn: ((pos: { x: number; z: number }) => number) | null;
    worldWidth: number;
    worldHeight: number;
  },
  set: MapFeatureSet | null | undefined,
  visible: boolean,
) {
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const [layer, setLayer] = useState<FeaturesLayer | null>(null);
  const heights = useMemo(
    () =>
      standOn
        ? { groundAt: standOn, worldWidth, worldHeight }
        : ground && {
            field: ground.field,
            minHeight: ground.min,
            maxHeight: ground.max,
            worldWidth,
            worldHeight,
          },
    [ground, standOn, worldWidth, worldHeight],
  );
  const heightsRef = useRef(heights);
  heightsRef.current = heights;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the size is a trigger
  useEffect(() => {
    if (!stage || !ground || !set || !heightsRef.current) return;
    const built = createFeaturesLayer(stage.handle, heightsRef.current, {
      posts,
    });
    built.root.visible = visibleRef.current;
    void built.draw(set);
    setLayer(built);
    return () => {
      built.dispose();
      setLayer(null);
      stage.handle.render();
    };
  }, [stage, ground, set, posts, worldWidth, worldHeight]);
  // Rooms that change move what stands in them, and nothing goes off the view for it.
  useEffect(() => {
    if (heights) layer?.stand(heights);
  }, [layer, heights]);
  useEffect(() => {
    layer?.setVisible(visible);
  }, [layer, visible]);
}

/** The buttons that move the view, beside the full screen button and of its size. */
function ViewButtons({
  above,
  onToggleAbove,
  onShowWhole,
}: {
  above: boolean;
  onToggleAbove: () => void;
  onShowWhole: () => void;
}) {
  const { t } = useLingui();
  const whole = t`Show the whole map`;
  const fromAbove = t`Look from above`;
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="icon"
            variant="outline"
            className="size-8.25 bg-card/80 backdrop-blur"
            onClick={onShowWhole}
            // The tooltip is out of a screen reader's reach.
            aria-label={whole}
          >
            <Focus className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{whole}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="icon"
            variant={above ? "default" : "outline"}
            className={cn("size-8.25", !above && "bg-card/80 backdrop-blur")}
            onClick={onToggleAbove}
            aria-label={fromAbove}
            aria-pressed={above}
          >
            <ArrowDownToDot className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{fromAbove}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * A small 3D terrain preview: the heightmap drives vertex displacement and the
 * diffuse texture is draped over it. Vertical scale is physically correct — it
 * comes from the same `minHeight`/`maxHeight` the compile uses, so a flat height
 * range renders as flat terrain (no exaggeration). Optional flat water plane at
 * world height 0 and a wireframe toggle. Orbit/zoom via the mouse.
 */
export function MapPreview3D({
  heightmapPath,
  texturePath,
  heightSrc,
  heightWords: ownWords,
  liveHeights,
  everyHeight = false,
  heightRange,
  textureSrc,
  groundArt = null,
  groundPatches = null,
  seaFloor = null,
  materials = null,
  groundPaint = null,
  landformPaint = null,
  rulesOff = null,
  shoreNear = null,
  groundLift = null,
  detailSrc,
  splats,
  minHeight: ownMin,
  maxHeight: ownMax,
  worldWidth,
  worldHeight,
  appearance,
  skyboxSrc,
  starry = false,
  className,
  autoSpin,
  interactive = true,
  chrome = true,
  mapTools = true,
  framed = true,
  showSky = true,
  showClouds = true,
  forceWireframe = false,
  enableZoom = true,
  enablePan = true,
  initialWater,
  water: waterChoice,
  onWaterChange,
  stillWater = false,
  clearAir = false,
  expandBounds,
  keepExpanded = false,
  wholeMap = false,
  piecesPending = false,
  onScene,
  switchesRef,
  onGround,
  features,
  pointFeatures,
  featurePosts = false,
  featuresStandOn = null,
  featureSwitch = true,
}: {
  /** File path to the heightmap image (mapconv flow); resolved via `mc_image_info`. */
  heightmapPath?: string;
  /** File path to the colour/texture image (mapconv flow). */
  texturePath?: string;
  /** Pre-resolved heightmap source (data URL); used instead of `heightmapPath`. */
  heightSrc?: string;
  /** Pre-resolved colour source (data URL); used instead of `texturePath`. */
  textureSrc?: string;
  /** Terrain tiles to draw over the colour. Their heights are in `heightWords`. */
  groundArt?: GroundArt | null;
  /** The author's patches, on a clear picture of the whole map, to lay over the colour and
   *  any tiles. */
  groundPatches?: THREE.Texture | null;
  /** What the bare sea floor is painted as, which is not in the picture either. */
  seaFloor?: SeaFloor | null;
  /** The ground materials that show: what covers the colour, under the tiles, and what the
   *  ground is painted with. */
  materials?: ShownMaterials | null;
  /** How much paint there is, by the squares of `groundPaint.ts`. It lies over the patches. */
  groundPaint?: PaintSquares | null;
  /** The materials of the ramps and paths, which lie under that. */
  landformPaint?: Painted | null;
  /** Where the rules of `materials` are kept off, by the same squares. */
  rulesOff?: PaintSquares | null;
  /** How close the waterline is, by `shore.ts`, for the Shore rule. */
  shoreNear?: Uint8Array | null;
  /** What rooms add to each height of `heightWords`, in elmos, for the rules of `materials`. */
  groundLift?: Float32Array | null;
  /**
   * The detail texture the engine would draw over this map, as a `data:` URL:
   * the map's own `resources.detailTex`, else the engine's default (issue
   * #5862). Null when neither will read, and a grain of the preview's own is
   * drawn instead. Undefined while it is still being read, and no grain is
   * drawn until it lands.
   */
  detailSrc?: string | null;
  /**
   * The map's colour splats, drawn in place of the detail texture as the
   * engine does when the map has both its patterns and its distribution
   * (issue #5863), or its detail normal splats in their place, and its
   * detail normal texture (issue #5864). Null when it has none of them,
   * which leaves the detail texture. Undefined while still being read, and
   * no grain is drawn until it lands.
   */
  splats?: MapSplats | null;
  /**
   * The map's own 16 bit heights, displaced from directly (issue #1730).
   *
   * Preferred over every picture when it is here, because a picture of a
   * heightmap is eight bits deep however it was stored, so gentle slopes
   * collapse into flat steps that shading turns into contour rings. A surface
   * that only draws terrain at a few hundred pixels leaves this out and takes
   * the picture, which is a fraction of the bytes and shows the same thing at
   * that size.
   */
  heightWords?: HeightWords | null;
  /** Heights to show in place of `heightWords` and its range during a drag, which render
   *  this view alone. */
  liveHeights?: LiveHeights;
  /** Draw every height of `heightWords`, and not one for each square of a grid of 512 by 512.
   *  Heights that are not one for each 8 elmos of the map are drawn as without it. */
  everyHeight?: boolean;
  /**
   * What the height texture's 0 and 1 stand for in engine world units, when
   * that is not the map's own `minHeight` and `maxHeight`.
   *
   * The unitsync height picture is rescaled into the window its own samples
   * occupy, so displacing it by the map's pair would flatten every map whose
   * heights do not reach both ends of the 16 bit scale. Ignored when
   * `heightWords` is set, since those are already on the map's own scale.
   */
  heightRange?: { min: number; max: number };
  minHeight: number;
  maxHeight: number;
  worldWidth: number;
  worldHeight: number;
  /** Optional `mapinfo.lua` hints — water colour/visibility, sky, sun. */
  appearance?: MapAppearance | null;
  /** Optional `data:` URL of the map's `atmosphere.skyBox`, a DDS cube map or a
   * PNG or JPG panorama. When it reads it becomes the sky (and the water's
   * reflection); otherwise the sky is built from the mapinfo colours. */
  skyboxSrc?: string | null;
  /** The sky is the stars that Compile writes for a map in space, and not `skyboxSrc`. */
  starry?: boolean;
  className?: string;
  /** Continuous auto-orbit as an `OrbitControls.autoRotateSpeed` multiplier
   * (1 = default). Undefined / 0 = no spin. Disabled under `prefers-reduced-motion`. */
  autoSpin?: number;
  /** Allow pointer orbit/zoom. When false the scene is a non-interactive backdrop
   * (auto-spin still advances). Default true. */
  interactive?: boolean;
  /** Render the surrounding UI chrome (fullscreen button, Water/Wireframe panel,
   * caption). Default true; false for the embedded mission slots. */
  chrome?: boolean;
  /** Show the map tools' controls, the Water and Wireframe panel and the height
   * note, inside the chrome. Default true. False for the replay's 3D mode,
   * where a player watching a match has no use for them (issue #5739). */
  mapTools?: boolean;
  /** Render the default bordered/aspect container. When false the canvas fills its
   * parent (no border/rounded/aspect). Default true. */
  framed?: boolean;
  /** Draw the sky (the skybox, or one built from the mapinfo colours) as the background. When false the canvas
   * stays transparent so it layers over whatever is behind it. Default true. */
  showSky?: boolean;
  /** Draw the high-overcast cloud plane (only when the map defines `cloudColor`).
   * Default true; pass false for the mission previews, which never want clouds.
   * Wireframe renders never draw clouds regardless. */
  showClouds?: boolean;
  /** Wireframe relief render — the displaced mesh is drawn as an unlit uniform-colour
   * grid with no diffuse texture, so it needs only the heightmap. Default false. */
  forceWireframe?: boolean;
  /** Allow dolly/zoom. Default true; false for a fixed-frame preview. */
  enableZoom?: boolean;
  /** Allow panning. Default true; false to lock the target (rotate-only). */
  enablePan?: boolean;
  /** Seed the water toggle explicitly (used when the chrome is hidden); undefined
   * falls back to the map's own water heuristic (and to "no water" for wireframe). */
  initialWater?: boolean;
  /** The Water toggle held by the caller. When given, it replaces the view's own
   * state, so neither the map's heuristic nor `initialWater` moves it. */
  water?: boolean;
  /** Told when the Water toggle is pressed. */
  onWaterChange?: (water: boolean) => void;
  /**
   * Draw the water as a flat sheet instead of rippling it (issue #2292).
   *
   * The ripple is worked out per vertex on the main thread, and on the 241 by
   * 241 water plane that measured at 3.1 ms a frame in the app's own webview,
   * which is a fifth of a 60 Hz frame spent before anything else is drawn. It
   * also holds the whole scene at 60 Hz, because a surface that ripples is a
   * change every frame and there is nothing on demand about that.
   *
   * Worth it on a map being admired, not on one being worked on, so an editing
   * surface asks for still water and gets its idle back. Only the ripple stops.
   * The water is still drawn, still coloured by depth and still reflects.
   */
  stillWater?: boolean;
  /**
   * Skip the haze that a game draws over the map (issue #2332).
   *
   * With a low `atmosphere.fogStart` it is a pale sheet over the whole map from
   * far above. An editing surface that is not about the look of the map asks for
   * clear air. Nothing else about the fogged map changes when this is off,
   * it is simply never attached.
   */
  clearAir?: boolean;
  /** Where the view goes when it is maximised. Without it the view fills the
   * whole window. With it, the view fills `content` and stops above `below`,
   * so the app's bars and whatever sits at the bottom of the page stay in
   * reach. */
  expandBounds?: ExpandBounds;
  /** Escape is for something else now, such as a tool that is on, and does not end full
   *  screen. */
  keepExpanded?: boolean;
  /** Start with the whole map in view, and keep it so while the view changes size,
   * until the author moves the view. With `chrome`, this also offers the buttons that show
   * the whole map again and look at it from above. */
  wholeMap?: boolean;
  /** The models of the walls of rooms are being read. */
  piecesPending?: boolean;
  /** Handed the built scene so a view can add its own content to the map and
   * retune the camera. Called with null when that scene is torn down, which is
   * the point at which anything the view added is already gone. Changing the
   * callback does not rebuild the scene. The latest one is always the one
   * called. */
  onScene?: (handle: MapScene3D | null) => void;
  /** The box with Water and Wireframe, for the Sun tool. */
  switchesRef?: Ref<HTMLDivElement>;
  /**
   * Handed the ground height in elmos at an engine position, read off the same
   * heights the terrain is drawn with, so a view's markers stand on the drawn
   * ground. Called with null when those heights go. The latest callback is the
   * one called.
   */
  onGround?: (
    groundAt: ((pos: { x: number; z: number }) => number) | null,
  ) => void;
  /**
   * The map's features, such as its trees and rocks, to stand on the ground as
   * their models (issue #5838). Not drawn on a wireframe render, which shows
   * the shape of the ground alone.
   */
  features?: MapFeatureSet | null;
  /**
   * What stands on the points of the map's overlays. It is a layer apart from
   * `features`, so a change to one does not build the other again, and the
   * Features switch leaves it alone.
   */
  pointFeatures?: MapFeatureSet | null;
  /**
   * Draw a feature with no model, such as a geothermal vent, as a small post
   * rather than as nothing, so a view of a map being made shows everything the
   * map places.
   */
  featurePosts?: boolean;
  /** The height that the features stand at, in elmos, where that is not the ground of the view, as
   *  in the rooms of a map. */
  featuresStandOn?: ((pos: { x: number; z: number }) => number) | null;
  /**
   * Offer the Features switch among the view's own, which hides what
   * `features` draws. A page with a switch of its own turns this off and
   * passes `features` only while its own is on.
   */
  featureSwitch?: boolean;
}) {
  // Setting-aware reduce-motion (General settings -> Motion & effects), which
  // itself follows the OS preference in its default "system" mode.
  const reduceMotion = useReduceMotion();
  const { t } = useLingui();
  const live = useLiveHeights(liveHeights);
  const heightWords = live ?? ownWords;
  const { minHeight, maxHeight } = live ?? {
    minHeight: ownMin,
    maxHeight: ownMax,
  };
  // The heightmap file read as words, for the mapconv flow, which hands over a
  // path rather than a grid. `heightWords` from the caller wins over it.
  const [pathWords, setPathWords] = useState<HeightWords | null>(null);
  // The mapconv flow's pictures, for a heightmap that would not read as words
  // and for the colour.
  const [pathPicture, setPathPicture] = useState<string | null>(null);
  const [pathTexture, setPathTexture] = useState<string | null>(null);
  // The scene once it is on screen, sky, light and bare ground, before any of
  // the map has arrived. The relief, the colour and the skybox are put on it
  // as each lands.
  const [stage, setStage] = useState<Stage | null>(null);
  // The stage that has a colour on it. It keeps the one it has while the first terrain
  // tiles are drawn on it.
  const [colourOnStage, setColourOnStage] = useState<Stage | null>(null);
  // Apart, because the heights can come after the texture has failed.
  const [heightsFailed, setHeightsFailed] = useState(false);
  const [textureFailed, setTextureFailed] = useState(false);
  const [ownWater, setWater] = useState(true);
  const water = waterChoice ?? ownWater;
  const [wireframe, setWireframe] = useState(false);
  const [showFeatures, setShowFeatures] = useState(true);
  // The heights the stage is displacing by, read on the CPU so the features
  // stand on the ground that is drawn rather than on a second reading of it.
  const [ground, setGround] = useState<{
    stage: Stage;
    field: HeightField;
    min: number;
    max: number;
  } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const expandedStyle = useExpandedFrame(expandBounds, expanded);

  const containerRef = useRef<HTMLDivElement | null>(null);
  // Set by the scene effect; the toggle effects mutate through them.
  const materialRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const waterRef = useRef<THREE.Mesh | null>(null);
  const renderRef = useRef<(() => void) | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  // Read at hand-over and hand-back time rather than captured by the build, so a
  // caller passing an inline callback neither rebuilds the scene nor gets a
  // stale closure back.
  const onSceneRef = useRef(onScene);
  onSceneRef.current = onScene;
  // Whether a view has the scene now, so it is withdrawn exactly once.
  const handedOverRef = useRef(false);
  // Mirror current toggle state so a freshly (re)built scene starts consistent.
  const wantWater = useRef(water);
  wantWater.current = water;
  const wantWire = useRef(wireframe);
  wantWire.current = wireframe;
  // Stable signature of the appearance fields baked into the scene, so the build
  // effect rebuilds when they change (the prop's object identity does not).
  const appSig = JSON.stringify([
    !appearance,
    appearance?.waterColor,
    appearance?.waterAlpha,
    appearance?.skyColor,
    appearance?.sunColor,
    appearance?.skySunColor,
    appearance?.voidWater,
    appearance?.fogColor,
    appearance?.cloudColor,
    appearance?.cloudDensity,
    appearance?.groundAmbientColor,
    appearance?.groundDiffuseColor,
    appearance?.waterAbsorb,
    appearance?.waterBaseColor,
    appearance?.waterMinColor,
    appearance?.waterPlaneColor,
    appearance?.fogStart,
    appearance?.fogEnd,
    skyboxSrc,
    starry,
  ]);

  const heightsVersion = useImageVersion(heightmapPath);
  const textureVersion = useImageVersion(texturePath);

  // The mapconv flow hands over file paths, which are read here. The content
  // flow hands over data URLs and words, which need nothing more. Relief and
  // colour are read separately, so each goes on the map as soon as it lands
  // rather than both waiting on the slower one.
  //
  // The relief comes off the heightmap's own 16 bit words rather than a picture
  // of them, because the picture would arrive eight bits deep and band the
  // author's own terrain before they compiled it (issue #1730).
  // biome-ignore lint/correctness/useExhaustiveDependencies: the version is the trigger to read again
  useEffect(() => {
    setPathWords(null);
    setPathPicture(null);
    setHeightsFailed(false);
    if (heightWords || heightSrc || !heightmapPath) return;
    let cancelled = false;
    (async () => {
      try {
        const words = await getHeightWords(heightmapPath, GRID_MAX);
        if (!cancelled) setPathWords(words);
        return;
      } catch (why) {
        // The relief is the one input with something to fall back to. A
        // picture of the heightmap is what shipped before #1730: eight bits
        // and prone to banding, but a preview rather than none. Said out loud
        // because a silent downgrade is one nobody ever fixes.
        console.warn(
          `could not read ${heightmapPath} as heights, drawing a picture of it instead`,
          why,
        );
      }
      try {
        const picture = await getImageInfo(heightmapPath, HEIGHT_MAX);
        if (!cancelled) setPathPicture(picture.thumb);
      } catch {
        if (!cancelled) setHeightsFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [heightmapPath, heightSrc, heightWords, heightsVersion]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the version is the trigger to read again
  useEffect(() => {
    setPathTexture(null);
    setTextureFailed(false);
    // A wireframe render uses no diffuse texture, so it never asks for one.
    if (forceWireframe || textureSrc || !texturePath) return;
    let cancelled = false;
    getImageInfo(texturePath, TEXTURE_MAX)
      .then((t) => {
        if (!cancelled) setPathTexture(t.thumb);
      })
      .catch(() => {
        if (!cancelled) setTextureFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [texturePath, textureSrc, forceWireframe, textureVersion]);

  // What the relief and the colour come from, once each is known. The words
  // win over every picture.
  const grid = heightWords ?? pathWords;
  const heightPicture = grid ? null : (heightSrc ?? pathPicture);
  const colourSrc = forceWireframe ? null : (textureSrc ?? pathTexture);
  // What the height texture's 0 and 1 mean. The map's own words are already
  // on the map's scale. A picture of them may have been rescaled into a
  // narrower window and carries its own pair (issue #1730).
  const reliefMin = grid ? minHeight : (heightRange?.min ?? minHeight);
  const reliefMax = grid ? maxHeight : (heightRange?.max ?? maxHeight);

  // Build the three.js scene from the loaded maps + dimensions. The scene is
  // torn down on any dependency change or unmount. The canvas and its GL
  // context stay across a change and go on unmount.
  useCanvas3D(
    containerRef,
    ({ renderer, host }) => {
      if (worldWidth <= 0 || worldHeight <= 0) return;

      let cancelled = false;
      const disposables: { dispose(): void }[] = [];
      let controls: OrbitControls | undefined;
      let fitCamera: ((width: number, height: number) => void) | undefined;
      let animationFrame: number | undefined;
      let spinStart: (() => void) | undefined;
      let spinEnd: (() => void) | undefined;
      // Torn down in `dispose` when the wheel gate below was actually set up
      // (`interactive && enableZoom`).
      let stopWheelGate: (() => void) | undefined;

      const longest = Math.max(worldWidth, worldHeight);
      const s = BASE / longest;
      const planeW = worldWidth * s;
      const planeH = worldHeight * s;
      // The height range the ground is lifted by. Flat at 0 until the relief
      // arrives, then the relief's own pair.
      let reliefLow = 0;
      let reliefHigh = 0;

      {
        const scene = new THREE.Scene();
        // The sky of the mapinfo colours, up straight away. The map's
        // own skybox replaces it when it arrives and reads (`setSky`).
        // `showSky=false` stays transparent, so the canvas layers over
        // whatever is behind it.
        let shownWith = appearance;
        let builtSky = showSky ? gameSkyTexture(appearance) : null;
        if (builtSky) scene.background = builtSky;
        disposables.push({ dispose: () => builtSky?.dispose() });
        let skyCube: THREE.WebGLCubeRenderTarget | undefined;
        disposables.push({ dispose: () => skyCube?.dispose() });

        const segments = forceWireframe ? WIRE_SEGMENTS : SEGMENTS;
        const geo = new THREE.PlaneGeometry(planeW, planeH, segments, segments);
        geo.rotateX(-Math.PI / 2); // lie flat in XZ; displacement then runs along +Y
        disposables.push(geo);

        // The second, fine grid that a map drawn with every height has (`fineGrid.ts`).
        const [across, down] = [worldWidth, worldHeight].map((side) =>
          everyHeight &&
          !forceWireframe &&
          // Places between two heights are read from the texture.
          renderer.extensions.has("OES_texture_float_linear") &&
          side / 8 < renderer.capabilities.maxTextureSize
            ? fineSide(side / 8)
            : null,
        );
        const reliefUv = { value: new THREE.Vector4(1, 1, 0, 0) };
        const fineGrid: FineGrid | undefined =
          across && down
            ? {
                uniforms: {
                  reliefUv,
                  fineRect: { value: new THREE.Vector4() },
                  squares: {
                    value: new THREE.Vector2(across.squares, down.squares),
                  },
                  coarseStep: {
                    value: new THREE.Vector2(
                      across.coarseStep,
                      down.coarseStep,
                    ),
                  },
                },
              }
            : undefined;
        if (fineGrid) flagGrid(geo, 0);

        // `voidWater` maps (asteroid/space) render nothing below the sea plane: the
        // engine shows the skybox through it. Emulate that by clipping the terrain at
        // world y = 0 (keep y >= 0), so submerged geometry is discarded rather than
        // drawn as solid ground. Clipping is opt-in per material via `clippingPlanes`
        // + `renderer.localClippingEnabled`, set on the shared canvas below.
        const voidWater = appearance?.voidWater === true;
        const voidClip = voidWater
          ? [new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)]
          : undefined;

        // A wireframe relief drops the diffuse texture entirely and draws the mesh as
        // an unlit uniform-colour grid, so the displaced geometry reads as the terrain
        // shape on its own.
        // three logs a warning for any option handed to a material with undefined
        // behind it, so the optional ones are spread in only when they have a value.
        // Until the colour arrives the ground is a plain grey, lit like the
        // map will be.
        const bareGround = forceWireframe ? 0x8fb3c9 : 0x8c8c8c;
        const material = new THREE.MeshStandardMaterial({
          color: bareGround,
          roughness: 1,
          metalness: 0,
          wireframe: forceWireframe || wantWire.current,
          ...(voidClip ? { clippingPlanes: voidClip } : {}),
        });
        // The detail texture, patched into the standard material the way the
        // engine's SMFFragProg.glsl draws it: tiled once every 50 elmos, each
        // texel taken from 0..1 to -1..+1 and added to the colour before
        // lighting, so mid grey changes nothing. The engine adds to the
        // texture's own values, which three has already turned linear, so the
        // sum is made on the colour turned back. Only on while there is a
        // colour to add to, so never on the wireframe, and `detailOn` holds it
        // off until a detail texture lands.
        //
        // Colour splats replace it when the map has them, as in the engine's
        // GetDetailTextureColor: each channel of the pattern texture tiles at
        // its own scale of world units and goes to -1..+1 on its own, then the
        // distribution, stretched over the whole map and scaled by each
        // channel's strength, weighs the four into one grey to add.
        //
        // Detail normal splats replace both, as in the engine's
        // GetSplatDetailTextureNormal and main(): the same distribution weighs
        // four tangent space normal maps, and their sum is turned into the
        // world by a frame built on the ground's normal and mixed into it, so
        // the bumps catch the sun. With alpha on, the weighed alpha is the
        // detail colour, else there is none. The map's detail normal texture,
        // stretched over the whole map, is mixed in first by its own alpha.
        // Every map's ground is lit by a normal from the relief, as the
        // engine's is from its normals texture, and the detail normals' frame
        // turns with it.
        const dntsOn = { value: 0 };
        const dntsAlpha = { value: 0 };
        const dntsSlots = { value: new THREE.Vector4() };
        const dntsNormals = [0, 1, 2, 3].map(() => ({
          value: null as THREE.Texture | null,
        }));
        const blendOn = { value: 0 };
        const blendNormal: { value: THREE.Texture | null } = { value: null };
        const reliefMap: { value: THREE.Texture | null } = { value: null };
        const reliefOn = { value: 0 };
        const reliefTexel = { value: new THREE.Vector2(1, 1) };
        const reliefScale = { value: 0 };
        // The painted floor of a sea from Total Annihilation is drawn under the light
        // and tint it was painted for.
        const painted = paintedSea(appearance);
        // Any other sea floor is drawn under the water by the engine's own rule.
        const engine = engineSea(appearance);
        const waterOn = { value: 0 };
        const seaOn = { value: 0 };
        const seaFloor = { value: new THREE.Vector2() };
        const noTiles = tileSeaTexture(null);
        disposables.push(noTiles);
        const tileSeas: { value: THREE.Texture } = { value: noTiles };
        const floorOn = { value: 0 };
        const floorColour = { value: new THREE.Vector3() };
        const floorPattern = { value: 0 };
        const floorMap: { value: THREE.Texture | null } = { value: null };
        const coverLayer = { value: 0 };
        const coverLie = { value: new THREE.Matrix2() };
        const materialMap: { value: THREE.DataArrayTexture | null } = {
          value: null,
        };
        const cellLayer = { value: 0 };
        const wallLayer = { value: 0 };
        const laidRough: { value: number[] } = { value: [] };
        const laidTones: { value: number[] } = { value: [] };
        const laidGaps: { value: number[] } = { value: [] };
        const paintMap: { value: THREE.DataArrayTexture | null } = {
          value: null,
        };
        const paintLayers: { value: number[] } = { value: [] };
        const paintLies: { value: number[] } = { value: [] };
        const rulesPlane = { value: 0 };
        const ruleLayers = { value: new THREE.Vector3() };
        const ruleLies: { value: number[] } = { value: [] };
        const ruleSlopes = { value: new THREE.Vector2() };
        const ruleShore = { value: new THREE.Vector2() };
        const patchOn = { value: 0 };
        const patchMap: { value: THREE.Texture | null } = { value: null };
        // A shader reads 16 textures at most, so the kinds of detail share these two, as only
        // one kind is drawn. `detailMap` is the detail texture or the colour splats' patterns.
        const detailMap: { value: THREE.Texture | null } = { value: null };
        const splatDistr: { value: THREE.Texture | null } = { value: null };
        const detailOn = { value: 0 };
        const splatOn = { value: 0 };
        const splatScales = { value: new THREE.Vector4() };
        const splatMults = { value: new THREE.Vector4() };
        const roomsCut: { value: THREE.Texture | null } = { value: null };
        const roomSquares = {
          value: new THREE.Vector2(worldWidth, worldHeight).divideScalar(
            SQUARE,
          ),
        };
        const roomsBottom = { value: 0 };
        // three keeps every program it compiled for a material, but only the
        // uniforms of the last compile. So the ground without its picture is
        // given them too, or the picture's program has none when it returns.
        material.onBeforeCompile = (shader) => {
          shader.uniforms.detailMap = detailMap;
          shader.uniforms.detailOn = detailOn;
          shader.uniforms.detailRepeat = {
            value: new THREE.Vector2(...detailTiling(worldWidth, worldHeight)),
          };
          shader.uniforms.splatOn = splatOn;
          shader.uniforms.splatDistr = splatDistr;
          shader.uniforms.splatScales = splatScales;
          shader.uniforms.splatMults = splatMults;
          shader.uniforms.mapWorld = {
            value: new THREE.Vector2(worldWidth, worldHeight),
          };
          shader.uniforms.dntsOn = dntsOn;
          shader.uniforms.dntsAlpha = dntsAlpha;
          shader.uniforms.dntsSlots = dntsSlots;
          dntsNormals.forEach((u, i) => {
            shader.uniforms[`dntsNormal${i + 1}`] = u;
          });
          shader.uniforms.blendOn = blendOn;
          shader.uniforms.blendNormal = blendNormal;
          shader.uniforms.reliefMap = reliefMap;
          shader.uniforms.reliefOn = reliefOn;
          shader.uniforms.reliefTexel = reliefTexel;
          shader.uniforms.reliefScale = reliefScale;
          shader.uniforms.reliefUv = reliefUv;
          shader.uniforms.seaOn = seaOn;
          shader.uniforms.seaFloor = seaFloor;
          shader.uniforms.tileSeas = tileSeas;
          shader.uniforms.floorOn = floorOn;
          shader.uniforms.floorColour = floorColour;
          shader.uniforms.floorPattern = floorPattern;
          shader.uniforms.floorMap = floorMap;
          shader.uniforms.coverLayer = coverLayer;
          shader.uniforms.coverLie = coverLie;
          shader.uniforms.materialMap = materialMap;
          shader.uniforms.cellLayer = cellLayer;
          shader.uniforms.wallLayer = wallLayer;
          shader.uniforms.laidRough = laidRough;
          shader.uniforms.laidTones = laidTones;
          shader.uniforms.laidGaps = laidGaps;
          shader.uniforms.paintMap = paintMap;
          shader.uniforms.paintLayers = paintLayers;
          shader.uniforms.paintLies = paintLies;
          shader.uniforms.rulesPlane = rulesPlane;
          shader.uniforms.ruleLayers = ruleLayers;
          shader.uniforms.ruleLies = ruleLies;
          shader.uniforms.ruleSlopes = ruleSlopes;
          shader.uniforms.ruleShore = ruleShore;
          shader.uniforms.patchOn = patchOn;
          shader.uniforms.patchMap = patchMap;
          shader.uniforms.roomsCut = roomsCut;
          shader.uniforms.roomSquares = roomSquares;
          shader.uniforms.roomsBottom = roomsBottom;
          shader.uniforms.seaLight = { value: painted?.light ?? [1, 1, 1] };
          shader.uniforms.seaTint = { value: painted?.tint ?? [0, 0, 0] };
          shader.uniforms.seaCover = { value: painted?.cover ?? 0 };
          shader.uniforms.planeSize = {
            value: new THREE.Vector2(planeW, planeH),
          };
          if (fineGrid) {
            Object.assign(shader.uniforms, fineGrid.uniforms);
            shader.vertexShader = shader.vertexShader
              .replace(
                "#include <common>",
                `#include <common>${FINE_GRID_VERTEX}
uniform vec2 planeSize;
varying vec3 vGround;`,
              )
              .replace(
                "#include <uv_vertex>",
                `#include <uv_vertex>
vGround = vec3( uv, fineGrid );
if ( fineGrid > 0.5 ) vGround.xy = onFineGrid( mix( fineRect.xy, fineRect.zw, uv ) );
#ifdef USE_MAP
vMapUv = ( mapTransform * vec3( vGround.xy, 1 ) ).xy;
#endif`,
              )
              .replace(
                "#include <begin_vertex>",
                `#include <begin_vertex>
if ( fineGrid > 0.5 ) transformed.xz = vec2( vGround.x - 0.5, 0.5 - vGround.y ) * planeSize;`,
              );
            // The coarse grid goes on under the fine one for a pixel, or its smoothed edge
            // would let what is behind the ground through.
            shader.fragmentShader = shader.fragmentShader
              .replace(
                "#include <common>",
                `#include <common>${FINE_GRID_FRAGMENT}
varying vec3 vGround;`,
              )
              .replace(
                "void main() {",
                `void main() {
vec2 groundPixel = fwidth( vGround.xy );
if ( vGround.z < 0.5 && insideFineGrid( vGround.xy, groundPixel ) ) discard;`,
              );
          }
          if (engine) {
            Object.assign(shader.uniforms, {
              waterOn,
              waterScale: { value: s },
              waterBase: { value: engine.base },
              waterMin: { value: engine.min },
              waterAbsorb: { value: engine.absorb },
            });
            shader.fragmentShader = shader.fragmentShader
              .replace(
                "#include <common>",
                `#include <common>${ENGINE_FLOOR_UNIFORMS}`,
              )
              .replace(
                "#include <opaque_fragment>",
                `#include <opaque_fragment>${ENGINE_FLOOR_CHUNK}`,
              );
          }
          const place = fineGrid ? "vGround" : "uv";
          const heightAt = fineGrid
            ? "vGround.xy * reliefUv.xy + reliefUv.zw"
            : "uv";
          shader.vertexShader = shader.vertexShader
            .replace(
              "#include <common>",
              `#include <common>\nuniform sampler2D reliefMap;${CUT_VERTEX_HEAD}`,
            )
            // `displacementMap` is the same texture, and would be one more of the 16.
            .replace(
              "#include <displacementmap_vertex>",
              `#ifdef USE_DISPLACEMENTMAP
transformed.y += texture2D( reliefMap, ${heightAt} ).x * displacementScale + displacementBias;
#endif`,
            )
            .replace(
              "#include <project_vertex>",
              `${cutVertexChunk(place)}#include <project_vertex>`,
            );
          shader.fragmentShader = shader.fragmentShader
            .replace(
              "#include <common>",
              `#include <common>${CUT_FRAGMENT_HEAD}`,
            )
            .replace(
              "#include <clipping_planes_fragment>",
              `#include <clipping_planes_fragment>${CUT_FRAGMENT_CHUNK}`,
            );
          if (!shader.map) return;
          shader.fragmentShader = shader.fragmentShader
            .replace(
              "#include <common>",
              `#include <common>
uniform float dntsOn;
uniform float dntsAlpha;
uniform vec4 dntsSlots;
uniform sampler2D dntsNormal1;
uniform sampler2D dntsNormal2;
uniform sampler2D dntsNormal3;
uniform sampler2D dntsNormal4;
uniform float blendOn;
uniform sampler2D blendNormal;
uniform sampler2D reliefMap;
uniform float reliefOn;
uniform vec2 reliefTexel;
uniform float reliefScale;
uniform vec4 reliefUv;
uniform vec2 planeSize;
uniform sampler2D detailMap;
uniform vec2 detailRepeat;
uniform float detailOn;
uniform float splatOn;
uniform sampler2D splatDistr;
uniform vec4 splatScales;
uniform vec4 splatMults;
uniform vec2 mapWorld;${PAINTED_SEA_UNIFORMS}${COVER_UNIFORMS}${PATCH_UNIFORMS}`,
            )
            .replace(
              "#include <map_fragment>",
              `#include <map_fragment>
vec4 dntsSum = vec4( 0.0 );
float dntsMix = 0.0;
{
  vec3 detail;
  if ( dntsOn > 0.5 ) {
    vec2 world = vMapUv * mapWorld;
    vec4 cofac = texture2D( splatDistr, vMapUv ) * splatMults;
    dntsMix = min( 1.0, dot( cofac, vec4( 1.0 ) ) );
    // A slot the map does not fill adds nothing.
    cofac *= dntsSlots;
    dntsSum  = ( texture2D( dntsNormal1, world * splatScales.r ) * 2.0 - 1.0 ) * cofac.r;
    dntsSum += ( texture2D( dntsNormal2, world * splatScales.g ) * 2.0 - 1.0 ) * cofac.g;
    dntsSum += ( texture2D( dntsNormal3, world * splatScales.b ) * 2.0 - 1.0 ) * cofac.b;
    dntsSum += ( texture2D( dntsNormal4, world * splatScales.a ) * 2.0 - 1.0 ) * cofac.a;
    dntsSum.y = max( dntsSum.y, 0.01 );
    detail = vec3( dntsAlpha * clamp( dntsSum.a, -1.0, 1.0 ) );
  } else if ( splatOn > 0.5 ) {
    vec2 world = vMapUv * mapWorld;
    vec4 patterns = vec4(
      texture2D( detailMap, world * splatScales.r ).r,
      texture2D( detailMap, world * splatScales.g ).g,
      texture2D( detailMap, world * splatScales.b ).b,
      texture2D( detailMap, world * splatScales.a ).a
    ) * 2.0 - 1.0;
    detail = vec3( dot( patterns, texture2D( splatDistr, vMapUv ) * splatMults ) );
  } else {
    detail = texture2D( detailMap, vMapUv * detailRepeat ).rgb * 2.0 - 1.0;
  }
  vec3 raw = sRGBTransferOETF( diffuseColor ).rgb;${COVER_CHUNK}${TILE_FLOOR_CHUNK}${PATCH_CHUNK}${PAINT_CHUNK}
  raw += detail * detailOn;${PAINTED_SEA_CHUNK}
  diffuseColor.rgb = sRGBTransferEOTF( vec4( max( raw, 0.0 ), 1.0 ) ).rgb;
}`,
            )
            .replace(
              "#include <normal_fragment_maps>",
              `#include <normal_fragment_maps>${GROUND_NORMAL_CHUNK}${PAINTED_SEA_NORMAL_CHUNK}`,
            );
        };
        // A renderer keeps its programs by this and is used by one view after another.
        const programKey = material.customProgramCacheKey();
        const kind = `${fineGrid ? "every height " : ""}${engine ? "water " : ""}`;
        material.customProgramCacheKey = () => kind + programKey;
        disposables.push(material);
        materialRef.current = material;
        const terrain = new THREE.Mesh(geo, material);
        scene.add(terrain);
        if (fineGrid) terrain.frustumCulled = false;
        if (fineGrid && across && down) {
          if (across.coarseStep > 1 || down.coarseStep > 1) {
            const fineGeo = new THREE.PlaneGeometry(
              planeW,
              planeH,
              across.length,
              down.length,
            );
            fineGeo.rotateX(-Math.PI / 2);
            flagGrid(fineGeo, 1);
            disposables.push(fineGeo);
            fineGrid.mesh = new THREE.Mesh(fineGeo, material);
            fineGrid.mesh.frustumCulled = false;
            fineGrid.mesh.visible = false;
            terrain.add(fineGrid.mesh);
          }
        }

        // Translucent water plane at world height 0 (== scene y 0). Subdivided so
        // the animation loop below can ripple its surface.
        const waterGeo = new THREE.PlaneGeometry(
          planeW,
          planeH,
          WATER_SEG,
          WATER_SEG,
        );
        waterGeo.rotateX(-Math.PI / 2);
        // A painted floor already has the colours the sea has in the game (`ta_water.rs`), so
        // a sheet over it would tint them twice. The rest of this look is for a map with
        // nothing known of its water, and `engine` draws every other.
        const waterMat = new THREE.MeshStandardMaterial({
          color: colorFrom(appearance?.waterColor, 0x2f6f9f),
          transparent: true,
          opacity: painted ? 0 : 0.55,
          // Low roughness + the scene environment map (set below) make the surface
          // glossy and mirror-like, so it reads as reflective water rather than a
          // matte sheet; the ripple normals then distort that reflection.
          roughness: 0.1,
          metalness: 0,
          envMapIntensity: 0.1,
        });
        // The two parts of the engine's water. `baseColor`, `minColor` and `absorb` light
        // the ground under it, in the ground's own shader. `surfaceColor` and `surfaceAlpha`
        // are this sheet, which covers little and mirrors the sky.
        // Shared with the shader, so the relief can fill them in when it lands.
        const wHeightTex: { value: THREE.Texture | null } = { value: null };
        const wHeightScale = { value: 0 };
        const wHeightBias = { value: 0 };
        const wOwnSky = { value: 0 };
        if (engine) {
          waterMat.envMapIntensity = 1;
          waterMat.onBeforeCompile = (shader) => {
            Object.assign(shader.uniforms, {
              wHeightTex,
              wHeightScale,
              wHeightBias,
              wPlane: { value: new THREE.Vector2(planeW, planeH) },
              reliefUv,
              wSurface: { value: engine.surface },
              wSurfaceAlpha: { value: engine.alpha },
              wSky: { value: engine.sky },
              wOwnSky,
            });
            shader.vertexShader = shader.vertexShader
              .replace(
                "#include <common>",
                "#include <common>\nvarying vec3 vWaterPos;",
              )
              .replace(
                "#include <project_vertex>",
                "#include <project_vertex>\nvWaterPos = transformed;",
              );
            shader.fragmentShader = shader.fragmentShader
              .replace(
                "#include <common>",
                `#include <common>${ENGINE_SURFACE_UNIFORMS}`,
              )
              .replace(
                "#include <opaque_fragment>",
                `#include <opaque_fragment>${ENGINE_SURFACE_CHUNK}`,
              );
          };
        }
        disposables.push(waterGeo, waterMat);
        const waterMesh = new THREE.Mesh(waterGeo, waterMat);
        // No water until there is relief for it to lie against: on bare flat
        // ground at 0 the two would fight over every pixel.
        waterMesh.visible = false;
        waterMesh.name = WATER_NAME;
        waterRef.current = waterMesh;
        scene.add(waterMesh);
        // Read on each frame, because the Water toggle and the minimap turn the
        // water on and off without a new scene.
        terrain.onBeforeRender = () => {
          seaOn.value = painted && waterMesh.visible ? 1 : 0;
          waterOn.value = waterMesh.visible ? 1 : 0;
        };
        // The material takes what this sets from whichever of the two is drawn first.
        if (fineGrid?.mesh)
          fineGrid.mesh.onBeforeRender = terrain.onBeforeRender;
        // The sea past the edge of the map, shown and hidden with the water. On a painted
        // floor it is the colour of the sea it meets. Else it is what the engine has there
        // with the sheet over it. Without a sky the canvas is see-through past the map, so
        // it has none.
        let outerSeaMat:
          | THREE.MeshStandardMaterial
          | THREE.MeshBasicMaterial
          | undefined;
        let outerSeaMesh: THREE.Mesh | undefined;
        let outerSheet: THREE.Mesh | undefined;
        const outer = !showSky
          ? null
          : painted
            ? outerSea(appearance, starry || !!skyboxSrc)
            : outerFloor(appearance, starry || !!skyboxSrc);
        if (outer) {
          const outerGeo = outerSeaGeometry(planeW, planeH, OUTER_SEA);
          const color = new THREE.Color().setRGB(
            ...outer,
            THREE.SRGBColorSpace,
          );
          const outerMat = painted
            ? new THREE.MeshStandardMaterial({
                color,
                roughness: 1,
                metalness: 0,
              })
            : new THREE.MeshBasicMaterial({ color });
          const outerMesh = new THREE.Mesh(outerGeo, outerMat);
          waterMesh.add(outerMesh);
          if (!painted) {
            const sheet = new THREE.Mesh(
              outerSeaGeometry(planeW, planeH, OUTER_SEA, false),
              waterMat,
            );
            // The two lie on the same places, so this one's depth is made to win.
            outerMat.polygonOffset = true;
            outerMat.polygonOffsetFactor = 1;
            outerMat.polygonOffsetUnits = 1;
            outerMesh.add(sheet);
            outerSheet = sheet;
            disposables.push({ dispose: () => sheet.geometry.dispose() });
          }
          outerSeaMat = outerMat;
          outerSeaMesh = outerMesh;
          disposables.push(outerMat);
          disposables.push({ dispose: () => outerMesh.geometry.dispose() });
        }

        // Ambient fill tinted by the map's ground ambient colour (its non-sun-lit
        // mood); defaults to neutral white when the map doesn't specify one.
        scene.add(
          new THREE.AmbientLight(
            colorFrom(appearance?.groundAmbientColor, 0xffffff),
            0.8,
          ),
        );
        // The engine lights the ground with `groundDiffuseColor`, 0.5 grey when
        // unset (MapInfo.cpp). The white sun here stands for that default, so a
        // map's diffuse is doubled to sit on the same scale.
        const diffuse = appearance?.groundDiffuseColor;
        const sun = new THREE.DirectionalLight(
          diffuse
            ? colorFrom(diffuse, 0xffffff).multiplyScalar(2)
            : colorFrom(appearance?.sunColor, 0xffffff),
          2.2,
        );
        // Light from the map's sun direction, else a default raking angle.
        let litFrom = appearance?.sunDir ?? PREVIEW_SUN_DIR;
        placeSunLight(sun, litFrom);
        scene.add(sun);

        // Optional high overcast from `atmosphere.cloudColor`/`cloudDensity`: a faint
        // translucent plane above the terrain, tinted by the cloud colour with
        // opacity scaled by density. Held above the camera's reach so it never comes
        // between the eye and the map (see the height below). Suppressed for wireframe
        // relief and wherever the caller opts out (`showClouds`, e.g. mission previews).
        // It drifts in the animation loop below (static under reduced motion).
        let cloudTex: THREE.Texture | undefined;
        let cloudMesh: THREE.Mesh | undefined;
        const hasClouds =
          !!appearance?.cloudColor && showClouds && !forceWireframe;
        if (hasClouds) {
          cloudTex = makeProceduralCloud();
          cloudTex.repeat.set(2, 2);
          const cloudMat = new THREE.MeshBasicMaterial({
            color: colorFrom(appearance?.cloudColor, 0xffffff),
            map: cloudTex,
            transparent: true,
            opacity: Math.min(0.35, (appearance?.cloudDensity ?? 0.5) * 0.5),
            depthWrite: false,
            side: THREE.DoubleSide,
            fog: false,
          });
          const cloudGeo = new THREE.PlaneGeometry(planeW * 2, planeH * 2);
          cloudGeo.rotateX(-Math.PI / 2);
          cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
          // Above the camera's max orbit distance (`maxDistance` is BASE * 3) so a
          // top-down or zoomed-out view stays under the clouds. They read as a high
          // ceiling, never a sheet drawn over the map. Raised with the relief.
          scene.add(cloudMesh);
          disposables.push(cloudGeo, cloudMat, cloudTex);
        }
        let covered = { x: 0, z: 0, width: planeW, depth: planeH };
        /** How many times as large the covered area is as the map. */
        const larger = () => Math.max(covered.width, covered.depth) / BASE;
        const placeClouds = () => {
          const peak = Math.max(reliefHigh * s, 0);
          cloudMesh?.position.set(
            covered.x,
            peak + BASE * 3.5 * larger(),
            covered.z,
          );
          cloudMesh?.scale.set(larger(), 1, larger());
        };
        placeClouds();

        renderer.localClippingEnabled = voidWater; // honour the terrain clip plane
        renderer.setClearColor(0x000000, 0); // transparent; the card shows through
        // The haze, whose distances are set for the camera of each frame. Taken off
        // for the reflection capture below, so it never tints the water's environment
        // map.
        const haze = clearAir ? null : mapFog(appearance);
        const fog =
          haze &&
          new THREE.Fog(
            new THREE.Color().setRGB(...haze.colour, THREE.SRGBColorSpace),
          );
        if (fog) drawFogByDistance();
        scene.fog = fog;
        const placeFog = () => {
          if (!fog || !haze) return;
          const { width, depth } = covered;
          const { x, y, z } = camera.position;
          const range = sightRange(
            {
              x: (x - covered.x + width / 2) / s,
              y: y / s,
              z: (z - covered.z + depth / 2) / s,
              down: Math.max(0, -camera.getWorldDirection(looks).y),
            },
            { width: width / s, height: depth / s, lowest: reliefLow },
          );
          fog.near = haze.start * range * s;
          fog.far = haze.end * range * s;
        };
        const cover: MapScene3D["cover"] = (area) => {
          if (cancelled) return;
          covered = area ?? { x: 0, z: 0, width: planeW, depth: planeH };
          const { x, z, width, depth } = covered;
          if (outerSeaMesh) {
            outerSeaMesh.geometry.dispose();
            outerSeaMesh.geometry = outerSeaGeometry(width, depth, OUTER_SEA);
            outerSeaMesh.position.set(x, 0, z);
            if (outerSheet) {
              outerSheet.geometry.dispose();
              outerSheet.geometry = outerSeaGeometry(
                width,
                depth,
                OUTER_SEA,
                false,
              );
            }
          }
          // The camera stands further off too.
          placeClouds();
        };
        // Capture the terrain and sky into a prefiltered environment map, so the
        // water reflects the actual islands and sky (image-based reflection). The
        // water is hidden during the capture and, if the map has no sky colour, a
        // neutral sky is used just for the reflection so glossy water isn't mirror
        // black. Static, not re-rendered on orbit, which is a good approximation
        // for a slowly orbited preview and far cheaper than live planar reflections.
        // Taken again when the relief, the colour or the sky arrives, since each
        // changes what the water would mirror. Only while there is relief, which
        // is when the water can be seen at all.
        // Applied to the water material only (not `scene.environment`), so it never
        // adds image-based light to the terrain, which must match the flat minimap.
        // The features' metal mirrors it as well.
        let envRT: THREE.WebGLRenderTarget | undefined;
        const mirrors = new Set<THREE.MeshStandardMaterial>();
        const mirror = (
          material: THREE.MeshStandardMaterial,
          seen = envRT?.texture,
        ) => {
          if (!seen) return;
          material.envMap = seen;
          material.needsUpdate = true;
        };
        const mirrorAll = (seen?: THREE.Texture) => {
          for (const one of [waterMat, ...mirrors]) mirror(one, seen);
        };
        const reflections: MapScene3D["reflections"] = {
          add: (materials) => {
            for (const one of materials) {
              mirrors.add(one);
              mirror(one);
            }
            return () => {
              for (const one of materials) mirrors.delete(one);
            };
          },
          forMinimap: () => {
            if (!envRT || !builtSky || scene.background !== builtSky)
              return () => {};
            const sky = minimapSkyTexture(shownWith);
            scene.background = sky;
            // Without what other layers stood on the map, which would make the minimap
            // depend on what had loaded when the water last looked.
            const others = scene.children.filter(
              (child) =>
                child.visible &&
                child !== terrain &&
                child !== cloudMesh &&
                !(child as THREE.Light).isLight,
            );
            for (const one of others) one.visible = false;
            const seen = surroundings();
            for (const one of others) one.visible = true;
            scene.background = builtSky;
            sky.dispose();
            mirrorAll(seen.texture);
            return () => {
              mirrorAll();
              seen.dispose();
            };
          },
        };
        let reliefLive = false;
        const surroundings = () => {
          const pmrem = new THREE.PMREMGenerator(renderer);
          const prevBg = scene.background;
          if (!prevBg) scene.background = new THREE.Color(0x9fb8cc);
          scene.fog = null;
          const shown = waterMesh.visible;
          waterMesh.visible = false;
          const marks = [SUN_MARK_NAME, COPIES_NAME].flatMap(
            (name) => scene.getObjectByName(name) ?? [],
          );
          for (const mark of marks) mark.visible = false;
          const next = pmrem.fromScene(scene, 0, 0.1, 1000);
          for (const mark of marks) mark.visible = true;
          scene.background = prevBg;
          scene.fog = fog;
          waterMesh.visible = shown;
          pmrem.dispose();
          return next;
        };
        const captureReflection = () => {
          if (!reliefLive) return;
          const { background } = scene;
          wOwnSky.value = background && background !== builtSky ? 0 : 1;
          const next = surroundings();
          envRT?.dispose();
          envRT = next;
          mirrorAll();
        };
        disposables.push({ dispose: () => envRT?.dispose() });

        // It is kept 2 units or more over the ground, so the near plane clips none. Any
        // nearer, the depth buffer could not tell land a few elmos up from the water.
        const camera = new THREE.PerspectiveCamera(45, 1, 0.5, OUTER_SEA * 2);
        const looks = new THREE.Vector3();
        camera.position.set(0, BASE * 0.7, BASE * 1.0);
        // The canvas is sized from the moment it exists. The camera is the one
        // thing that arrives after the build, so it catches up here.
        fitCamera = (width, height) => {
          camera.aspect = width / height;
          camera.updateProjectionMatrix();
        };

        controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = false;
        controls.target.set(0, 0, 0);
        controls.minDistance = BASE * 0.12;
        controls.maxDistance = BASE * 3;
        controls.maxPolarAngle = Math.PI * 0.49;
        controls.enableZoom = enableZoom;
        controls.enablePan = enablePan;
        if (interactive) {
          // Zoom toward the cursor (not the scene centre) and pan with the middle
          // button; orbit stays on the left. Clamp the dolly range and keep the
          // camera above the map plane so you can't zoom through the terrain or
          // drop underneath it.
          controls.zoomToCursor = true;
          controls.mouseButtons = {
            LEFT: THREE.MOUSE.ROTATE,
            MIDDLE: THREE.MOUSE.PAN,
            RIGHT: THREE.MOUSE.PAN,
          };
        } else {
          // Non-interactive backdrop: no pointer input, but `update()` still advances
          // the auto-orbit from the animation loop below.
          controls.enabled = false;
        }
        // Auto-orbit (disabled under reduced motion). `wantSpin` also gates the
        // pause-on-drag listeners so an interactive slot resumes spinning on release.
        // A signed `autoSpin` also picks the direction: a negative value reverses the
        // orbit via a negative `autoRotateSpeed`.
        const wantSpin = autoSpin != null && autoSpin !== 0 && !reduceMotion;
        controls.autoRotate = wantSpin;
        controls.autoRotateSpeed = 2.0 * (autoSpin ?? 1);
        controlsRef.current = controls;
        if (wantSpin && interactive) {
          spinStart = () => {
            if (controls) controls.autoRotate = false;
          };
          spinEnd = () => {
            if (controls) controls.autoRotate = true;
          };
          controls.addEventListener("start", spinStart);
          controls.addEventListener("end", spinEnd);
        }

        // Keep the camera above the terrain's highest point (peak displaced Y is
        // the relief's top times `s`), with a small margin. OrbitControls' distance/angle
        // clamps are relative to the moving zoom-to-cursor target and can't see
        // the surface, so this hard Y floor is what actually stops you zooming
        // under the map. Never below the water plane at y 0. Raised with the relief.
        let camFloor = BASE * 0.02;
        const holdAboveFloor = cameraFloor();
        let everyOn = false;
        /** From 0 to 1 across and down the map, or null for what the camera looks at. */
        let nearTo: { x: number; z: number } | null = null;
        const near: Stage["near"] = (at) => {
          nearTo = at && { x: at.x / worldWidth, z: at.z / worldHeight };
        };
        const placeFineGrid = () => {
          if (!controls || !fineGrid?.mesh || !across || !down) return;
          // The wires of a fine grid would run together to a solid sheet.
          const on = everyOn && !material.wireframe;
          fineGrid.mesh.visible = on;
          const { x, z } = controls.target;
          const at = nearTo ?? { x: x / planeW + 0.5, z: z / planeH + 0.5 };
          const rect = on ? fineRectAt(across, down, at) : NO_RECT;
          fineGrid.uniforms.fineRect.value.fromArray(rect);
        };
        const render = () => {
          // A view that puts its own content on the map asks for a frame when
          // that content changes, including as it goes away. On unmount its
          // effect cleanup runs after this one, by which point the scene's
          // geometries and materials are disposed and the renderer with them,
          // so the frame draws nothing and three re-allocates storage for a
          // texture that already has it (issue #1740).
          if (cancelled) return;
          if (controls) holdAboveFloor(camera, controls.target, camFloor);
          placeFineGrid();
          placeFog();
          renderer.render(scene, camera);
        };
        renderRef.current = render;
        controls.addEventListener("change", render);

        // Terrain under the pointer zooms and a miss scrolls the page, with no
        // click needed first (issue #2331). OrbitControls listens for `wheel`
        // on the canvas and always calls `preventDefault`, so a capture-phase
        // listener on `host` is what can stop an event reaching it. `groundHit`
        // in `wheelGate.ts` decides the hit. Skipped entirely when a wheel
        // could never zoom anyway, so a preview with `enableZoom={false}` pays
        // nothing for a gate it does not need.
        //
        // A hit is held and replayed once a frame as one synthesised event
        // (issue #2341, see `WheelCoalescer`). `synthetic` lets that replay
        // straight through rather than gating and folding it again, since it
        // re-enters at `host` on the way down to the canvas.
        if (interactive && enableZoom) {
          const raycaster = new THREE.Raycaster();
          const pointer = new THREE.Vector2();
          const coalescer = new WheelCoalescer();
          const synthetic = new WeakSet<WheelEvent>();
          let wheelFrame: number | undefined;
          const flushWheel = () => {
            wheelFrame = undefined;
            const sample = coalescer.take();
            if (!sample || cancelled) return;
            const replay = new WheelEvent("wheel", {
              deltaY: sample.deltaY,
              deltaMode: sample.deltaMode,
              clientX: sample.clientX,
              clientY: sample.clientY,
              ctrlKey: sample.ctrlKey,
              bubbles: true,
              cancelable: true,
            });
            synthetic.add(replay);
            renderer.domElement.dispatchEvent(replay);
          };
          const onWheel = (event: WheelEvent) => {
            if (synthetic.has(event)) return;
            const rect = renderer.domElement.getBoundingClientRect();
            pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
            pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
            raycaster.setFromCamera(pointer, camera);
            const hit = groundHit(
              raycaster.ray.origin,
              raycaster.ray.direction,
              ((reliefLow + reliefHigh) / 2) * s,
              covered.width / 2,
              covered.depth / 2,
              covered.x,
              covered.z,
            );
            if (!hit) {
              event.stopPropagation();
              return;
            }
            // Block the page scroll OrbitControls would otherwise have
            // prevented itself, then hold the event back for the next frame.
            event.preventDefault();
            event.stopPropagation();
            const needsFlush = coalescer.push({
              deltaY: event.deltaY,
              deltaMode: event.deltaMode,
              clientX: event.clientX,
              clientY: event.clientY,
              ctrlKey: event.ctrlKey,
            });
            if (needsFlush) wheelFrame = requestAnimationFrame(flushWheel);
          };
          host.addEventListener("wheel", onWheel, {
            capture: true,
            passive: false,
          });
          stopWheelGate = () => {
            host.removeEventListener("wheel", onWheel, { capture: true });
            if (wheelFrame !== undefined) cancelAnimationFrame(wheelFrame);
          };
        }

        // Animated water ripples. Skipped under `prefers-reduced-motion`, which
        // leaves the water still.
        const rippleWater = waterRipples(waterGeo);
        // One continuous loop drives both the ripples and the auto-orbit; it idles
        // (renders nothing) whenever neither is active, so a static, dry, non-spinning
        // preview stays on-demand. `controls.autoRotate` is read live so the editor's
        // spin-speed changes and the pause-on-drag listeners take effect without a
        // rebuild. Skipped entirely under `prefers-reduced-motion`.
        if (!reduceMotion) {
          const animate = () => {
            animationFrame = requestViewFrame(animate);
            const spinning = !!controls?.autoRotate;
            // Still water is water like any other, it just never changes, so it
            // is no longer a reason to draw a frame (issue #2292).
            const rippling = !stillWater && !!waterRef.current?.visible;
            if (!spinning && !rippling && !cloudTex) return;
            if (rippling) rippleWater(viewNow() / 1000);
            // Drift the overcast slowly across the sky.
            if (cloudTex) {
              cloudTex.offset.x += 0.00002;
              cloudTex.offset.y += 0.00001;
            }
            // `update()` advances the orbit and fires "change" → render(); a
            // water- or cloud-only frame renders directly.
            if (spinning) controls?.update();
            else render();
          };
          animationFrame = requestViewFrame(animate);
        }

        const cuts: RoomGroundCut[] = [];
        /** Takes the sheet of a dry map, which lies under all of its land, off the view while
         *  rooms take land away. The sea past the map is not part of it. */
        const showSheet = () =>
          waterMesh.layers.set(cuts.length > 0 && reliefLow >= 0 ? 1 : 0);
        /** Everything about the ground that hangs on the heights it is between. */
        const setRange = (low: number, high: number) => {
          reliefLow = low;
          reliefHigh = high;
          material.displacementScale = (high - low) * s;
          material.displacementBias = low * s;
          reliefScale.value = material.displacementScale;
          seaFloor.value.set(low, high - low);
          wHeightScale.value = high - low;
          wHeightBias.value = low;
          const peak = Math.max(high * s, 0);
          camFloor = peak + BASE * 0.02;
          placeClouds();
          // Ground that is level with the sea and never under it lies on the
          // sheet, and the two would flicker. The engine draws no water there.
          waterMesh.position.y = low < 0 ? 0 : -DRY_SEA_DROP;
          showSheet();
          // Whether the map has water, whatever the Water toggle says, for the
          // minimap.
          waterMesh.userData.onMap = reliefLive && !voidWater && low < 0;
        };
        const moveRelief: Stage["moveRelief"] = (min, max) => {
          if (cancelled || !reliefLive) return;
          setRange(min, max);
          render();
        };
        const reflect: Stage["reflect"] = () => {
          if (cancelled) return;
          captureReflection();
          render();
        };
        const setRelief: Stage["setRelief"] = (relief) => {
          if (cancelled) return;
          material.displacementMap = relief?.tex ?? null;
          reliefMap.value = relief?.tex ?? null;
          reliefOn.value = relief ? 1 : 0;
          reliefLive = !!relief;
          everyOn = !!relief?.every;
          reliefUv.value.fromArray(
            everyOn && across && down
              ? reliefUvOf(across.squares, down.squares)
              : WHOLE_TEXTURE,
          );
          placeFineGrid();
          setRange(relief?.min ?? 0, relief?.max ?? 0);
          const size = relief?.tex.image as
            | { width?: number; height?: number }
            | undefined;
          reliefTexel.value.set(
            1 / (size?.width || 1),
            1 / (size?.height || 1),
          );
          material.needsUpdate = true;
          wHeightTex.value = relief?.tex ?? null;
          waterMesh.visible = reliefLive && wantWater.current;
          captureReflection();
          render();
        };
        const setColour: Stage["setColour"] = (colour) => {
          if (cancelled) return;
          const on = !!colour && !forceWireframe;
          material.map = on ? colour : null;
          material.color.set(on ? 0xffffff : bareGround);
          material.needsUpdate = true;
          captureReflection();
          render();
        };
        let laidDetail: THREE.Texture | null = null;
        let laidColour: SplatTextures | null = null;
        let laidNormals: NormalSplatTextures | null = null;
        // Which kind the map draws, whatever order they land and leave in. The grain is on
        // while that one has landed.
        const layDetail = () => {
          dntsOn.value = laidNormals ? 1 : 0;
          splatOn.value = laidColour ? 1 : 0;
          detailMap.value = laidColour?.detail ?? laidDetail;
          splatDistr.value = (laidNormals ?? laidColour)?.distribution ?? null;
          detailOn.value = laidNormals || detailMap.value ? 1 : 0;
        };
        const setDetail: Stage["setDetail"] = (detail) => {
          if (cancelled) return;
          laidDetail = detail;
          layDetail();
          captureReflection();
          render();
        };
        const setSplats: Stage["setSplats"] = (splats) => {
          if (cancelled) return;
          laidColour = splats;
          if (splats) {
            splatScales.value.set(...splats.texScales);
            splatMults.value.set(...splats.texMults);
          }
          layDetail();
          captureReflection();
          render();
        };
        const setNormalSplats: Stage["setNormalSplats"] = (splats) => {
          if (cancelled) return;
          laidNormals = splats;
          dntsAlpha.value = splats?.alpha ? 1 : 0;
          dntsNormals.forEach((u, i) => {
            u.value = splats?.normals[i] ?? null;
          });
          dntsSlots.value.set(
            ...([0, 1, 2, 3].map((i) => (splats?.normals[i] ? 1 : 0)) as [
              number,
              number,
              number,
              number,
            ]),
          );
          if (splats) {
            splatScales.value.set(...splats.texScales);
            splatMults.value.set(...splats.texMults);
          }
          layDetail();
          captureReflection();
          render();
        };
        const setSplatChannels: Stage["setSplatChannels"] = (channels) => {
          if (cancelled) return;
          splatScales.value.set(...channels.texScales);
          splatMults.value.set(...channels.texMults);
          captureReflection();
          render();
        };
        const setDetailNormal: Stage["setDetailNormal"] = (normal) => {
          if (cancelled) return;
          blendNormal.value = normal;
          blendOn.value = normal ? 1 : 0;
          captureReflection();
          render();
        };
        const setSky: Stage["setSky"] = (sky) => {
          if (cancelled || !showSky) return;
          skyCube?.dispose();
          skyCube =
            sky && "isCubeTexture" in sky
              ? unmirroredSky(renderer, sky as THREE.CubeTexture)
              : undefined;
          scene.background = skyCube?.texture ?? sky ?? builtSky;
          captureReflection();
          render();
        };
        const setSun: Stage["setSun"] = (next) => {
          const dir = next?.sunDir ?? PREVIEW_SUN_DIR;
          if (cancelled || dir.join() === litFrom.join()) return;
          litFrom = dir;
          placeSunLight(sun, dir);
          if (builtSky) {
            const old = builtSky;
            shownWith = next;
            builtSky = gameSkyTexture(next);
            if (scene.background === old) scene.background = builtSky;
            old.dispose();
          }
          captureReflection();
          render();
        };
        const setTileSeas: Stage["setTileSeas"] = (seas) => {
          if (cancelled) return;
          tileSeas.value = seas ?? noTiles;
        };
        const setSeaFloor: Stage["setSeaFloor"] = (floor, pattern) => {
          if (cancelled) return;
          floorOn.value = floor ? 1 : 0;
          if (floor) floorColour.value.set(...fraction(floor.colour));
          floorMap.value = pattern;
          floorPattern.value = patternNumber(pattern && floor?.kind);
          captureReflection();
          render();
        };
        const setMaterials: Stage["setMaterials"] = (materials) => {
          if (cancelled) return;
          const { cover, paint, rules, cells, walls, laid } = materials ?? {
            ...{ cover: null, paint: null, rules: null },
            ...{ cells: null, walls: null, laid: null },
          };
          const {
            [COVER_DEFINE]: covers,
            [PAINT_DEFINE]: paints,
            [RULES_DEFINE]: ruled,
            [CELLS_DEFINE]: celled,
            [WALLS_DEFINE]: walled,
            [LAID_DEFINE]: laidCount,
            ...others
          } = material.defines ?? {};
          if (
            (covers === undefined) !== (cover === null) ||
            (ruled === undefined) !== (rules === null) ||
            (celled === undefined) !== (cells === null) ||
            (walled === undefined) !== (walls === null) ||
            laidCount !== laid?.rough.length ||
            paints !== paint?.layers
          ) {
            material.defines = {
              ...others,
              ...(cover && { [COVER_DEFINE]: "" }),
              ...(paint && { [PAINT_DEFINE]: paint.layers }),
              ...(rules && { [RULES_DEFINE]: "" }),
              ...(cells !== null && { [CELLS_DEFINE]: "" }),
              ...(walls !== null && { [WALLS_DEFINE]: "" }),
              ...(laid && { [LAID_DEFINE]: laid.rough.length }),
            };
            material.needsUpdate = true;
          }
          materialMap.value = materials?.map ?? null;
          cellLayer.value = cells ?? 0;
          wallLayer.value = walls ?? 0;
          laidRough.value = laid?.rough ?? [];
          laidTones.value = laid?.tones ?? [];
          laidGaps.value = laid?.gaps ?? [];
          if (cover) {
            coverLayer.value = cover.layer;
            coverLie.value = cover.lie;
          }
          paintMap.value = materials?.amounts ?? null;
          paintLayers.value = paint?.materials ?? [];
          paintLies.value = paint?.lies ?? [];
          if (rules) {
            rulesPlane.value = rules.plane;
            ruleLayers.value.fromArray(rules.materials);
            ruleLies.value = rules.lies;
            ruleSlopes.value.fromArray(rules.slopes);
            ruleShore.value.fromArray(rules.shore);
          }
          captureReflection();
          render();
        };
        const layCut = () => {
          const cut = cuts.at(-1);
          const { [CUT_DEFINE]: had, ...others } = material.defines ?? {};
          if ((had === undefined) !== (cut === undefined)) {
            material.defines = { ...others, ...(cut && { [CUT_DEFINE]: "" }) };
            material.needsUpdate = true;
          }
          roomsCut.value = cut?.mask ?? null;
          roomsBottom.value = (cut?.bottom ?? 0) * s;
          showSheet();
        };
        const cutLand: MapScene3D["cutLand"] = (cut) => {
          cuts.push(cut);
          layCut();
          return () => {
            cuts.splice(cuts.indexOf(cut), 1);
            layCut();
          };
        };
        const setPatches: Stage["setPatches"] = (patches) => {
          if (cancelled) return;
          patchMap.value = patches;
          patchOn.value = patches ? 1 : 0;
          captureReflection();
          render();
        };
        const matchOuterSea: Stage["matchOuterSea"] = (
          heightAt,
          isTile,
          colour,
        ) => {
          if (cancelled || !painted || !outer || !outerSeaMat) return;
          let sea = colour && fraction(colour);
          if (!sea) {
            const pixels = smallPicture(material.map?.image);
            if (!pixels) return;
            const { data, width, height } = pixels;
            sea = meanSea(
              painted,
              data,
              width,
              (x, y) => heightAt((x + 0.5) / width, (y + 0.5) / height),
              (x, y) => isTile((x + 0.5) / width, (y + 0.5) / height),
            );
          }
          outerSeaMat.color.setRGB(...(sea ?? outer), THREE.SRGBColorSpace);
          render();
        };
        // The canvas fits the camera and draws the first frame once this
        // returns, so the bare stage is on screen straight away.
        setStage({
          handle: {
            scene,
            camera,
            controls,
            renderer,
            render,
            scale: s,
            planeWidth: planeW,
            planeDepth: planeH,
            terrain,
            water: waterMesh,
            fineGrid,
            cover,
            cutLand,
            reflections,
            sun,
            groundLight: {
              ambient: appearance?.groundAmbientColor ?? [0.5, 0.5, 0.5],
              diffuse: appearance?.groundDiffuseColor ?? [0.5, 0.5, 0.5],
            },
          },
          everyHeight:
            across && down
              ? { width: across.squares + 1, height: down.squares + 1 }
              : null,
          near,
          setRelief,
          moveRelief,
          reflect,
          setColour,
          setDetail,
          setSplats,
          setNormalSplats,
          setSplatChannels,
          setDetailNormal,
          setSky,
          setSun,
          setTileSeas,
          setSeaFloor,
          setMaterials,
          setPatches,
          matchOuterSea,
        });
      }

      return {
        render: () => renderRef.current?.(),
        resize: (width, height) => fitCamera?.(width, height),
        dispose: () => {
          cancelled = true;
          setStage(null);
          // Withdraw the scene first, so a view drops its references to objects
          // that are about to be disposed below.
          if (handedOverRef.current) {
            handedOverRef.current = false;
            onSceneRef.current?.(null);
          }
          if (animationFrame !== undefined) cancelViewFrame(animationFrame);
          stopWheelGate?.();
          if (controls) {
            if (renderRef.current)
              controls.removeEventListener("change", renderRef.current);
            if (spinStart) controls.removeEventListener("start", spinStart);
            if (spinEnd) controls.removeEventListener("end", spinEnd);
            controls.dispose();
          }
          for (const d of disposables) d.dispose();
          materialRef.current = null;
          waterRef.current = null;
          renderRef.current = null;
          controlsRef.current = null;
        },
      };
    },
    // `appearance` is tracked through the stable `appSig`. `autoSpin` and
    // `initialWater` are applied live below, so they seed the build without
    // forcing a rebuild.
    // The relief, the colour and the skybox are not here: they go onto the
    // stage as they arrive, below, without building it again.
    [
      worldWidth,
      worldHeight,
      appSig,
      forceWireframe,
      everyHeight,
      showSky,
      interactive,
      enableZoom,
      enablePan,
      stillWater,
      clearAir,
      reduceMotion,
    ],
    // Nothing to build until the map has a size, so no renderer is made for
    // the steps before that. Nor while a failed read shows words in place of
    // the canvas's element, which is a new one when the read works again.
    worldWidth > 0 && worldHeight > 0 && !heightsFailed && !textureFailed,
  );

  // Which squares show a tile. Before the relief and the colour, which draw the frame.
  useEffect(() => {
    if (!stage) return;
    const seas = groundArt && tileSeaTexture(groundArt);
    stage.setTileSeas(seas);
    return () => seas?.dispose();
  }, [stage, groundArt]);
  useSeaFloorLayer(stage, seaFloor);
  const underCover = useMaterialLayer(
    stage,
    materials,
    groundPaint,
    landformPaint,
    { rulesOff, near: shoreNear },
    worldWidth,
    worldHeight,
  );
  useEffect(() => {
    if (!stage || !groundPatches) return;
    stage.setPatches(groundPatches);
    return () => stage.setPatches(null);
  }, [stage, groundPatches]);
  // The relief, onto the stage as soon as it is here: the map's own words,
  // else a picture of them. The texture is made once for those, so a new height
  // range alone, as a drag of the sea level gives, only lifts the ground anew.
  const laidRef = useRef<{
    stage: Stage;
    tex: THREE.Texture;
    /** What the texture belongs to where it has every height. */
    every: HeightTexture | null;
    field: HeightField | null;
    /** The words the texture was made from. */
    grid: HeightWords | null;
    /** The range the stage was last lifted by. */
    range?: { min: number; max: number };
  } | null>(null);
  const rangeRef = useRef({ min: reliefMin, max: reliefMax });
  rangeRef.current = { min: reliefMin, max: reliefMax };
  const gridRef = useRef(grid);
  gridRef.current = grid;
  const [shownGround] = useState(createShownGround);
  // New words of the same size are written into the texture that is there, so that the
  // view and what stands in it stay as they are (issue #6445).
  const gridSize = grid && `${grid.width}x${grid.height}`;
  const layRelief = useCallback(
    (moved = false) => {
      const laid = laidRef.current;
      if (!laid) return;
      const { min, max } = rangeRef.current;
      laid.range = rangeRef.current;
      if (moved) laid.stage.moveRelief(min, max);
      else
        laid.stage.setRelief({ tex: laid.tex, min, max, every: !!laid.every });
      laid.stage.handle.ground = laid.field
        ? {
            field: laid.field,
            minHeight: min,
            maxHeight: max,
            worldWidth,
            worldHeight,
          }
        : undefined;
      shownGround.changed();
    },
    [worldWidth, worldHeight, shownGround],
  );
  /** Reads the ground as it is drawn, also in a stroke or a drag. */
  const shownHeightAt = useCallback(
    (at: { x: number; z: number }) => {
      const { every, field, range } = laidRef.current ?? {};
      if (!range) return null;
      if (every) return every.heightAt(at, worldWidth, worldHeight, range);
      const { min, max } = range;
      return field
        ? groundHeight(field, at.x, at.z, worldWidth, worldHeight, min, max)
        : null;
    },
    [worldWidth, worldHeight],
  );
  const pictured = useTextures(
    async (keep) => {
      if (!heightPicture) return null;
      const tex = keep(
        await new THREE.TextureLoader().loadAsync(heightPicture),
      );
      tex.colorSpace = THREE.NoColorSpace;
      return { tex, field: pictureField(tex.image) };
    },
    [heightPicture],
    () => setHeightsFailed(true),
  );
  const reliefOn = !!stage && !!(gridSize || pictured);
  useEffect(() => {
    const grid = gridRef.current;
    if (!stage || (!gridSize && !pictured)) return;
    let own: { dispose(): void } | undefined;
    const lay = (
      tex: THREE.Texture,
      field: HeightField | null,
      every: HeightTexture | null = null,
    ) => {
      laidRef.current = { stage, tex, every, field, grid };
      layRelief();
      setGround(field ? { stage, field, ...rangeRef.current } : null);
    };
    const all = stage.everyHeight;
    if (grid && all?.width === grid.width && all.height === grid.height) {
      const every = new HeightTexture(grid, stage.handle.renderer);
      own = every;
      stage.handle.heights = {
        ...all,
        show: (words, rect) => {
          every.show(words, rect);
          shownGround.changed();
        },
        near: stage.near,
      };
      lay(every.texture, every.field(), every);
    } else if (grid) {
      const decimated = decimateHeights(grid, GRID_MAX);
      const tex = heightWordsTexture(decimated, stage.handle.renderer);
      own = tex;
      lay(tex, {
        width: decimated.width,
        height: decimated.height,
        samples: northUpSamples(decimated),
      });
    } else if (pictured) lay(pictured.tex, pictured.field);
    return () => {
      laidRef.current = null;
      setGround((on) => (on?.stage === stage ? null : on));
      stage.setRelief(null);
      stage.handle.ground = undefined;
      stage.handle.heights = undefined;
      stage.near(null);
      own?.dispose();
    };
  }, [stage, gridSize, pictured, layRelief, shownGround]);
  // New words or a new range moves the ground and water at once. What stands on the ground
  // is built again only once the range sits still, so a drag stays smooth.
  useEffect(() => {
    const laid = laidRef.current;
    if (!laid) return;
    const moved = !!grid && laid.grid !== grid;
    if (moved && laid.every) {
      laid.every.lay(grid.words);
      laid.grid = grid;
      laid.field = laid.every.field();
    } else if (moved) {
      const next = decimateHeights(grid, GRID_MAX);
      const { image } = laid.tex as THREE.DataTexture;
      (image.data as Float32Array).set(next.data);
      laid.tex.needsUpdate = true;
      laid.grid = grid;
      const { width, height } = next;
      laid.field = { width, height, samples: northUpSamples(next) };
    }
    if (moved || laid.range?.min !== reliefMin || laid.range.max !== reliefMax)
      layRelief(moved);
    const timer = setTimeout(() => {
      const { stage, field } = laid;
      if (laidRef.current !== laid || !field) return;
      setGround((on) =>
        on?.min === reliefMin && on.max === reliefMax && on.field === field
          ? on
          : { stage, field, min: reliefMin, max: reliefMax },
      );
    }, HEIGHTS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [grid, reliefMin, reliefMax, layRelief]);

  // Once the texture is there, which is made anew for each of the others.
  // biome-ignore lint/correctness/useExhaustiveDependencies: they are the triggers
  useEffect(() => {
    const every = laidRef.current?.every;
    if (!stage || !every) return;
    every.lift(groundLift);
    stage.handle.render();
  }, [groundLift, stage, gridSize, pictured]);

  // The colour, onto the stage as soon as it is here, with any terrain tiles on it.
  const picture = useTextures(
    async (keep) => {
      if (!colourSrc) return null;
      const tex = keep(await new THREE.TextureLoader().loadAsync(colourSrc));
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    },
    [colourSrc],
    () => setTextureFailed(true),
  );
  const colourTex = useGroundArt(
    picture && (underCover ?? picture),
    groundArt,
    () => stage?.handle.render(),
  );
  const colourOn = !!stage && (!!colourTex || colourOnStage === stage);
  useEffect(() => {
    if (!stage || !colourTex) return;
    stage.setColour(colourTex);
    setColourOnStage(stage);
  }, [stage, colourTex]);
  // The rules of Automatic ground follow the heights too.
  const hasRules = materials?.rules !== undefined;
  // What the water mirrors is drawn six times over, so it waits for a change to end.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the tiles and the heights are the triggers
  useEffect(() => {
    if (!stage || (!groundArt && !hasRules)) return;
    const timer = setTimeout(() => stage.reflect(), HEIGHTS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [stage, groundArt, hasRules, grid, groundLift]);
  useEffect(() => {
    if (!stage || !picture) return;
    return () => {
      setColourOnStage((on) => (on === stage ? null : on));
      stage.setColour(null);
    };
  }, [stage, picture]);

  // The detail texture over the colour, tiled to break up its blur up close:
  // the one the engine would draw, else a grain of the preview's own when
  // neither the map's nor the engine's would read. Nothing while it or the
  // map's splats are still being read, so the grain does not change under the
  // viewer.
  const splatsKnown = splats !== undefined;
  const detail = useTextures(
    (keep) => {
      if (detailSrc === undefined || !splatsKnown) return null;
      const lay = (tex: THREE.Texture) => {
        tex.colorSpace = THREE.NoColorSpace;
        return keep(tex);
      };
      if (detailSrc === null) return lay(makeProceduralDetail());
      return new THREE.TextureLoader()
        .loadAsync(detailSrc)
        .then((tex) => {
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          return lay(tex);
        })
        .catch(() => lay(makeProceduralDetail()));
    },
    [detailSrc, splatsKnown],
  );
  useEffect(() => {
    if (!stage || !detail) return;
    stage.setDetail(detail);
    return () => stage.setDetail(null);
  }, [stage, detail]);

  // The map's splats in place of the detail texture, and its detail normal
  // texture, once their textures have loaded. Colour splats need both of
  // theirs, and either failing leaves the detail texture. Detail normal
  // splats take the engine's stand-ins for any that fail: a flat normal for a
  // texture, and the first channel alone for the distribution.
  // The tiling and strength are read apart from the textures, so a change to
  // one loads nothing again.
  const colour = splats?.colour ?? null;
  const normalSrcs = splats?.normals?.normalSrcs;
  const normalWeights = splats?.normals?.distribution.src;
  const normalAlpha = splats?.normals?.alpha ?? false;
  const detailNormalSrc = splats?.detailNormalSrc ?? null;
  const channels = (splats?.normals ?? colour)?.distribution;
  const channelsRef = useRef(channels);
  channelsRef.current = channels;
  useEffect(() => {
    if (stage && channels) stage.setSplatChannels(channels);
  }, [stage, channels]);
  const colourSplats = useTextures(
    async (keep) => {
      if (!colour) return null;
      const [detail, distribution] = await Promise.all([
        loadData(keep, colour.detailSrc, THREE.RepeatWrapping),
        loadData(keep, colour.distribution.src, THREE.ClampToEdgeWrapping),
      ]);
      return { detail, distribution };
    },
    [colour],
  );
  const normalSplats = useTextures(
    async (keep) => {
      if (!normalSrcs) return null;
      const flat = () => keep(onePixel([127, 127, 255, 127]));
      const firstChannel = () => keep(onePixel([255, 0, 0, 0]));
      const [distribution, normals] = await Promise.all([
        normalWeights
          ? loadData(keep, normalWeights, THREE.ClampToEdgeWrapping).catch(
              firstChannel,
            )
          : firstChannel(),
        Promise.all(
          normalSrcs.map((n) =>
            n ? loadData(keep, n, THREE.RepeatWrapping).catch(flat) : flat(),
          ),
        ),
      ]);
      return { distribution, normals };
    },
    [normalSrcs, normalWeights],
  );
  const detailNormal = useTextures(
    (keep) =>
      detailNormalSrc
        ? loadData(keep, detailNormalSrc, THREE.ClampToEdgeWrapping)
        : null,
    [detailNormalSrc],
  );
  useEffect(() => {
    if (!stage || !colourSplats) return;
    stage.setSplats({
      ...colourSplats,
      ...(channelsRef.current as SplatChannels),
    });
    return () => stage.setSplats(null);
  }, [stage, colourSplats]);
  useEffect(() => {
    if (!stage || !normalSplats) return;
    stage.setNormalSplats({
      ...normalSplats,
      alpha: normalAlpha,
      ...(channelsRef.current as SplatChannels),
    });
    return () => stage.setNormalSplats(null);
  }, [stage, normalSplats, normalAlpha]);
  useEffect(() => {
    if (!stage || !detailNormal) return;
    stage.setDetailNormal(detailNormal);
    return () => stage.setDetailNormal(null);
  }, [stage, detailNormal]);

  // The map's own skybox when it ships one that reads. A skybox that will not
  // read says so on the preview rather than looking the same as a map that
  // asked for no sky of its own (issue #1650).
  const skybox = useTextures(
    async (keep) => {
      if (!showSky || !(starry || skyboxSrc)) return null;
      const own: SkyboxLoad =
        starry || !skyboxSrc
          ? { sky: starrySkyTexture() }
          : await loadSkybox(skyboxSrc);
      if (own.sky) keep(own.sky);
      return own;
    },
    [showSky, skyboxSrc, starry],
  );
  const skyProblem = skybox?.problem ?? null;
  useEffect(() => {
    if (!stage || !skybox?.sky) return;
    stage.setSky(skybox.sky);
    return () => stage.setSky(null);
  }, [stage, skybox]);

  // The sun goes onto the built scene, so moving it keeps the camera and the
  // pictures already loaded.
  const sunRef = useRef(appearance);
  sunRef.current = appearance;
  const sunSig = JSON.stringify(appearance?.sunDir);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `sunSig` says the sun moved
  useEffect(() => stage?.setSun(sunRef.current), [stage, sunSig]);

  // The scene goes to a view that puts its own content on it once the ground
  // has its relief, since a layer that lies on the ground copies the relief
  // from the terrain (`heatmapLayer.ts`). New relief hands it over again. The
  // colour changes nothing a layer holds, so it is not waited for.
  useEffect(() => {
    if (!stage || !reliefOn || !onSceneRef.current) return;
    handedOverRef.current = true;
    onSceneRef.current(stage.handle);
    return () => {
      if (!handedOverRef.current) return;
      handedOverRef.current = false;
      onSceneRef.current?.(null);
    };
  }, [stage, reliefOn]);
  const groundOn = ground && ground.stage === stage ? ground : null;
  const seaColour = seaFloor?.colour ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the sea's colour is read from the ground's picture
  useEffect(() => {
    if (!groundOn || !colourOn) return;
    const { field, min, max } = groundOn;
    groundOn.stage.matchOuterSea(
      (u, v) => groundHeight(field, u, v, 1, 1, min, max),
      (u, v) => groundArt !== null && showsTile(groundArt, u, v),
      seaColour,
    );
  }, [groundOn, colourOn, colourTex, groundArt, seaColour]);
  const onGroundRef = useRef(onGround);
  onGroundRef.current = onGround;
  const groundReader = useMemo(() => {
    if (!groundOn) return null;
    const { field, min, max } = groundOn;
    return (pos: { x: number; z: number }) =>
      groundHeight(field, pos.x, pos.z, worldWidth, worldHeight, min, max);
  }, [groundOn, worldWidth, worldHeight]);
  const onTop = useRef({ featuresStandOn, groundReader });
  onTop.current = { featuresStandOn, groundReader };
  /** The same as `shownHeightAt`, but for a room, which hides the land under it. A new one would
   *  take the reading from a pointer that is still. */
  const topHeightAt = useCallback(
    (at: { x: number; z: number }) => {
      const { featuresStandOn, groundReader } = onTop.current;
      const top = featuresStandOn?.(at);
      return top === undefined || top === groundReader?.(at)
        ? shownHeightAt(at)
        : top;
    },
    [shownHeightAt],
  );
  const view = useWholeMapView({
    handle: wholeMap && stage ? stage.handle : null,
    worldWidth,
    worldHeight,
    groundAt: groundReader,
  });
  useEffect(() => {
    if (!groundReader || !onGroundRef.current) return;
    onGroundRef.current(groundReader);
    return () => onGroundRef.current?.(null);
  }, [groundReader]);
  // The map's features, standing on the ground that is drawn, and then what
  // stands on the overlays' points. Each layer is built again when the ground
  // or its own set changes, and not for a wireframe render.
  const standing = {
    stage,
    ground: forceWireframe ? null : groundOn,
    posts: featurePosts,
    standOn: featuresStandOn,
    worldWidth,
    worldHeight,
  };
  useStandingLayer(standing, features, showFeatures);
  useStandingLayer(standing, pointFeatures, true);

  // What is on its way to the ground and not there yet. A wireframe render
  // has no colour to wait for.
  const reliefPending = !reliefOn && !!(grid || heightPicture || heightmapPath);
  const colourPending =
    !colourOn && !forceWireframe && !!(colourSrc || texturePath);

  // Spring's water plane sits at world height 0, so water is only visible where
  // terrain drops below it. Default the toggle off for a "dry" map (lowest point
  // at or above sea level) or one the mapinfo declares `voidWater` — a water plane
  // under entirely-above-water terrain just looks wrong. The user can still switch
  // it back on.
  const hasWater = appearance?.voidWater !== true && minHeight < 0;
  // A wireframe render defaults to no water plane (a solid sheet under a bare mesh
  // reads oddly); an explicit `initialWater` still wins.
  const resolvedWater = initialWater ?? (forceWireframe ? false : hasWater);
  useEffect(() => {
    setWater(resolvedWater);
  }, [resolvedWater]);

  // Apply spin-speed changes to a live scene without rebuilding it (the editor's
  // slider), and keep the reduce-motion preference authoritative.
  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    const wantSpin = autoSpin != null && autoSpin !== 0 && !reduceMotion;
    controls.autoRotate = wantSpin;
    controls.autoRotateSpeed = 2.0 * (autoSpin ?? 1);
    renderRef.current?.();
  }, [autoSpin, reduceMotion]);

  // Live toggles — mutate the existing scene, no rebuild. `forceWireframe` always
  // wins so the mission heightmap slot can't be switched to solid.
  useEffect(() => {
    if (materialRef.current) {
      materialRef.current.wireframe = forceWireframe || wireframe;
      renderRef.current?.();
    }
  }, [wireframe, forceWireframe]);
  useEffect(() => {
    if (waterRef.current) {
      waterRef.current.visible = water && reliefOn;
      renderRef.current?.();
    }
  }, [water, reliefOn]);

  // Esc leaves fullscreen.
  useEffect(() => {
    if (!expanded || keepExpanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.repeat) setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded, keepExpanded]);

  if (heightsFailed || textureFailed) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <ImageOff size={13} /> <Trans>3D preview unavailable.</Trans>
      </p>
    );
  }

  const sky = skyboxNote(skyProblem);

  return (
    <div
      style={expanded ? expandedStyle : undefined}
      className={
        expanded
          ? cn(
              "fixed z-50 overflow-hidden bg-background",
              !expandedStyle && "inset-0",
            )
          : cn(
              framed
                ? "relative aspect-[16/10] max-h-[32rem] w-full overflow-hidden rounded-md border border-border bg-gradient-to-b from-muted/20 to-muted/40"
                : "relative h-full w-full overflow-hidden",
              className,
            )
      }
    >
      <div ref={containerRef} className="absolute inset-0" />

      {chrome && stage && (
        <div className="absolute left-2 top-2 flex gap-1">
          <button
            type="button"
            onClick={() => setExpanded((e) => !e)}
            aria-label={expanded ? t`Exit fullscreen` : t`Fullscreen preview`}
            className="flex items-center justify-center rounded-md border border-border bg-card/80 p-2 text-muted-foreground backdrop-blur transition-colors hover:text-foreground"
          >
            {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
          {wholeMap && (
            <ViewButtons
              above={view.above}
              onToggleAbove={view.toggleAbove}
              onShowWhole={view.showWhole}
            />
          )}
        </div>
      )}

      {!stage && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
          <Loader2 size={22} className="animate-spin opacity-40" />
          {t`Loading map preview…`}
        </div>
      )}

      {chrome && stage && (reliefPending || colourPending || piecesPending) && (
        <p className="pointer-events-none absolute top-2 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded bg-card/70 px-2 py-1 font-mono text-[11px] text-muted-foreground backdrop-blur">
          <Loader2 size={12} className="animate-spin" />
          {reliefPending
            ? t`Loading terrain…`
            : colourPending
              ? t`Loading colour…`
              : t`Loading walls…`}
        </p>
      )}

      {chrome && stage && (
        <>
          {mapTools && (
            <div
              ref={switchesRef}
              // See-through while the mark of the sun is under it (issue #6702).
              className="absolute right-2 top-2 flex flex-col rounded-md border border-border bg-card/80 px-2.5 py-1 text-xs backdrop-blur data-over-sun:not-focus-within:not-hover:opacity-30 data-over-sun:backdrop-blur-none"
            >
              {/* biome-ignore lint/a11y/noLabelWithoutControl: wraps the <Checkbox> control (implicit label association) */}
              <label className="flex items-center gap-2 py-1">
                <Checkbox
                  checked={water}
                  onCheckedChange={(v) => {
                    setWater(v === true);
                    onWaterChange?.(v === true);
                  }}
                />
                <Trans>Water</Trans>
              </label>
              {/* biome-ignore lint/a11y/noLabelWithoutControl: wraps the <Checkbox> control (implicit label association) */}
              <label className="flex items-center gap-2 py-1">
                <Checkbox
                  checked={wireframe}
                  onCheckedChange={(v) => setWireframe(v === true)}
                />
                <Trans>Wireframe</Trans>
              </label>
              {featureSwitch &&
                features &&
                features.placed.length > 0 &&
                !forceWireframe && (
                  // biome-ignore lint/a11y/noLabelWithoutControl: wraps the <Checkbox> control (implicit label association)
                  <label className="flex items-center gap-2 py-1">
                    <Checkbox
                      checked={showFeatures}
                      onCheckedChange={(v) => setShowFeatures(v === true)}
                    />
                    <Trans>Features</Trans>
                  </label>
                )}
            </div>
          )}
          {mapTools && reliefOn && (
            <GroundReadout
              handle={stage.handle}
              heightAt={topHeightAt}
              ground={shownGround}
              worldWidth={worldWidth}
              worldHeight={worldHeight}
              minHeight={minHeight}
              maxHeight={maxHeight}
            />
          )}
          {sky && (
            <p
              title={sky.title}
              className="absolute bottom-2 right-2 flex items-center gap-1.5 rounded bg-card/70 px-2 py-1 font-mono text-[11px] text-muted-foreground backdrop-blur"
            >
              <CloudOff size={12} /> {sky.label}
            </p>
          )}
        </>
      )}
    </div>
  );
}
