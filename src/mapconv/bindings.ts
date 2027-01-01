import { defineCommand } from "@picoframe/plugin-sdk";
import type { Channel } from "@tauri-apps/api/core";
import type {
  DetailNormals,
  MapFeaturesResult,
  SplatChannels,
  UnitModelPiece,
  UnitModelResult,
} from "@/content/bindings";
import type { groundChoices, LayerTexture } from "./groundDetail";
import type {
  AutoGround,
  Detail,
  Landform,
  MapFeature,
  MapPatch,
  Material,
  PlacedTile,
  STROKE_KINDS,
  Strokes,
} from "./mapDoc";
import type { PackageFormat } from "./publishName";
import type { PlacedRooms, RoomStyle } from "./roomGround";
import type { BlendWidth } from "./tileBlend";

/**
 * Typed bindings to `plugin:coilbox-mapconv|*`. The first `defineCommand`
 * argument is the Tauri ACL identifier (crate name minus `tauri-plugin-`).
 * Argument keys are camelCase; Tauri maps them to the crate's snake_case params,
 * and the `CompileOpts`/`DecompileOpts` structs use serde `rename_all =
 * "camelCase"`. Each command returns the inner data of the plugin's `CliResult`
 * envelope (or throws its error message).
 */

/** One streamed output line from a run. */
export interface LogLine {
  stream: "out" | "err";
  line: string;
  /** The tool drew this over the last line of the same stream. */
  replaces?: boolean;
}

export type CompressionType = 1 | 2 | 3 | 4;

export type HeightFilter =
  | "nearest"
  | "bilinear"
  | "lanczos"
  | "median"
  | "flat";

/**
 * A `mapcompile` request. One field per CLI flag. `outDir` is NOT a CLI flag —
 * it is the spawn working directory, kept separate because `-o` must be a bare
 * suffix (mapcompile bakes `<suffix>.smt` into the `.smf`).
 */
export interface CompileOpts {
  maintexture: string; // -t (required)
  outSuffix: string; // -o (required, bare basename)
  heightmap?: string; // -h
  /** How a heightmap larger than needed is shrunk, Nearest when absent. */
  heightFilter?: HeightFilter;
  maxh?: number; // -maxh
  minh?: number; // -minh
  metalmap?: string; // -m
  typemap?: string; // -z
  minimap?: string; // -minimap
  vegmap?: string; // -v
  /** Where the ground shines. Compile makes the engine's texture of it. */
  shinemap?: string;
  compressionType?: CompressionType; // -ct
  ccount?: number; // -ccount
  th?: number; // -th
  noclamp: boolean; // -noclamp
  smooth: boolean; // -smooth
  features?: string; // -features
  mip1?: string; // -mip1
  mip2?: string; // -mip2
  mip3?: string; // -mip3
}

/** Basic map facts parsed from the `.smf` header after a decompile. */
export interface MapInfo {
  mapx: number;
  mapy: number;
  squareSize: number;
  minHeight: number;
  maxHeight: number;
  worldWidth: number;
  worldHeight: number;
}

/**
 * Best-effort subset of a map's `mapinfo.lua` (plus an `.smf`-header height
 * fallback for old maps). Every field may be `null` when not found as a literal.
 * Colours are RGB triples in 0–1; `sunDir` is a direction vector.
 */
export interface MapAppearance {
  name?: string | null;
  description?: string | null;
  author?: string | null;
  version?: string | null;
  minHeight?: number | null;
  maxHeight?: number | null;
  /** `voidWater`: no water plane, terrain below the sea plane shows the skybox. */
  voidWater?: boolean | null;
  /** `voidGround` (engine 92.0+): ground transparent where the diffuse alpha is
   * below `voidAlphaMin`. Surfaced for display; the preview can't reproduce it. */
  voidGround?: boolean | null;
  voidAlphaMin?: number | null;
  /** `extractorRadius`: how far a metal extractor reaches on this map. Absent
   * when `mapinfo.lua` sets none, which the engine reads as 500. */
  extractorRadius?: number | null;
  /** Effective water tint (`surfaceColor`, falling back to `planeColor`). */
  waterColor?: [number, number, number] | null;
  waterAlpha?: number | null;
  /** `water.planeColor` on its own, kept distinct from the merged `waterColor`. */
  waterPlaneColor?: [number, number, number] | null;
  /** Depth-based water colouring (`water.absorb`/`baseColor`/`minColor`). */
  waterAbsorb?: [number, number, number] | null;
  waterBaseColor?: [number, number, number] | null;
  waterMinColor?: [number, number, number] | null;
  /** `water.forceRendering`: when `true`, the engine draws the water also where no ground
   * lies below the sea. `false` is its default, and only `voidWater` takes the water away. */
  forceRendering?: boolean | null;
  skyColor?: [number, number, number] | null;
  fogColor?: [number, number, number] | null;
  /** Where the fog starts, where 1 is as far as the engine draws. */
  fogStart?: number | null;
  /** Where it is full, on the same scale. */
  fogEnd?: number | null;
  cloudColor?: [number, number, number] | null;
  cloudDensity?: number | null;
  sunDir?: [number, number, number] | null;
  sunColor?: [number, number, number] | null;
  /** `atmosphere.sunColor` alone: the colour the engine draws the sky's sun in.
   * `sunColor` prefers `lighting.sunColor`, which the engine ignores. */
  skySunColor?: [number, number, number] | null;
  /** `lighting.*` ground shading colours. */
  groundAmbientColor?: [number, number, number] | null;
  groundDiffuseColor?: [number, number, number] | null;
  groundSpecularColor?: [number, number, number] | null;
  groundShadowDensity?: number | null;
  /** `atmosphere.skyBox` — a DDS cube map (relative to the map root), if any. */
  skyBox?: string | null;
}

/** What a new project starts from. */
export type StartFrom = "images" | "blank" | "generated" | "sample" | "ta";

/** Plugin config, persisted through the frame settings store. */
export interface Config {
  lastTextureDir?: string;
  lastOutDir?: string;
  /** The folder the last new project was made in. */
  lastProjectParent?: string;
  /** What New project started from last. */
  startFrom?: StartFrom;
  /** The Total Annihilation or TA: Kingdoms folder the last map was started
   *  from. */
  lastTaFolder?: string;
  lastSmfDir?: string;
  defaultCompressionType: CompressionType;
  rememberDirs: boolean;
}

/** Which sidecars are bundled — drives the UI's readiness banner. */
export const mcProbe = defineCommand<
  undefined,
  { available: boolean; compile: boolean; decompile: boolean }
>("coilbox-mapconv", "mc_probe");

/** Conventional sibling source files found next to a chosen main texture. */
export const mcSuggestSources = defineCommand<
  { texturePath: string },
  {
    heightmap?: string;
    metalmap?: string;
    typemap?: string;
    minimap?: string;
    vegmap?: string;
    shinemap?: string;
    features?: string;
    mip1?: string;
    mip2?: string;
    mip3?: string;
  }
>("coilbox-mapconv", "mc_suggest_sources");

/**
 * Read a map's `mapinfo.lua` (searching `path`'s folder and its parent; `path`
 * may be a chosen texture file or a decompiled directory). Returns metadata,
 * height range, and appearance hints, falling back to a sibling `.smf` header
 * for the height range when there's no `mapinfo.lua`.
 */
export const mcReadMapinfo = defineCommand<{ path: string }, MapAppearance>(
  "coilbox-mapconv",
  "mc_read_mapinfo",
);

/** The picture of a map's sky. */
export interface MapSkybox {
  dataUrl?: string | null;
  /** What the map's mapinfo.lua calls it. */
  name?: string | null;
}

/**
 * Read a map's `atmosphere.skyBox` DDS (a loose file next to `mapinfo.lua`,
 * searched the same way as `mc_read_mapinfo`) as a raw-bytes `data:` URL for the
 * 3D preview's sky. `dataUrl` is null when the map declares no skybox or the file
 * is missing.
 */
export const mcReadSkybox = defineCommand<{ path: string }, MapSkybox>(
  "coilbox-mapconv",
  "mc_read_skybox",
);

/**
 * One of a map folder's own `resources` textures, such as `detailTex`, decoded
 * to a PNG `data:` URL for the 3D preview. Looked for the engine's way, as
 * written and then under `maps/`. `dataUrl` is null when the map names none or
 * the file will not read. For `splatDistrTex` it also carries the map's
 * `splats` table.
 */
export const mcReadMapTexture = defineCommand<
  { path: string; resource: string },
  {
    dataUrl?: string | null;
    splats?: SplatChannels;
    detailNormals?: DetailNormals;
  }
>("coilbox-mapconv", "mc_read_map_texture");

/**
 * Decode an image to its true pixel size plus a small preview thumbnail. `max`
 * sets the thumbnail's longest side, 320 by default, and the 3D preview asks for
 * a larger heightmap so displacement has enough detail.
 *
 * The thumbnail normally arrives as `thumbFile`, a name under
 * `coilbox://mapconvthumb/`, with `thumb` a `data:` URL only where there was
 * nowhere to cache it. Read it through `getImageInfo`, which resolves the two
 * into one `src`.
 */
export const mcImageInfo = defineCommand<
  { path: string; max?: number },
  {
    width: number;
    height: number;
    /** The image holds 8 bits a channel. */
    eightBit?: boolean;
    thumbFile?: string;
    thumb?: string;
  }
>("coilbox-mapconv", "mc_image_info");

/** The picture of a project's card, from the first of `paths` that has one and needs no
 *  large file read. `thumbFile` and `thumb` are as in {@link mcImageInfo}, and both are
 *  null where there is no picture. `width` and `height` are the shape to draw it in. */
export const mcCardPicture = defineCommand<
  { paths: string[] },
  {
    thumbFile: string | null;
    thumb: string | null;
    width: number;
    height: number;
  }
>("coilbox-mapconv", "mc_card_picture");

/**
 * Decode a heightmap to the engine's own 16 bit words, decimated to `max` on the
 * longest edge, and report the cache file holding them (issue #1730).
 *
 * Separate from {@link mcImageInfo} because a picture cannot carry them: a
 * browser flattens an image to eight bits a channel on the way in whatever the
 * file holds, so a slope drawn from a thumbnail comes out as contour rings. Read
 * it through `getHeightWords`, which fetches the bytes and frames them.
 */
export const mcHeightField = defineCommand<
  { path: string; max: number },
  { width: number; height: number; file: string }
>("coilbox-mapconv", "mc_height_field");

/**
 * One channel of a source image as `width` by `height` bytes, written to a cache
 * file under `coilbox://mapconvthumb/`. Scaled with a bilinear filter, or with
 * `nearest` set the nearest source pixel, for a layer whose values are labels.
 * Read it through `readMetalGrid`, which fetches the bytes.
 */
export const mcImageGrid = defineCommand<
  {
    path: string;
    width: number;
    height: number;
    channel: "red" | "green" | "blue" | "alpha";
    nearest?: boolean;
  },
  { width: number; height: number; file: string }
>("coilbox-mapconv", "mc_image_grid");

/**
 * A compiled `.smf`'s heights as the engine reads them, written to a cache file
 * under `coilbox://mapconvthumb/` with the corner grid and height range they
 * are on (issue #2169).
 */
export const mcSmfHeights = defineCommand<
  { path: string },
  {
    file: string;
    width: number;
    height: number;
    minHeight: number;
    maxHeight: number;
    /** The metal map in the same cache, one byte per 16 by 16 elmo cell. Absent
     * when the `.smf`'s metal map pointer does not lie inside the file. */
    metalFile?: string;
    metalWidth?: number;
    metalHeight?: number;
    /** Why the metal map could not be read, when it lies inside the file. */
    metalError?: string;
  }
>("coilbox-mapconv", "mc_smf_heights");

/**
 * Write the heightmap at `source` as the 16 bit image `mapcompile` takes for a
 * `width` by `height` texture, unless the one there was made from the same file
 * with the same filter. Without `folder` it goes to the cache.
 */
export const mcConvertHeightmap = defineCommand<
  {
    source: string;
    width: number;
    height: number;
    filter: HeightFilter;
    folder?: string;
  },
  { path: string; stamp: string | null }
>("coilbox-mapconv", "mc_convert_heightmap");

/** The water and light that a sea floor is painted for. The parts of `tint` are from 0
 *  to 255, and a `light` of 1 is that of dry ground. */
export interface SeaPaint {
  cover: number;
  tint: [number, number, number];
  light: [number, number, number];
}

/** What the floor of the sea is painted as, in the mean colour that it is to be seen in,
 *  whose parts are whole numbers from 0 to 255. */
export interface SeaFloor {
  paint: SeaPaint;
  colour: [number, number, number];
  kind: "water" | "lava" | "cloud";
}

export const mcCompile = defineCommand<
  {
    opts: CompileOpts;
    /**
     * The metal map drawn from the placed spots. With it, `coilbox-metal.png`
     * is written into `folder` and compiled in place of `opts.metalmap`.
     * `cells` are the samples that hold metal, as `[y * width + x, byte]`.
     */
    metalImage?: {
      folder: string;
      width: number;
      height: number;
      cells: [number, number][];
    };
    /**
     * The marks on the ground: `picture` at each of `vents`, and then each of
     * `marks` in order. A mark's picture is a path inside `folder`. With these or
     * anything else on the ground, `coilbox-ground.png`, the texture with all of it
     * on, is written into `folder` and compiled in place of `opts.maintexture`.
     */
    ventMark?: {
      folder: string;
      picture?: string;
      vents: { x: number; z: number }[];
      marks: { picture: string; x: number; z: number }[];
      /** What the sea floor is painted for, in place of what an import wrote. */
      paint?: SeaPaint;
    };
    /**
     * With it, a `.raw` or larger heightmap is written as `coilbox-height.png`
     * into `folder` and compiled in place of `opts.heightmap`.
     */
    heightConvert?: { folder: string; filter: HeightFilter };
    /**
     * The terrain tiles, from the bottom to the top. With any,
     * `coilbox-tiles-height.png` is written into `folder` and compiled in place of
     * the author's heightmap.
     */
    tiles?: {
      folder: string;
      tiles: PlacedTile[];
      paint?: SeaPaint;
      /** How far their joins are blended, in elmos. */
      blend: BlendWidth;
      /** Whether those of the metal world shine on a map with no shine map. */
      shine?: true;
    };
    /**
     * The patches, from the bottom to the top, which go over the tiles. If any has heights,
     * `coilbox-patches-height.png` is written into `folder` and compiled.
     */
    patches?: PlacedPatches;
    /**
     * The cover and the rules, which go on the author's texture. The tiles and the patches
     * go over them.
     */
    materials?: GroundMaterials;
    /**
     * The look the map has for its tiles. With it, the files the look needs are
     * written beside the map. Without it, those of an earlier compile are removed.
     */
    tileLook?: {
      /** The project's folder. */
      folder: string;
      planet: string;
      water: TaImported["water"];
      /** The terrain type of lava and cloud, from 1 to 255. Null for none. */
      uncrossable: number | null;
      /** Whether the ground keeps the author's own detail texture. */
      ownGround?: boolean;
      /** What the ground under water is painted as. */
      seaFloor?: SeaFloor;
    };
    /**
     * The names of the features on the map, each once. Those that came with its tiles are
     * written beside the map, and those that an earlier compile wrote and nothing uses now
     * are removed. `style` is the look of the indoor pieces among them, military where absent.
     */
    tileFeatures?: { folder: string; names: string[]; style?: RoomStyle };
    /**
     * The rooms. With them, `coilbox-rooms-height.png` is written into `folder` and compiled,
     * and Min height and Max height are made wider where the rooms do not fit between them.
     */
    rooms?: PlacedRooms;
    /**
     * The ground that the author protects from being deformed, as `Strokes` in `mapDoc.ts` has
     * it. That of the rooms is protected without it.
     */
    protectedGround?: { folder: string; squares: Squares };
    /**
     * The features without the vents, which are compiled in place of `opts.features` where
     * the map starts its LuaGaia. The answer has `ventsLeft` then, and Lua has to place the
     * vents.
     */
    withoutVents?: {
      folder: string;
      features: { name: string; x: number; z: number; rot: number }[];
    };
    outDir: string;
    runId: string;
    onLog: Channel<LogLine>;
  },
  { smfPath: string; outSuffix: string; ventsLeft?: boolean }
>("coilbox-mapconv", "mc_compile");

/** The vent picture as the 3D view draws it, white pixels clear. With `folder`,
 *  the picture of a mark at `path` in that project, where white is a colour.
 *  `rgba` is base64 of premultiplied pixels, the top row first. */
export const mcReadVentMark = defineCommand<
  { path: string; folder?: string },
  {
    /** The picture's own size: the ground it covers, in elmos. */
    width: number;
    height: number;
    previewWidth: number;
    previewHeight: number;
    rgba: string;
  }
>("coilbox-mapconv", "mc_read_vent_mark");

/**
 * The `mapinfo.lua` fields the Compile page sends. A field left out is not the
 * page's to set: an existing file keeps its value and a new file gets the
 * writer's default. Colours are RGB triples in 0 to 1, start positions are in
 * elmos.
 */
export interface MapinfoForm {
  name?: string;
  shortname?: string;
  description?: string;
  author?: string;
  version?: string;
  skyColor?: [number, number, number];
  fogColor?: [number, number, number];
  sunColor?: [number, number, number];
  /** A direction vector, not a colour: its parts are not limited to 0 to 1. */
  sunDir?: [number, number, number];
  groundAmbientColor?: [number, number, number];
  groundDiffuseColor?: [number, number, number];
  waterSurfaceColor?: [number, number, number];
  waterSurfaceAlpha?: number;
  terrainHardness?: number;
  /**
   * One slot per team, in team order. `null` is a row left unfilled. Left out,
   * the page has no opinion and the file's teams stay. An empty list says the
   * map has no start positions, which removes `teams` from the file. A list
   * shorter than the file's teams removes the ones past its end.
   */
  startPositions?: ({ x: number; z: number } | null)[];
  gravity?: number;
  tidalStrength?: number;
  maxMetal?: number;
  extractorRadius?: number;
  notDeformable?: boolean;
  voidWater?: boolean;
  autoShowMetal?: boolean;
  minWind?: number;
  maxWind?: number;
  fogStart?: number;
  fogEnd?: number;
  cloudColor?: [number, number, number];
  cloudDensity?: number;
  waterAbsorb?: [number, number, number];
  waterBaseColor?: [number, number, number];
  waterMinColor?: [number, number, number];
  waterPlaneColor?: [number, number, number];
  waterDamage?: number;
  groundSpecularColor?: [number, number, number];
  groundShadowDensity?: number;
  unitAmbientColor?: [number, number, number];
  unitDiffuseColor?: [number, number, number];
  unitSpecularColor?: [number, number, number];
  unitShadowDensity?: number;
  /**
   * Terrain types to write by typemap index. Each row sets only the fields it
   * has, and the file's other types stay. Left out, the file's types stay.
   */
  terrainTypes?: TerrainTypeForm[];
}

/** One `terrainTypes[index]` row of the request. */
export interface TerrainTypeForm {
  /** The typemap value, 0 to 255. */
  index: number;
  name?: string;
  hardness?: number;
  receiveTracks?: boolean;
  tank?: number;
  kbot?: number;
  hover?: number;
  ship?: number;
}

/**
 * The start positions in `<outDir>/mapinfo.lua`, one slot per team in team
 * order, `null` for a team without one. Empty when there is no file or it has
 * no teams.
 */
export const mcReadTeams = defineCommand<
  { outDir: string },
  { teams: ({ x: number; z: number } | null)[] }
>("coilbox-mapconv", "mc_read_teams");

/** A {@link MapinfoForm} as read from a file: a field it does not set is `null`. */
export type MapinfoRead = {
  [K in keyof MapinfoForm]?: K extends "terrainTypes"
    ?
        | ({ index: number } & {
            [F in keyof TerrainTypeForm]?: TerrainTypeForm[F] | null;
          })[]
        | null
    : MapinfoForm[K] | null;
};

/**
 * Every value the form can write that `<dir>/mapinfo.lua`, or the one in its
 * parent folder, sets. `form` is null when neither folder has the file, and a
 * file that cannot be read rejects.
 */
export const mcReadMapinfoForm = defineCommand<
  { dir: string },
  { form: MapinfoRead | null }
>("coilbox-mapconv", "mc_read_mapinfo_form");

/**
 * Write `<outDir>/mapinfo.lua` for a map just compiled as `<outSuffix>.smf`, or
 * patch the one already there so every field the page does not own survives.
 * Heights default to the `.smf` header when the form has none.
 */
export const mcWriteMapinfo = defineCommand<
  {
    opts: {
      outDir: string;
      outSuffix: string;
      minHeight?: number;
      maxHeight?: number;
      info: MapinfoForm;
      /**
       * The decompiled map's folder. When `outDir` has no mapinfo.lua the
       * writer starts from the one beside that folder, so the map keeps its own.
       */
      seedFrom?: string;
      /** The Other settings section's changes. */
      other?: SettingEdit[];
    };
  },
  { path: string; created: boolean; changed: boolean }
>("coilbox-mapconv", "mc_write_mapinfo");

/** A value `mapinfo.lua` writes out. A list is three or four numbers. */
export type SettingValue = boolean | number | string | number[];

/** One change from Other settings. A `null` value removes the key. */
export interface SettingEdit {
  path: string[];
  value: SettingValue | null;
}

/** A setting the file has. `value` is `null` when the file works it out, and
 *  `shown` is what it evaluates to. */
export interface MapinfoSetting {
  path: string[];
  value: SettingValue | null;
  shown: string;
}

/** The settings at `paths`, and the `custom` entries, of the mapinfo.lua a
 *  write into `dir` starts from. */
export const mcReadMapinfoSettings = defineCommand<
  { dir: string; seedFrom?: string; paths: string[][] },
  { settings: MapinfoSetting[] }
>("coilbox-mapconv", "mc_read_mapinfo_settings");

/**
 * Write a generated sky into a compiled map as `generated_sky.dds` in its
 * `maps/` folder and point `atmosphere.skyBox` at it. Refused when `mapinfo.lua` already names
 * another skybox.
 */
export const mcWriteSkybox = defineCommand<
  { outDir: string; jpeg: number[] },
  { path: string; mapinfoChanged: boolean }
>("coilbox-mapconv", "mc_write_skybox");

/** The Ground detail section as the commands take it (#6089). */
export type GroundChoices = ReturnType<typeof groundChoices>;

/** A texture ready for the 3D view, or why its file will not do. */
export type GroundTexture = { url?: string; error?: string };

/** What the section's textures look like, writing nothing into the map.
 *  `foreign` names the map's own splat textures, which a write refuses to
 *  replace. */
export const mcGroundTextures = defineCommand<
  {
    outDir: string;
    texture?: string;
    choices: GroundChoices;
    /** What covers the map says which texture its ground is. */
    materials?: GroundMaterials;
  },
  {
    layers: GroundTexture[];
    closeUp: GroundTexture | null;
    foreign: string[];
  }
>("coilbox-mapconv", "mc_ground_textures");

/** The tiles whose own ground detail is used. */
export interface DetailTiles {
  /** The project's folder. */
  folder: string;
  /** From the bottom to the top. */
  tiles: PlacedTile[];
  blend: BlendWidth;
}

/** The materials whose kind of ground detail is used. */
export type DetailMaterials = {
  materials?: GroundMaterials;
  /** Where the ground is painted: the ids of the materials by their place in a square, and the
   *  names of the squares. */
  painted?: { order: string[]; squares: Squares };
  /** The ramps and paths, where any has a material. */
  landforms?: Landform[];
};

/** The splat distribution and detail normal map a write would make from the
 *  heightmap picture, as `data:` URLs. */
export const mcGroundWeights = defineCommand<
  {
    heightmap: string;
    minHeight: number;
    maxHeight: number;
    /** Which of the four are coilbox's rock counts. */
    textures: LayerTexture[];
    tiles?: DetailTiles;
  } & DetailMaterials,
  { distribution: string; detailNormals: string }
>("coilbox-mapconv", "mc_ground_weights");

/** The ground of rooms as pictures of the whole map, as `data:` URLs. A pixel is 4 elmos, or more
 *  where a side would be over 2,048 pixels. */
export interface RoomGround {
  /** Clear on land, and where one sees through a drop. */
  colour: string;
  /** What is added to the colour after everything else. Null where nothing gives light. */
  light: string | null;
  /** Red is how much is metal, and alpha the exponent of the sun's reflection over 16. Blue is full
   *  where there are rooms. */
  surface: string;
  /** Normals. Red leans to the east and green to the south, as in the ground detail. */
  relief: string;
  /** The lower decks far down in the haze. */
  lower: LowerDeck[];
}

/** The corners of a lower deck in order, and how high it is, in elmos. */
export interface LowerDeck {
  outline: [number, number][];
  height: number;
}

/** Draws the ground of rooms from the same rule as Compile, for the 3D view, and writes nothing. A
 *  new request stops the last one, which then fails. Null for rooms that lay nothing. `width` and
 *  `height` are those of the map in elmos, and `lowest` is how high its lowest land is. */
export const mcRoomGround = defineCommand<
  { rooms?: PlacedRooms; width: number; height: number; lowest: number },
  { ground: RoomGround | null }
>("coilbox-mapconv", "mc_room_ground");

/** The heights that Compile would write for a map with rooms, by the rule of Compile itself. It
 *  writes nothing. `heights` is base64 of the little-endian words of the land without the rooms,
 *  one per 8 elmos, and so is the answer. Its range is wider where the rooms do not fit in that of
 *  the land. A new request stops the last one, which then fails. */
export const mcRoomHeights = defineCommand<
  {
    rooms: PlacedRooms;
    width: number;
    height: number;
    heights: string;
    minHeight: number;
    maxHeight: number;
  },
  { heights: string; minHeight: number; maxHeight: number }
>("coilbox-mapconv", "mc_room_heights");

/** Which of the author's whole map images a write has started to convert. */
export type GroundConverting = {
  image: "distribution" | "detailNormals" | "specular";
  /** Counted from 1. */
  index: number;
  total: number;
};

/**
 * Generate splat detail for the map compiled as `<outDir>/<outSuffix>.smf` from
 * its heightmap: a distribution, four detail textures and a detail normal map
 * in the map's `maps/` folder, named in `mapinfo.lua`. `texture` is the diffuse
 * texture the ground type is picked from. Refused when `mapinfo.lua` already
 * names splat textures of its own.
 */
export const mcWriteSplats = defineCommand<
  {
    outDir: string;
    outSuffix: string;
    texture?: string;
    choices: GroundChoices;
    tiles?: DetailTiles;
    /** Those the map was compiled with, which have relief of their own. */
    rooms?: PlacedRooms;
    onProgress: Channel<GroundConverting>;
  } & DetailMaterials,
  { files: string[]; mapinfoChanged: boolean }
>("coilbox-mapconv", "mc_write_splats");

/**
 * Write `<outDir>/<outSuffix>.<format>` from the compile and the `mapinfo.lua`
 * beside it. `files` lists the archive's entries by their path inside it.
 */
export const mcPackMap = defineCommand<
  { outDir: string; outSuffix: string; format: PackageFormat },
  { path: string; files: string[] }
>("coilbox-mapconv", "mc_package_map");

/** One file a package will hold. */
export interface PackageFile {
  /** Its path in the archive. */
  path: string;
  /** Where it is on disk. */
  disk: string;
  size: number;
  /** Whether it is in a folder files can be added to, so it can be removed. */
  removable: boolean;
}

export interface PackageList {
  files: PackageFile[];
  /** Files `mapinfo.lua` names that are not there. */
  missing: string[];
  /** Whether the `.smf` and `.smt` are both there. */
  compiled: boolean;
}

/** What `mcPackMap` would pack, without writing anything. */
export const mcPackageList = defineCommand<
  { outDir: string; outSuffix: string },
  PackageList
>("coilbox-mapconv", "mc_package_list");

export interface Inspection {
  /** Width and height by path. A file that will not read is left out. */
  images: Record<string, [number, number]>;
  /** What the `mapinfo.lua` a write starts from sets. Null when there is one
   *  and it will not evaluate. */
  mapinfo: {
    entries: { path: string; value?: string }[];
    /** Its start positions, one slot per team. */
    teams: ({ x: number; z: number } | null)[];
  } | null;
  /** The `.smf` whose metal map the metal map image is upside down from. */
  mirroredMetal: string | null;
  /** Names in the features file that a map file cannot hold. */
  longFeatureNames: string[];
  /** What the sea floor of an imported map is painted for. Null for any other map. */
  seaPaint: SeaPaint | null;
  /** Whether the map was decompiled, so that Compile keeps every square of its ground. */
  decompiled: boolean;
}

/** What the problems list needs from disk. Writes nothing. */
export const mcInspectProject = defineCommand<
  {
    opts: {
      outDir: string;
      seedFrom?: string;
      images: string[];
      metalmap: string;
      featuresFile: string;
      /** The ground picture. Without it `decompiled` is false. */
      ground?: string;
      folder: string;
    };
  },
  Inspection
>("coilbox-mapconv", "mc_inspect_project");

/**
 * Copy `sources` into `folder` under the map's root. When a file of the same
 * name is there and `replace` is false, nothing is copied and `existing` names
 * them. `needsHandlers` says the map has gadgets the engine would not run.
 */
export const mcPackageAdd = defineCommand<
  { outDir: string; folder: string; sources: string[]; replace: boolean },
  { added: string[]; existing: string[]; needsHandlers: boolean }
>("coilbox-mapconv", "mc_package_add");

/** Delete a file the package holds from the map's root. */
export const mcPackageRemove = defineCommand<
  { outDir: string; path: string },
  { removed: boolean }
>("coilbox-mapconv", "mc_package_remove");

/** Write the two files the engine needs to run the map's gadgets. */
export const mcWriteGadgetHandler = defineCommand<
  { outDir: string },
  FeaturePlacerResult
>("coilbox-mapconv", "mc_write_gadget_handler");

/**
 * Copy a packed `.sdz` or `.sd7` into `<rootPath>/maps/`. When an archive with
 * that file name is already there and `replace` is false, nothing is copied and
 * `installed` is false. When `sdzPath` is already the archive in `maps/`,
 * nothing is copied and `installed` is true with `replaced` false. `replaced` is
 * true when the copy took the place of one. An archive of another kind (`.sdz`,
 * `.sd7`, `.sdd`) with the same name is an error whatever `replace` says, unless
 * it is an `.sdz` or `.sd7` named in `own`, which is removed.
 */
export const mcInstallMap = defineCommand<
  { sdzPath: string; rootPath: string; replace: boolean; own?: string[] },
  { installed: boolean; replaced: boolean; path: string }
>("coilbox-mapconv", "mc_install_map");

/** Each file's size and time of change, or null for one that is not there. */
export const mcFileStamps = defineCommand<
  { paths: string[] },
  { stamps: (string | null)[] }
>("coilbox-mapconv", "mc_file_stamps");

/** Whether a new project can go in `parent`: it is there, or is the folder of
 *  {@link mcProjectsFolder}, and coilbox may write into it. */
export const mcCanMakeProject = defineCommand<
  { parent: string },
  { can: boolean }
>("coilbox-mapconv", "mc_can_make_project");

/** The folder New project starts with, which is made with the first project in
 *  it. Null where there is no folder to put it in. */
export const mcProjectsFolder = defineCommand<
  undefined,
  { path: string | null }
>("coilbox-mapconv", "mc_projects_folder");

/**
 * Start a new map: make `<parent>/<name>/maps` and copy `texture` into
 * `<parent>/<name>` as `texture.<ext>`, and `heightmap` beside it as
 * `heightmap.<ext>`. Fails when that folder already exists, or when a side of
 * `texture` is not a multiple of 1024 pixels. The answer names the copies.
 */
export const mcCreateProject = defineCommand<
  { parent: string; name: string; texture: string; heightmap?: string },
  { folder: string; texture: string; heightmap: string | null }
>("coilbox-mapconv", "mc_create_project");

/**
 * Start a flat map: make `<parent>/<name>/maps` and write `texture.png`, in
 * `colour`, and a level 16-bit `heightmap.png` into `<parent>/<name>`. `width`
 * and `height` are map size units, even numbers of at least 2. Fails when that
 * folder already exists.
 */
export const mcCreateBlankProject = defineCommand<
  {
    parent: string;
    name: string;
    width: number;
    height: number;
    colour: [number, number, number];
  },
  { folder: string; texture: string; heightmap: string }
>("coilbox-mapconv", "mc_create_blank_project");

/**
 * Start a map from generated land: make `<parent>/<name>/maps`, write
 * `heightmap.png` from `heights` and `texture.png` from the middle strip of
 * `picture` into `<parent>/<name>`. `heights` is base64 of little-endian 16-bit
 * words, one per 8 elmos, and `picture` base64 of a `side` by `side` RGBA
 * picture. Fails when that folder already exists.
 */
export const mcCreateGeneratedProject = defineCommand<
  {
    parent: string;
    name: string;
    width: number;
    height: number;
    heights: string;
    picture: string;
    side: number;
  },
  { folder: string; texture: string; heightmap: string }
>("coilbox-mapconv", "mc_create_generated_project");

/** One map of a Total Annihilation or TA: Kingdoms folder. Sizes are in map
 *  size units. */
export interface TaMap {
  /** Its path in the game folder, or in `archive`, to import it by. */
  path: string;
  /** The `.kmp` mission archive that holds it, by its path in the folder. */
  archive: string | null;
  name: string;
  /** TA's own text, such as "2, 3, 4". */
  players: string | null;
  width: number;
  height: number;
  /** A file in the thumbnail cache, for `mapconvThumbUrl`. */
  thumb: string | null;
  needsFit: boolean;
  /** Width and height after each. A side too short to crop has no `crop`. */
  crop: [number, number] | null;
  pad: [number, number];
}

export interface TaListing {
  maps: TaMap[];
  /** The one of the `games` asked with that the maps take the rest of their
   *  files from. Null for a game folder, which has them all. */
  game: string | null;
  /** Whether the folder holds only maps, and none of `games` has their game. */
  needsGame: boolean;
  /** Maps left out because they could not be read, and why the first was. */
  unread: number;
  reason: string | null;
}

/** The maps of a Total Annihilation or TA: Kingdoms folder, by name. `games`
 *  are the folders to look for the game in when `folder` holds only maps. */
export const mcListTaMaps = defineCommand<
  { folder: string; games: string[] },
  TaListing
>("coilbox-mapconv", "mc_list_ta_maps");

export type TaFit = "crop" | "pad";

/** A place in the new map, in elmos from its north west corner. */
export interface TaPoint {
  x: number;
  z: number;
}

/** A picture TA draws on the ground, placed from its spot or vent, or from the
 *  map's corner. */
export interface TaMark extends TaPoint {
  picture: string;
}

/** A map made from a Total Annihilation or TA: Kingdoms one. */
export interface TaImported {
  /** Whether it is a TA: Kingdoms map. */
  kingdoms: boolean;
  folder: string;
  texture: string;
  heightmap: string;
  width: number;
  height: number;
  offsetX: number;
  offsetZ: number;
  minHeight: number;
  maxHeight: number;
  name: string | null;
  description: string | null;
  /** The world the map is painted as, such as "Red Planet". For a TA: Kingdoms
   *  map, its kingdom in lower case. */
  planet: string | null;
  /** Whether the art is mostly the near black of space. */
  space: boolean;
  /** The picture of the sky in the map's `maps/`, for a world that has one. */
  skyBox: string | null;
  /** In team order. */
  starts: TaPoint[];
  /** `metal` is what an extractor on the spot takes each second. */
  spots: (TaPoint & { metal: number; marks: TaMark[] })[];
  vents: (TaPoint & { marks: TaMark[] })[];
  /** The marks that are on no spot or vent. */
  groundMarks: TaMark[];
  /** The path in the project of each picture the marks name. */
  markPictures: Record<string, string>;
  /** Kinds of deposit, sacred stone and vent whose picture could not be read. */
  unreadMarks: number;
  /** The mark each of the `models` asked for leaves on the ground, where TA
   *  paints it there. The project has no feature of that name. */
  painted: Record<string, TaMark>;
  /** The places in {@link TaScenery} on ground the import raised, and how much
   *  further south the thing there goes. */
  moved: { x: number; z: number; by: number }[];
  /** The `models` asked for that could not be made. */
  unreadModels: string[];
  /** Trees burn without flames, because the pictures of those were too large. */
  noFlames: boolean;
  /** Null where the map's `.ota` does not say. */
  gravity: number | null;
  tidalStrength: number | null;
  minWind: number | null;
  maxWind: number | null;
  /** The metal map of ground that has metal all over, or of a map with no spots. */
  metalmap: string | null;
  /** The terrain type map, with type 1 over the void and type 2 over lava,
   *  where there is either. */
  typemap: string | null;
  /** The shine map, where some ground is of the metal world. */
  shinemap: string | null;
  /** Whether the map has void. */
  void: boolean;
  /**
   * The engine's water over the sea, which the art on its floor is painted for.
   * `colour` is the average of the art and `tint` what the surface adds, both
   * from 0 to 255. `base` and `alpha` are the engine's `baseColor` and
   * `surfaceAlpha`, and go above 1. Null where nothing is under the sea level.
   */
  water: {
    colour: [number, number, number];
    tint: [number, number, number];
    base: [number, number, number];
    alpha: number;
    lava: boolean;
    damage: number | null;
  } | null;
  /** Starts, deposits, stones and vents the crop left outside the map. */
  dropped: number;
}

export interface TaImportProgress {
  stage: "read" | "ground";
  /** From 0 to 1, of the stage. */
  done: number;
}

/**
 * Start a map from one in a Total Annihilation folder: make `<parent>/<name>`
 * and write the map's corrected ground into it. `offsetX` and `offsetZ` are
 * what to add to a place in the TA map, in pixels, to get its place in this one.
 */
export const mcImportTaMap = defineCommand<
  {
    parent: string;
    name: string;
    folder: string;
    /** As {@link mcListTaMaps} answered it. */
    game: string | null;
    map: string;
    archive: string | null;
    fit: TaFit;
    /** The features to make of TA's own models and pictures, by their `own` in
     *  {@link TaScenery}. */
    models: string[];
    onProgress: Channel<TaImportProgress>;
  },
  TaImported
>("coilbox-mapconv", "mc_import_ta_map");

/** A tile set, by the id it is installed under. */
export interface TileSetName {
  id: string;
  name: string;
}

export interface TaTileSetsMade {
  /** The sets that are installed already. Where there are any and `replace` is off,
   *  nothing was made. */
  exists: TileSetName[];
  sets: TileSetName[];
  /** The sections that could not be made into tiles. For a pack, also its archives
   *  that could not be read. */
  leftOut: { path: string; reason: string }[];
}

/**
 * Make a terrain tile set for each world of the sections in Total Annihilation, or
 * in a pack of them, and install the sets for every project.
 */
export const mcMakeTaTileSets = defineCommand<
  {
    /** The game's folder, a folder of `.sct` files or of archives of them, or one
     *  such archive. */
    source: string;
    /** Folders to look for the game in, whose colours a pack needs. */
    games: string[];
    replace: boolean;
    /** `done` is from 0 to 1. */
    onProgress: Channel<{ done: number }>;
  },
  TaTileSetsMade
>("coilbox-mapconv", "mc_make_ta_tile_sets");

/** A terrain tile, as a set's `tileset.json` has it. Lengths are in elmos. */
export interface TileInfo {
  id: string;
  name: string;
  world: string;
  sizeX: number;
  sizeZ: number;
  /** How far the tile's base is above the water. */
  baseHeight: number;
  /** What 0 and 65535 in the heights stand for, from the base. */
  lowest: number;
  highest: number;
  /** The sea that is painted on the ground under water, such as `water` or `lava`. */
  sea?: string;
  /** Sun and shadow are painted into the picture. */
  paintedLight?: boolean;
  /** Tiles of a set with the same word here, the same size and the same base stand for
   *  each other in a Fill. */
  group?: string;
  /** With places from the tile's north west corner. */
  features: MapFeature[];
  /** Where the tile came from. */
  source: string;
  licence: string;
}

export interface TileSet {
  id: string;
  name: string;
  /** The pictures of features' marks by name, each a path in the set. */
  markPictures?: Record<string, string>;
  tiles: TileInfo[];
  /** What the tiles were made for. It can be anything, so `lookSettings` reads it. */
  settings?: unknown;
}

/** A tile set installed for every project, or why it cannot be read. One that is
 *  `bundled` came with coilbox and cannot be removed. */
export type InstalledSet = { id: string; bundled?: true } & (
  | { set: TileSet; error?: undefined }
  | { set?: undefined; error: string }
);

export const mcListTileSets = defineCommand<
  undefined,
  { sets: InstalledSet[] }
>("coilbox-mapconv", "mc_list_tile_sets");

/** Install a zip or a folder. `installed` is false when a set of that id is there
 *  already and `replace` is off. */
export const mcInstallTileSet = defineCommand<
  { source: string; replace: boolean },
  { id: string; installed: boolean }
>("coilbox-mapconv", "mc_install_tile_set");

/** Remove an installed set. A project keeps its own copies. */
export const mcRemoveTileSet = defineCommand<{ id: string }, object>(
  "coilbox-mapconv",
  "mc_remove_tile_set",
);

/** A shape of a brush that the author loaded from a picture (issue #7355). */
export interface BrushShape {
  /** Made from what the picture holds. */
  id: string;
  name: string;
  /** A grey PNG of 256 by 256 in the thumbnail cache, for `mapconvThumbUrl`. */
  file: string;
}

/** The loaded shapes, which are there for every project, in the order of their names. */
export const mcListBrushShapes = defineCommand<
  undefined,
  { shapes: BrushShape[] }
>("coilbox-mapconv", "mc_list_brush_shapes");

/** Keep a PNG as a shape. One that is kept already answers as it is. */
export const mcAddBrushShape = defineCommand<{ source: string }, BrushShape>(
  "coilbox-mapconv",
  "mc_add_brush_shape",
);

/** Remove a loaded shape. A project keeps only its strokes, so none needs it. */
export const mcRemoveBrushShape = defineCommand<{ id: string }, object>(
  "coilbox-mapconv",
  "mc_remove_brush_shape",
);

/** The files of a tile. */
export type TilePart = "heights" | "picture" | "distribution";

/** A tile of a project's copy that cannot be used. */
export interface DamagedTile {
  why: string;
  name: string | null;
  /** The file that is wrong, if it is one of them. */
  part: TilePart | null;
  /** Whether that file is not there. */
  missing: boolean;
  size: [number, number] | null;
}

/** A project's copy of a set: the tiles that can be used, and the others by id. */
export type ProjectSet =
  | {
      id: string;
      set: TileSet;
      damaged: Record<string, DamagedTile>;
      error?: undefined;
    }
  | { id: string; set?: undefined; error: string };

export const mcProjectTiles = defineCommand<
  { folder: string },
  { sets: ProjectSet[] }
>("coilbox-mapconv", "mc_project_tiles");

/** Copy a tile of an installed set into a project that does not have it, and answer
 *  it as the project has it. Its id is new when the project has another of that id. */
export const mcCopyTile = defineCommand<
  { set: string; tile: string; folder: string },
  { set: string; tile: TileInfo; markPictures: Record<string, string> }
>("coilbox-mapconv", "mc_copy_tile");

/** A small picture and the heights of a tile, as files in the thumbnail cache. `folder`
 *  is the project whose copy is meant, or undefined for the installed set. */
export const mcTileView = defineCommand<
  {
    folder?: string;
    set: string;
    tile: string;
    /** How many elmos a pixel stands for, a power of 2. */
    step: number;
  },
  | {
      picture: string;
      heights: string;
      columns: number;
      rows: number;
      damaged?: undefined;
    }
  /** The file of the tile that cannot be read. */
  | { damaged: TilePart }
>("coilbox-mapconv", "mc_tile_view");

/** A piece of a map to make a tile of, and all that Compile would make its ground of. */
export interface TileCut {
  opts: CompileOpts;
  /** As {@link mcCompile} has it. */
  heightConvert?: { folder: string; filter: HeightFilter };
  outDir: string;
  /** The project's folder. */
  folder: string;
  area: { x: number; z: number; sizeX: number; sizeZ: number };
  /** The terrain tiles on the map, from the bottom to the top. */
  tiles: PlacedTile[];
  /** What covers the author's ground under them, and what it is painted with. */
  materials?: GroundMaterials;
  /** The patches over them, from the bottom to the top. */
  patches: MapPatch[];
  /** What was sculpted and painted, over both. */
  strokes?: PlacedStrokes;
  /** The ramps and paths over them, from the bottom to the top. */
  landforms?: Landform[];
  blend: BlendWidth;
  /** The author's own Detail distribution for the whole map, if there is one. */
  distribution?: string;
  /** What the map's water has the sea floor painted for. */
  paint?: SeaPaint;
  /** What the sea floor is painted as, where the author wants it painted. */
  seaFloor?: SeaFloor;
  /** The author gave the map the look of a tile set, so their own floor is not painted. */
  matched: boolean;
  /** The author says that the tile has no sea, so it keeps what Compile writes there. */
  noSea?: boolean;
  /** The pictures on the ground that belong to no feature and no metal spot, by their
   *  paths in the project. */
  marks: { picture: string; x: number; z: number }[];
  /** Those of the whole map. */
  features: MapFeature[];
  /** The pictures of features' marks by name, as paths in the project. */
  markPictures: Record<string, string>;
}

/** What the author makes of the heights of a piece. */
export interface CutShape {
  /** How far the base is above the water, or null for the one that is worked out. */
  base: number | null;
  /** How far in from the edges the ground is levelled, in elmos. 0 is not at all. */
  level: number;
}

/** What can be told of a piece. */
export interface CutSeen {
  /** Files in the thumbnail cache, as {@link mcTileView} has them. */
  picture: string;
  heights: string;
  columns: number;
  rows: number;
  baseHeight: number;
  /** What 0 and 65535 in the heights stand for, from the base. */
  lowest: number;
  highest: number;
  /** How far the highest place on the edges is above the lowest, in elmos. */
  edges: number;
  /** What is under water can be a sea in the picture, whatever the author says. */
  sea: boolean;
  /** The sea and the world of a tile that shows in it. */
  tileSea: string | null;
  world: string | null;
  paintedLight: boolean;
  /** Some of the ground is a hole, which a tile cannot have. */
  holes: boolean;
  /** How many features can come with it, and how many cannot be copied. */
  features: number;
  leftOut: number;
}

/** Cut a piece out of a map for the author to look at. It is kept in memory until
 *  {@link mcForgetCut}. */
export const mcCutTile = defineCommand<
  {
    cut: TileCut;
    shape: CutShape;
    /** How many elmos a pixel of the picture stands for, a power of 2. */
    step: number;
  },
  CutSeen
>("coilbox-mapconv", "mc_cut_tile");

/** Put a piece in an installed set, or in a new one. */
export const mcSaveCutTile = defineCommand<
  {
    cut: TileCut;
    shape: CutShape;
    wanted: {
      /** The installed set's id. */
      set?: string;
      /** Without one, the name of the set to make. */
      newSet?: string;
      name: string;
      world: string;
      sea?: string;
      paintedLight: boolean;
      /** Whether the features on it come too. */
      features: boolean;
      source: string;
      /** What the map's water does to a unit in it. */
      damage?: number;
    };
  },
  { set: string; tile: TileInfo }
>("coilbox-mapconv", "mc_save_cut_tile");

/** Let go of the piece that {@link mcCutTile} keeps. */
export const mcForgetCut = defineCommand<undefined, object>(
  "coilbox-mapconv",
  "mc_forget_cut",
);

/** Write a zip of an installed set, which {@link mcInstallTileSet} takes. */
export const mcExportTileSet = defineCommand<
  { id: string; path: string },
  object
>("coilbox-mapconv", "mc_export_tile_set");

/** What a tile has round each of its squares of 128 elmos, row by row from the north west,
 *  as it is stored. Each square has its west, east, north and south side, each from the
 *  north or the west. */
export interface TileEdges {
  sizeX: number;
  sizeZ: number;
  /** For each side its 17 samples, each as its height and the one just inside it, in elmos
   *  from the tile's base. */
  heights: number[];
  /** For each side the red, green and blue of 8 means, each of 16 pixels along it by 8. */
  colours: number[];
}

/** The edges of a tile, from the copy that {@link mcTileView} would take. */
export const mcTileEdges = defineCommand<
  { folder?: string; set: string; tile: string },
  (TileEdges & { damaged?: undefined }) | { damaged: TilePart }
>("coilbox-mapconv", "mc_tile_edges");

/** Write the heights of a map with its tiles to `coilbox-tiles-view.png`, for what
 *  reads them from a file. The heightmap and the range are the author's own. */
export const mcWriteTileHeights = defineCommand<
  {
    tiles: {
      folder: string;
      tiles: PlacedTile[];
      blend: BlendWidth;
      /** The patches, whose heights are written too. */
      patches?: PlacedPatches;
    };
    /** Without one the ground is level at Min height. */
    heightmap?: string;
    /** The map's sides in elmos. */
    width: number;
    height: number;
    minHeight: number;
    maxHeight: number;
    noclamp: boolean;
  },
  { path: string; minHeight: number; maxHeight: number }
>("coilbox-mapconv", "mc_write_tile_heights");

/** The trees, rocks and other scenery of a Total Annihilation map. */
export interface TaScenery {
  /** The features of one TA `category`, the most common first. */
  kinds: {
    name: string;
    count: number;
    footprint: [number, number];
    /** What most of them look like in the game, as a `data:` URL. Null where
     *  the import can make none of them. */
    picture: string | null;
  }[];
  /** Places in the new map. `kind` is a number in `kinds`. `own` is the feature
   *  the import can make of TA's own model or picture there. */
  places: (TaPoint & { kind: number; own: string | null })[];
  /** Features the crop left outside the map. */
  dropped: number;
}

/** A TA map's scenery, placed as {@link mcImportTaMap} with the same `fit`
 *  would place it. */
export const mcTaScenery = defineCommand<
  {
    folder: string;
    game: string | null;
    map: string;
    archive: string | null;
    fit: TaFit;
  },
  TaScenery
>("coilbox-mapconv", "mc_ta_scenery");

/** Write `<folder>/coilbox-grass.png`, a pixel for each 32 elmos, with grass at
 *  `cells`. */
export const mcWriteGrassCells = defineCommand<
  { folder: string; width: number; height: number; cells: [number, number][] },
  { path: string }
>("coilbox-mapconv", "mc_write_grass_cells");

/**
 * Read `<folder>/coilbox-map.json`, what an author placed on the map. `text` is
 * null when the project has no file yet. See `mapDoc.ts` for the shape.
 */
export const mcReadMapDoc = defineCommand<
  { folder: string },
  { text: string | null }
>("coilbox-mapconv", "mc_read_map_doc");

/**
 * Run `<folder>/mapconfig/map_metal_layout.lua` and return the spots it places,
 * in elmos. `spots` is empty when the project has no such file.
 */
export const mcReadMetalLayout = defineCommand<
  { folder: string },
  { spots: { x: number; z: number; metal: number }[] }
>("coilbox-mapconv", "mc_read_metal_layout");

/**
 * Write the spots as `mapconfig/map_metal_layout.lua` under the map's root. With
 * no spots it removes the file coilbox wrote. A file there that coilbox did not
 * write is not overwritten, and `spots` then holds the spots it places.
 */
export const mcWriteMetalLayout = defineCommand<
  { outDir: string; spots: { x: number; z: number; metal: number }[] },
  FeaturePlacerResult & {
    spots: { x: number; z: number; metal: number }[];
  }
>("coilbox-mapconv", "mc_write_metal_layout");

/** Remove the file `mcWriteMetalLayout` wrote, and no other. */
export const mcRemoveMetalLayout = defineCommand<
  { outDir: string },
  FeaturePlacerResult
>("coilbox-mapconv", "mc_remove_metal_layout");

/**
 * The features a project places: the features file from the Source maps section
 * (empty for none), then `<folder>/mapconfig/featureplacer/config.lua`. A line
 * or row that cannot be read is left out and named in `errors`. A file that is
 * not there places nothing.
 */
export const mcReadFeatures = defineCommand<
  { folder: string; featuresFile: string },
  {
    features: (MapFeaturesResult["features"][number] & {
      /** The features file, or the feature placer's list. */
      source: "smf" | "featurePlacer";
    })[];
    errors: string[];
  }
>("coilbox-mapconv", "mc_read_features");

/** One feature that the map's own `features/` folder defines (issue #6088), or that came
 *  with its terrain tiles (issue #6649). */
export interface CustomFeature {
  name: string;
  description: string;
  /** The model's path under `objects3d/`. */
  object?: string | null;
  footprintX: number;
  footprintZ: number;
  height: number;
  blocking: boolean;
  reclaimable: boolean;
  /** Whether it is a geothermal vent. */
  geoThermal?: boolean;
  metal: number;
  energy: number;
  damage: number;
  /** Coilbox wrote the file, so the form can change it. */
  owned: boolean;
  file: string;
  /** How it asks a game to light its model. */
  light?: {
    /** The normal map's path under the map's root. */
    normal?: string | null;
    /** The second texture has glow, metal and roughness. */
    pbr: boolean;
    /** The game a map is played in decides it, so the form cannot. */
    byGame: boolean;
  };
}

export interface CustomFeatures {
  features: CustomFeature[];
  /** Keyed by `object`. */
  models: Record<string, UnitModelResult>;
  errors: string[];
}

/** What the "Add your own" form saves. */
export interface CustomFeatureRequest {
  name: string;
  description: string;
  footprintX: number;
  footprintZ: number;
  height: number;
  blocking: boolean;
  reclaimable: boolean;
  metal: number;
  energy: number;
  damage: number;
  /** The `.s3o` to copy in, empty to keep the edited feature's. */
  model: string;
  texture1: string;
  texture2: string;
  clearAlpha: boolean;
  /** The file of the normal map, empty for none. Absent keeps what the feature has. */
  normal?: string;
  /** Whether the second texture has glow, metal and roughness. Absent keeps it. */
  pbr?: boolean;
  /** The feature being edited, or none. */
  replaces?: string;
}

export interface FeatureModelInfo {
  height: number;
  texture1: string;
  texture2: string;
  found1?: string | null;
  found2?: string | null;
  /** The normal map that the unit builder exported with the model. */
  normal?: string | null;
  /** The unit builder wrote the second texture with glow, metal and roughness. */
  pbr?: boolean;
}

/** A batch of a model whose points and triangles are in the cache. */
export interface StoredGroup {
  texture?: string;
  /** Where it starts in the file, in bytes. */
  at: number;
  vertices: number;
  /** Three to a triangle. */
  indices: number;
}

export interface StoredPiece
  extends Omit<UnitModelPiece, "groups" | "children"> {
  groups: StoredGroup[];
  children: StoredPiece[];
}

export interface StoredFeatures extends Omit<CustomFeatures, "models"> {
  models: Record<string, Omit<UnitModelResult, "root"> & { root: StoredPiece }>;
  /** The file with the points, for `mapconvThumbUrl`. Null without models. */
  points: string | null;
}

/** Use `readCustomFeatures`, which loads the points too. With a style in `pieces`, the pieces
 *  of indoor maps that ship with coilbox are in the answer, and look like that. */
export const mcReadCustomFeatures = defineCommand<
  { folder: string; pieces?: RoomStyle },
  StoredFeatures
>("coilbox-mapconv", "mc_read_custom_features");

export const mcInspectFeatureModel = defineCommand<
  { folder: string; model: string },
  FeatureModelInfo
>("coilbox-mapconv", "mc_inspect_feature_model");

/** Whether the image has an alpha channel, or null when it cannot be told. */
export const mcTextureHasAlpha = defineCommand<
  { path: string },
  boolean | null
>("coilbox-mapconv", "mc_texture_has_alpha");

export const mcSaveCustomFeature = defineCommand<
  { folder: string; feature: CustomFeatureRequest; gameNames: string[] },
  string
>("coilbox-mapconv", "mc_save_custom_feature");

/** Which file `mcImportFeatures` reads. */
export type FeatureImportSource = "featureMap" | "placement" | "springboard";

/** What `mcImportFeatures` read from another tool's files. */
export interface FeatureImport {
  /** `rot` is degrees, or null for an angle to draw at random. */
  features: { name: string; x: number; z: number; rot: number | null }[];
  /** Lines or objects that could not be read. */
  skippedLines: number;
  /** Feature map pixels that name no line of the feature list. */
  skippedPixels: number;
  /** What was wrong with the first of them. */
  errors: string[];
  /** The feature map's blue channel has grass in it. */
  grass: boolean;
}

/**
 * Read feature placements from a PyMapConv feature map and feature list, a
 * PyMapConv feature placement file, or a SpringBoard `model.lua`. `listPath`
 * and the texture's size are only for the feature map.
 */
export const mcImportFeatures = defineCommand<
  {
    source: FeatureImportSource;
    path: string;
    listPath?: string;
    textureWidth?: number;
    textureHeight?: number;
  },
  FeatureImport
>("coilbox-mapconv", "mc_import_features");

/** Write `<folder>/coilbox-grass.png` from a feature map's blue channel. */
export const mcWriteGrassMap = defineCommand<
  { folder: string; featureMap: string },
  { path: string }
>("coilbox-mapconv", "mc_write_grass_map");

/**
 * Write `<folder>/coilbox-features.txt` from the features in `coilbox-map.json`
 * and answer its path, for Compile to pass as `-features`. `rot` is the
 * document's degrees. A name the map file cannot hold, over 31 characters,
 * fails with a message that names it, and writes nothing.
 */
export const mcWriteFeatures = defineCommand<
  {
    folder: string;
    features: { name: string; x: number; z: number; rot: number }[];
  },
  { path: string }
>("coilbox-mapconv", "mc_write_features");

/** What writing or removing the feature placer did, by path under the map's
 * root. `kept` says why nothing was written, when an author's file is in the
 * way. */
export interface FeaturePlacerResult {
  written: string[];
  removed: string[];
  kept: string | null;
}

/**
 * Write the placed features as Lua that places them when a match starts, under
 * the root of the map that compiles into `outDir`. `rot` is the document's
 * degrees. A file there that coilbox did not write is not overwritten.
 */
export const mcWriteFeaturePlacer = defineCommand<
  {
    outDir: string;
    features: { name: string; x: number; z: number; rot: number }[];
  },
  FeaturePlacerResult
>("coilbox-mapconv", "mc_write_feature_placer");

/** Remove the files `mcWriteFeaturePlacer` wrote, and no others. */
export const mcRemoveFeaturePlacer = defineCommand<
  { outDir: string },
  FeaturePlacerResult
>("coilbox-mapconv", "mc_remove_feature_placer");

/**
 * Replace `<folder>/coilbox-map.json` with `text`, through a temporary file and
 * a rename. Refused in a read only content folder.
 */
export const mcWriteMapDoc = defineCommand<
  { folder: string; text: string },
  { path: string }
>("coilbox-mapconv", "mc_write_map_doc");

/**
 * Save a minimap drawn from the 3D view as `<folder>/coilbox-minimap-3d.png`.
 * `png` is the picture's bytes, 1024 by 1024.
 */
export const mcWriteMinimap = defineCommand<
  { folder: string; png: number[] },
  { path: string }
>("coilbox-mapconv", "mc_write_minimap");

/** What Decompile takes out of a map. */
export type DecompileTake = "everything" | "noTexture" | "minimap";

/** The maps a folder holds, none for a single map's own folder or a file. */
export const mcListMaps = defineCommand<{ folder: string }, { maps: string[] }>(
  "coilbox-mapconv",
  "mc_list_maps",
);

/**
 * An archive is unpacked into a folder beside it. If that is there from before,
 * nothing is written and the answer is `needsOverwrite: true` with the folder,
 * unless `overwrite` is set.
 */
export const mcDecompile = defineCommand<
  {
    inputPath: string;
    runId: string;
    /** Also write the mip level images, `mip1.png` to `mip3.png`. */
    mips: boolean;
    /** Everything when absent. */
    take?: DecompileTake;
    /** Put the map in a folder of its own, named after it, in this one. */
    outputFolder?: string;
    overwrite?: boolean;
    onLog: Channel<LogLine>;
  },
  | { needsOverwrite: true; directory: string }
  | {
      needsOverwrite: false;
      directory: string;
      /** The `.smf` that was read: the input, or the one inside its archive. */
      smfPath: string;
      exitCode: number;
      mapInfo?: MapInfo | null;
      minimap?: string | null;
    }
>("coilbox-mapconv", "mc_decompile");

export const mcCancel = defineCommand<
  { runId: string },
  { cancelled: boolean }
>("coilbox-mapconv", "mc_cancel");

/** Which side, half or quarter Make symmetric keeps. */
export type MirrorKeep =
  | "west"
  | "east"
  | "north"
  | "south"
  | "northEast"
  | "southWest"
  | "northWest"
  | "southEast";

/** The symmetry to apply and the side whose content stays. For a ring it is its number of
 *  slices and the one that stays, clockwise from north and from 0. For a mirror line at any
 *  angle it is that angle, in degrees clockwise from north and below 180, and the side that
 *  stays: 0 to the left of the line as it goes from the middle, and 1 to its right. */
export type MirrorImageRule =
  | { symmetry: string; keep: MirrorKeep }
  | { sides: number; slice: number }
  | { line: number; side: 0 | 1 };

/** Which image of a run is being mirrored. */
export interface MirrorProgress {
  file: string;
  index: number;
  total: number;
}

/**
 * Write a mirrored `-sym` copy beside each source file, leaving the originals.
 * `blend` is in elmos and applies to the sources marked `heights`. The numbers of one marked
 * `kinds` stand for kinds of ground, so none is made between two of them. One marked
 * `features` is a features file, whose places are mirrored. `mcCancel`
 * with the same `runId` stops it, leaving no copy.
 */
export const mcMirrorImages = defineCommand<
  {
    sources: {
      path: string;
      heights: boolean;
      kinds?: boolean;
      features?: boolean;
    }[];
    rule: MirrorImageRule;
    blend: number;
    worldWidth: number;
    worldHeight: number;
    runId: string;
    onProgress: Channel<MirrorProgress>;
  },
  { files: string[] }
>("coilbox-mapconv", "mc_mirror_images");

/**
 * The mirrored ground and heights at preview size, without writing into the
 * map. `picture` and `heights` name files under `coilbox://mapconvthumb/`,
 * the second holding `width * height` 16 bit words.
 */
export const mcMirrorPreview = defineCommand<
  {
    texture: string;
    heightmap: string;
    rule: MirrorImageRule;
    blend: number;
    worldWidth: number;
    worldHeight: number;
    textureMax: number;
    heightMax: number;
    runId: string;
  },
  { picture: string; width: number; height: number; heights: string }
>("coilbox-mapconv", "mc_mirror_preview");

/** Something for each side of the map. */
export type Sides<T> = Record<"west" | "east" | "north" | "south", T>;

/** The ground that is added at a side. */
export interface NewGround {
  /** Elmos above the water. */
  height: number;
  colour: [number, number, number];
}

/** The map that `mcResizeImages` and `mcGroundSides` read. */
export interface GroundMap {
  /** The project's folder. */
  folder: string;
  texture: string;
  heightmap: string;
  heightFilter: HeightFilter;
  minHeight: number;
  maxHeight: number;
  noclamp: boolean;
  /** The terrain tiles, as `mcCompile` takes them. */
  tiles?: {
    folder: string;
    tiles: PlacedTile[];
    paint?: SeaPaint;
    blend: BlendWidth;
  };
  patches?: PlacedPatches;
}

/** The patches on a map, as `mcCompile` takes them. */
export interface PlacedPatches {
  /** The project's folder. */
  folder: string;
  patches: MapPatch[];
  /** What the sea floor is painted for, where it is. */
  paint?: SeaPaint;
  /** What was sculpted and painted, over the patches. */
  strokes?: PlacedStrokes;
  /** The ramps and paths over that, from the bottom to the top. */
  landforms?: Landform[];
  /** The materials that the ground is painted with, and those of the ramps and paths. */
  materials?: Material[];
}

/** Squares of the map by their key, "column,row". */
export type Squares = Record<string, string>;

/** What the author made with a brush, by the names of its files. `order`, `paint` and the
 *  others are as `Strokes` in `mapDoc.ts` has them. */
export type PlacedStrokes = Strokes;

/** The kinds of squares in `.strokes/`. */
export type StrokeKind = (typeof STROKE_KINDS)[number];

/** Write squares of a project's folder and answer their names. Each has its values as base64.
 *  A square with nothing in it has no file and answers null. */
export const mcWriteStrokes = defineCommand<
  { folder: string } & { [kind in StrokeKind]?: Squares },
  { [kind in StrokeKind]: Record<string, string | null> }
>("coilbox-mapconv", "mc_write_strokes");

/** Read squares by their names. `file` is under `coilbox://mapconvthumb/` and has the values
 *  of `squares`, one after another, `bytes` of each. A square that cannot be read is in
 *  `damaged`, with why. */
export const mcReadStrokes = defineCommand<
  { folder: string } & { [kind in StrokeKind]?: Squares },
  {
    file: string;
    squares: { of: StrokeKind; key: string; bytes: number }[];
    damaged: { of: StrokeKind; key: string; why: string }[];
  }
>("coilbox-mapconv", "mc_read_strokes");

/** Delete what coilbox wrote in `.strokes/` and `coilbox-map.json` does not name. */
export const mcCleanStrokes = defineCommand<
  { folder: string },
  { removed: string[] }
>("coilbox-mapconv", "mc_clean_strokes");

/** Copy the picture at `source` into `.patches/` in the project, for a map whose ground
 *  picture is `width` by `height`. Refused with more pixels than that has. Answers the path
 *  in the project and the picture's size. */
export const mcAddPatch = defineCommand<
  { folder: string; source: string; width: number; height: number },
  { picture: string; width: number; height: number }
>("coilbox-mapconv", "mc_add_patch");

/** The picture at `picture` in the project's folder, at a size for the 3D view. `file` is
 *  under `coilbox://mapconvthumb/`, and `width` and `height` are the picture's own. */
export const mcReadPatch = defineCommand<
  { folder: string; picture: string },
  { width: number; height: number; file: string }
>("coilbox-mapconv", "mc_read_patch");

/** The heightmap at `heights` in the project's folder, as Compile reads it. `file` is under
 *  `coilbox://mapconvthumb/` and holds `columns * rows` 16 bit words. */
export const mcReadPatchHeights = defineCommand<
  { folder: string; heights: string },
  { columns: number; rows: number; file: string }
>("coilbox-mapconv", "mc_read_patch_heights");

/** Delete the pictures of `mcAddPatch` that `coilbox-map.json` does not name. Deletes
 *  nothing where that cannot be read. */
export const mcCleanPatches = defineCommand<
  { folder: string },
  { removed: string[] }
>("coilbox-mapconv", "mc_clean_patches");

/** The ground materials that coilbox comes with. */
export type MaterialKind =
  | "grass"
  | "dryGrass"
  | "soil"
  | "sand"
  | "rock"
  | "snow"
  | "seabed"
  | "metal"
  | "metalRibs";

/** The materials on a map, as `mcCompile` takes them. */
export interface GroundMaterials {
  /** The project's folder. */
  folder: string;
  /** `name` is what the author sees it called, for the errors. */
  list: (Pick<
    Material,
    | "id"
    | "name"
    | "picture"
    | "tileSize"
    | "angle"
    | "cells"
    | "shine"
    | "rough"
    | "tones"
    | "gaps"
  > & {
    /** Where the ground detail follows the materials. */
    detail?: Detail;
    /** Whether it is turned on slanted walls. */
    turns?: boolean;
  })[];
  /** The id of the one that covers the author's ground picture. */
  cover?: string;
  /** The rules of Automatic ground over it. Only those that do something are on. */
  rules?: AutoGround;
  /** The squares where the rules are kept off, by the names of their files. */
  rulesOff?: Squares;
}

/** Small pictures of coilbox's own materials, under `coilbox://mapconvthumb/`. */
export const mcBuiltInMaterials = defineCommand<
  undefined,
  { pictures: Record<MaterialKind, string> }
>("coilbox-mapconv", "mc_built_in_materials");

/** Copy a picture into `.materials/` in the project: the one at `source`, or one of coilbox's
 *  own. Refused with more pixels than the ground picture, which is `width` by `height`.
 *  Answers the path in the project and the picture's size. */
export const mcAddMaterial = defineCommand<
  {
    folder: string;
    source?: string;
    builtIn?: MaterialKind;
    width: number;
    height: number;
  },
  { picture: string; width: number; height: number }
>("coilbox-mapconv", "mc_add_material");

/** Delete the pictures of `mcAddMaterial` that `coilbox-map.json` does not name. */
export const mcCleanMaterials = defineCommand<
  { folder: string },
  { removed: string[] }
>("coilbox-mapconv", "mc_clean_materials");

/** The files over the whole map beside its ground picture and heightmap, by the fields of
 *  the page. */
export type WholeMapFile =
  | "metalmap"
  | "typemap"
  | "vegmap"
  | "shinemap"
  | "features"
  | "mip1"
  | "mip2"
  | "mip3"
  | "distribution"
  | "detailNormals"
  | "specular";

/** How the copy lies that a map is extended with. `turned` is by half a turn. */
export type ExtensionWay = "mirrored" | "turned" | "repeated";

/** The copies of itself that a map is extended with, one or both. With both, the fourth part
 *  of the new map is the one copy's way after the other's. */
export interface Extension {
  across: ExtensionCopy<"west" | "east"> | null;
  down: ExtensionCopy<"north" | "south"> | null;
}

/** A copy at one side of the map. */
export interface ExtensionCopy<S extends keyof Sides<unknown>> {
  side: S;
  way: ExtensionWay;
  /** The map size units between the map and its copy, an even number. */
  gap: number;
}

/** What `mcResizeImages` wrote. */
export interface GrownMap {
  files: Partial<Record<WholeMapFile | "texture" | "heightmap", string>>;
  /** The map's new size in elmos. */
  width: number;
  height: number;
  /** The range that the new heightmap is on. It is written for No clamp. */
  minHeight: number;
  maxHeight: number;
}

/**
 * Write the map's files with ground added at its sides into `.ground/` in the project,
 * leaving the originals. `add` is in map size units, below 0 to cut ground off, and `ease` is how far the new ground
 * takes to reach its own height, in elmos. With `copies`, the map gets copies of itself in
 * place of those three. `mcCancel` with the same `runId` stops it,
 * leaving no file.
 */
export const mcResizeImages = defineCommand<
  {
    map: GroundMap;
    change: {
      add: Sides<number>;
      ground: Sides<NewGround>;
      ease: number;
      others: Partial<Record<WholeMapFile, string>>;
      copies?: Extension;
    };
    runId: string;
    onProgress: Channel<MirrorProgress>;
  },
  GrownMap
>("coilbox-mapconv", "mc_resize_images");

/** How high the ground is along each side of the map as it is seen, and its colour. */
export const mcGroundSides = defineCommand<
  { map: GroundMap },
  Sides<NewGround>
>("coilbox-mapconv", "mc_ground_sides");

/** What stays where it is when the map gets another size. */
export interface ResizeLeft {
  /** The author's own Lua files of metal spots, start boxes and features. */
  places: string[];
  /** Other Lua of the map's, which can hold places. */
  scripts: string[];
  /** Whether the engine starts LuaGaia for the map, but for coilbox's list of placed
   *  features. */
  runsGaia: boolean;
  /** Pictures over the whole map that only `mapinfo.lua` names. */
  pictures: string[];
  /** Whether Write ground detail has written pictures over the whole map. */
  detail: boolean;
  /** Whether the map was imported from Total Annihilation, whose ground has light painted in
   *  it. */
  paintedLight: boolean;
}

export const mcResizeLeft = defineCommand<
  { outDir: string; folder: string },
  ResizeLeft
>("coilbox-mapconv", "mc_resize_left");

/**
 * Delete the pictures of `mcResizeImages` in the project's `.ground/` that neither
 * `coilbox-map.json` nor any text in `named` names. Only files in `written`, the full paths
 * of those that were written here, are deleted, and `removed` has them as they are written
 * there. Deletes the ground pictures of earlier versions of coilbox too, where nothing names
 * them, and `removed` has those and their records. Deletes nothing where the document cannot
 * be read.
 */
export const mcCleanGround = defineCommand<
  { folder: string; named: string[]; written: string[] },
  { removed: string[] }
>("coilbox-mapconv", "mc_clean_ground");

/** Open a folder in the OS file manager (Finder/Explorer/file manager). */
export const mcOpenPath = defineCommand<{ path: string }, { opened: boolean }>(
  "coilbox-mapconv",
  "mc_open_path",
);

/** Open an external http(s) URL (e.g. a wiki help page) in the OS browser. */
export const mcOpenUrl = defineCommand<{ url: string }, { opened: boolean }>(
  "coilbox-mapconv",
  "mc_open_url",
);

/** A start box as `map_startboxes.lua` gives it: points as `[x, z]` in elmos. */
export interface MapStartBox {
  id: number;
  nameLong: string | null;
  nameShort: string | null;
  startPoints: [number, number][];
  boxes: [number, number][][];
}

/**
 * Read the boxes in `mapconfig/map_startboxes.lua` under the root of the map
 * that compiles into `outDir`. `mapSizeX` and `mapSizeZ` are the map's size in
 * elmos, which the file may read. `boxes` is null when there is no file.
 */
export const mcReadStartBoxes = defineCommand<
  { outDir: string; mapName: string; mapSizeX: number; mapSizeZ: number },
  { boxes: MapStartBox[] | null }
>("coilbox-mapconv", "mc_read_start_boxes");

/**
 * Write the boxes as `mapconfig/map_startboxes.lua` under the map's root. With
 * no boxes it removes the file coilbox wrote. A file there that coilbox did not
 * write is not overwritten.
 */
export const mcWriteStartBoxes = defineCommand<
  {
    outDir: string;
    boxes: {
      nameLong: string;
      nameShort: string;
      startPoints: { x: number; z: number }[];
      boxes: { x: number; z: number }[][];
    }[];
  },
  FeaturePlacerResult
>("coilbox-mapconv", "mc_write_start_boxes");

/** Remove the file `mcWriteStartBoxes` wrote, and no other. */
export const mcRemoveStartBoxes = defineCommand<
  { outDir: string },
  FeaturePlacerResult
>("coilbox-mapconv", "mc_remove_start_boxes");

/** A `list` option's item. */
export interface MapOptionItem {
  key: string;
  name: string;
  desc: string;
}

export const MAP_OPTION_TYPES = [
  "bool",
  "number",
  "list",
  "string",
  "section",
] as const;
export type MapOptionType = (typeof MAP_OPTION_TYPES)[number];

/** One entry of `mapoptions.lua`. Values are the text of the form's fields, and
 *  empty text is a field left out. A `bool` default is `"1"` or `"0"`. */
export interface MapOption {
  key: string;
  name: string;
  desc: string;
  type: MapOptionType;
  def: string;
  min: string;
  max: string;
  step: string;
  maxlen: string;
  items: MapOptionItem[];
  section: string;
}

/** What the map's `mapoptions.lua` holds. */
export interface MapOptionsFile {
  /** Whether coilbox wrote it. */
  own: boolean;
  options: MapOption[];
  /** The entries the engine would not take. */
  skipped: string[];
}

/** Read `mapoptions.lua` at the root of the map that compiles into `outDir`.
 *  `file` is null when there is none. */
export const mcReadMapOptions = defineCommand<
  { outDir: string },
  { file: MapOptionsFile | null }
>("coilbox-mapconv", "mc_read_map_options");

/** Write `mapoptions.lua`. With no options it removes the file coilbox wrote. A
 *  file coilbox did not write is only overwritten with `takeOver`. */
export const mcWriteMapOptions = defineCommand<
  { outDir: string; options: MapOption[]; takeOver: boolean },
  FeaturePlacerResult
>("coilbox-mapconv", "mc_write_map_options");

/** What an overlay file holds. `heading` is the engine's 16 bit angle. */
export interface OverlayFileContents {
  name?: string;
  description?: string;
  valueName?: string;
  points: {
    x: number;
    z: number;
    value?: number;
    feature?: string;
    heading?: number;
  }[];
}

/** A file in the map's `mapconfig/overlays`. */
export interface OverlayFile {
  /** The file's name without `.lua`. */
  key: string;
  /** The digest of the whole file, or null for one that cannot be replaced or
   *  removed: a folder, a link, or a file that is too large or could not be read. */
  digest: string | null;
  /** The ids of the project and the overlay it is from, or null when it is not as
   *  coilbox wrote it. */
  stamp: { project: string; overlay: string } | null;
  /** What the file returns, or null when it did not run. */
  overlay: OverlayFileContents | null;
  /** Why it did not run, or null. */
  error: string | null;
}

/** Run the overlay files of the map that compiles into `outDir`. A folder that is
 *  not there gives no files. */
export const mcReadOverlays = defineCommand<
  { outDir: string },
  { files: OverlayFile[] }
>("coilbox-mapconv", "mc_read_overlays");

/** An overlay for `mcWriteOverlays`. `rot` is the document's degrees. */
export interface OverlayToWrite {
  /** Names the overlay, whatever its key. */
  id: string;
  key: string;
  name?: string;
  description?: string;
  valueName?: string;
  points: {
    x: number;
    z: number;
    rot: number;
    value?: number;
    feature?: string;
  }[];
  /** The digest of the file it may replace, or null when there was none. */
  replaces: string | null;
}

/** An overlay that was not written. */
export interface SkippedOverlay {
  /** Its place in the list that was sent, as two can have one key. */
  index: number;
  key: string;
  /** The key cannot be a file name, the id cannot go into a file, an earlier overlay
   *  has the key, the file that is there does not have the digest that was sent, or
   *  what is there is never replaced. */
  why: "badKey" | "badId" | "repeated" | "changed" | "stuck";
}

/**
 * Write each overlay as `mapconfig/overlays/<key>.lua` under the map's root, naming
 * `project`, and then remove the files in `removed`. A file is only replaced or
 * removed while it has the digest sent for it. If a file has changed, none is removed.
 * An overlay with no points is left out. `written` and `removed` are paths under the
 * map's root.
 */
export const mcWriteOverlays = defineCommand<
  {
    outDir: string;
    project: string;
    overlays: OverlayToWrite[];
    removed: { key: string; digest: string }[];
  },
  { written: string[]; removed: string[]; skipped: SkippedOverlay[] }
>("coilbox-mapconv", "mc_write_overlays");
