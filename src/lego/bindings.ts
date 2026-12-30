import { defineCommand } from "@picoframe/plugin-sdk";

import type { LanguageTexts } from "@/workshop/unitText";

import type { S3oModel } from "./importS3o";
import type { ExportedFile } from "./model";
import type { PieceRest } from "./pieceRest";
import type { DerivedField, FieldChange, KeptWhole } from "./reexport";
import type { S3oBuild } from "./s3oBuild";
import type {
  ScriptEvent,
  ScriptProbes,
  ScriptTimeline,
} from "./scriptPlayback";
import type { SheetImage } from "./textureSheet";

/**
 * Which atlas to place, where to read it from, and what to call it. The three
 * travel together because a texture's file name does not say which pack ships
 * it: `pack` is a pack's folder, or null for the first library's own atlas.
 */
export type AtlasRef = {
  /** The file name in the pack that ships it, which is what to read. */
  name: string;
  /**
   * The file name to write it as, which is what the s3o names. Derived by
   * `exportTextureName`, so a pack's generic name cannot land on a game's own
   * file.
   */
  writeAs: string;
} & (
  | { pack: string | null; shipped?: undefined }
  /**
   * `pack` is one of the packs that ship with coilbox, `shipped` in
   * {@link legoPacks}, rather than one the player added.
   */
  | { pack: string; shipped: true }
);

/**
 * What an export places in `unittextures`, which is one thing or the other.
 *
 * A unit built out of parts places the atlas it samples. A unit imported from
 * somebody else's model places its own textures out of the shared store.
 */
export interface ExportTextures {
  atlas: AtlasRef | null;
  /**
   * More files of a pack to place, such as its second texture and its normal
   * map. Copied as they are, where the atlas is given the alpha the engine reads
   * as team colour. Reported in `textures` and `texturesKept`.
   */
  also?: AtlasRef[];
  stored: StoredTextureRef[];
  /**
   * A folder to read every texture from instead of its pack or the store, by
   * the same file names: a campaign's copy of the unit (issue #4516).
   */
  sourceDir?: string;
}

/**
 * A texture out of the shared store to place in a game folder. What an imported
 * unit exports instead of an atlas: it draws with its own texture, and the name
 * it is written under is the game's own rather than a coilbox-prefixed one.
 */
export interface StoredTextureRef {
  /** The file in the store: `<sha256>.<ext>`. */
  key: string;
  /** What to call it in `unittextures`, which is what the s3o names. */
  writeAs: string;
  /**
   * Written over whatever is there on every export and recorded as the
   * export's own, rather than written once. Set for a mixed unit's combined
   * sheet (#3260), which is made from the build like the model is.
   */
  rewrite?: boolean;
}

/** A stored document. The JSON is parsed here, not in Rust. */
export interface LegoStoredItem {
  id: string;
  json: string;
}

/**
 * Projects and compounds are stored the same way and differ only in folder, so
 * one pair of commands serves both.
 */
export type LegoKind = "project" | "compound";

/**
 * Every saved unit and compound, in one call because the overview shows both.
 * `unread` names the files that could not be read, as `projects/<id>.json`, or
 * as `projects` when the folder is there and could not be. `root` is the full
 * path of the folder those names are in.
 */
export const legoList = defineCommand<
  Record<string, never>,
  {
    projects: LegoStoredItem[];
    compounds: LegoStoredItem[];
    unread: string[];
    root: string;
  }
>("coilbox-lego", "lego_list");

/** Write a document the caller serialized. Id charset: `[A-Za-z0-9-]+`. */
export const legoSave = defineCommand<
  { kind: LegoKind; id: string; json: string },
  Record<string, never>
>("coilbox-lego", "lego_save");

/**
 * Delete a document and its geometry file, and for a project its thumbnail and
 * export folder too.
 */
export const legoDelete = defineCommand<
  { kind: LegoKind; id: string },
  Record<string, never>
>("coilbox-lego", "lego_delete");

/**
 * Store an overview thumbnail. The caller renders it at a bounded size and
 * sends the encoded PNG, so there is nothing to decode or resize in Rust.
 */
export const legoThumbSave = defineCommand<
  { id: string; png: number[] },
  Record<string, never>
>("coilbox-lego", "lego_thumb_save");

/**
 * Write a built unit into a game folder: `objects3d/<unit>.s3o`, and the unit's
 * atlas into `unittextures/` when `atlas` is given. Units sharing an atlas share
 * the one copy, so exporting a second unit does not add a second PNG, and a
 * texture already at that path is left alone rather than overwritten.
 */
export const legoExport = defineCommand<
  {
    dir: string;
    unitName: string;
    /** What to place in `unittextures`. Null to write no texture at all. */
    textures: ExportTextures | null;
    /**
     * Replace a texture already at that name rather than leaving it alone.
     * Off by default. Has no bearing on the script or the unit definition,
     * which keep their own rule (issue #3245).
     */
    overwriteTexture: boolean;
    /**
     * Written when the game has no script for this unit yet, or replaces one
     * still exactly as the last export wrote it.
     */
    script: string | null;
    /** The digest the receipt holds for the script the last export wrote. */
    scriptWritten: string | null;
    /**
     * The per-piece collision volumes, for `scripts/coilbox/<unit>_collision.lua`.
     *
     * Coilbox's own file, so unlike the script it is rewritten on every export.
     * A unit that overrides nothing still sends one, which does nothing: the
     * unit script may already include it, and an include that finds no file is
     * an error the engine logs for every unit created. See
     * `pieceCollisionScript.ts`.
     */
    pieceCollision: string;
    /**
     * Written whole when the game has no unit definition for it yet. After
     * that only the fields in `unitDefFields` are brought up to date.
     */
    unitDef: string | null;
    /**
     * The fields the build decides, from `derivedFields`. Null when nothing
     * records coilbox writing the file already there, which keeps it whole.
     */
    unitDefFields: DerivedField[] | null;
    /**
     * The unit's name and description, for a game that reads neither from the
     * definition (issue #2683). Goes into `language/<code>/coilbox.json`, which
     * is coilbox's own file beside the game's `units.json` and never that file.
     *
     * Null for a game that names its units in their definitions, where the
     * words are already in `unitDef` and there is nothing to add.
     */
    text: { language: string; name: string; description: string } | null;
    model: S3oBuild;
    /**
     * Library weapons the unit fires, each as the workshop's compile wrote
     * `weapons/coilbox_<unit>_<key>.lua` (issue #3274). Rewritten on every
     * export. Absent or empty writes none.
     */
    weapons?: { name: string; contents: string }[];
    /**
     * The wreck the unit leaves when it dies (issue #3310):
     * `objects3d/coilbox/<unit>_dead.s3o`, rewritten on every export, and
     * `features/coilbox/<unit>_dead.lua`, which follows the script's rule.
     * `featureWritten` is the digest the receipt holds for that file.
     */
    wreck?: {
      model: S3oBuild;
      feature: string;
      featureWritten: string | null;
    };
  },
  {
    model: string;
    texture: string | null;
    /** `language/<code>/coilbox.json`, when `text` was sent. */
    language: string | null;
    script: string | null;
    /** True when a script was already there that the last export did not
     *  write, and it was left as it was. */
    scriptKept: boolean;
    /**
     * `lualibs/cob_vars.lua`, written because the script keeps shared COB unit
     * values. Null when the script shares none or a file was already there.
     */
    cobVars: string | null;
    /** True when `lualibs/cob_vars.lua` was already there and was left alone. */
    cobVarsKept: boolean;
    pieceCollision: string | null;
    /** The definition's path, when this export wrote to it. */
    unitDef: string | null;
    /** Why the definition already there was left exactly as it was, if it was. */
    unitDefKept: KeptWhole | null;
    /**
     * The derived fields a re-export changed, or kept because they had been
     * edited. A field already holding this build's value is not listed.
     */
    unitDefFields: FieldChange[];
    /** True when a texture of that name was already there and was left alone. */
    textureKept: boolean;
    /** The stored textures and the files in `also` that were written. */
    textures: string[];
    /** Those already there under that name, and left alone. */
    texturesKept: string[];
    /** The weapon files written. */
    weapons: string[];
    /** The wreck's model, when a wreck was sent. */
    wreckModel: string | null;
    /** The wreck's feature file, when this export wrote it. */
    wreckFeature: string | null;
    /** True when the feature file there has been changed since coilbox wrote
     *  it, or coilbox did not write it, and it was left alone. */
    wreckFeatureKept: boolean;
    /**
     * The files this run wrote, with the digest of what it wrote, for the
     * receipt (issue #2680). Never a file it kept, and never a texture: an
     * atlas is shared and an imported unit's textures land under the game's own
     * names, so neither is keyed on the unit name.
     */
    owned: ExportedFile[];
  }
>("coilbox-lego", "lego_export");

/**
 * Store the build picture a game maker took, until an export writes it into a
 * game (issue #3347). The caller renders and encodes it.
 */
export const legoPictureSave = defineCommand<
  { id: string; png: number[] },
  Record<string, never>
>("coilbox-lego", "lego_picture_save");

/** Where the stored build picture is on disk, or null before one is taken. */
export const legoPicturePath = defineCommand<
  { id: string },
  { path: string | null }
>("coilbox-lego", "lego_picture_path");

/**
 * Write the stored build picture to `unitpics/<unit>.png` in a game folder.
 *
 * `written` is the digest the receipt holds for that path. A file already there
 * is replaced only if it hashes to it: otherwise it is the game maker's, and
 * `kept` comes back true.
 */
export const legoExportPicture = defineCommand<
  { dir: string; unitName: string; id: string; written: string | null },
  { path: string; kept: boolean; owned: ExportedFile[] }
>("coilbox-lego", "lego_export_picture");

/** The pictures a game's `unitpics` folder already holds, by size and format. */
export interface PictureSurvey {
  /** PNGs by size, the most common first. */
  pngSizes: { width: number; height: number; count: number }[];
  /** Every other format present, by extension. */
  otherFormats: { extension: string; count: number }[];
}

export const legoPictureSurvey = defineCommand<{ dir: string }, PictureSurvey>(
  "coilbox-lego",
  "lego_picture_survey",
);

/**
 * Read a game folder's own `language/<code>/units.json` files, which is where
 * Beyond All Reason names every one of its units.
 *
 * The export drawer asks before it builds anything, because the answer decides
 * where this unit's name goes (issue #2683). `texts` is empty for a folder with
 * no `language` folder at all, which is every game that names its units in
 * their definitions.
 */
export const legoGameLanguage = defineCommand<
  { dir: string },
  { texts: LanguageTexts }
>("coilbox-lego", "lego_game_language");

/**
 * Say what an export left behind under a name the unit no longer uses, and
 * optionally clear it (issue #2680).
 *
 * Renaming a unit and exporting again writes a second set of files rather than
 * moving the first. `digests` are the ones the old receipt recorded, and a file
 * only comes back under `ours`, and is only ever removed, when its contents
 * still hash to one of them. Anything else is somebody's hand edit or the
 * game's own file, and comes back under `kept` untouched.
 */
export const legoExportStale = defineCommand<
  {
    dir: string;
    unitName: string;
    digests: string[];
    /** True to report only. What the drawer shows before offering the button. */
    dryRun: boolean;
  },
  {
    /** Still exactly what coilbox wrote. Removed unless this was a dry run. */
    ours: string[];
    /** There, but not what coilbox wrote, so left alone and only named. */
    kept: string[];
    /** Not there at all. */
    missing: string[];
    dryRun: boolean;
  }
>("coilbox-lego", "lego_export_stale");

/**
 * A texture for a Blender export to decode out of the store.
 *
 * `role` says which of the `.s3o`'s two it is, and Rust reads that to decide
 * what happens to the alpha channel: the picture the unit is painted with keeps
 * none, since the engine reads its alpha as the team-colour mask and a canvas
 * would premultiply the colour away by it.
 */
export interface BlenderTextureRef {
  key: string;
  writeAs: string;
  role: "colour" | "mask";
}

/** A texture a Blender export decoded and wrote out. */
export interface BlenderTextureWritten {
  path: string;
  width: number;
  height: number;
  /** Whether it was written smaller than the game's own copy of it. */
  scaled: boolean;
}

/**
 * Write a unit's `.glb` into a game folder, at `blender/<unit>.glb`. Separate
 * from `objects3d`, since a `.glb` is not something the engine reads: it is
 * for taking the unit into Blender, either to check it against the `.s3o` or
 * to finish it by hand.
 *
 * `textures` is for an imported unit's second texture, which carries no colour
 * and so has no slot in a glTF material. It is decoded and written beside the
 * `.glb` rather than dropped.
 */
export const legoExportGlb = defineCommand<
  {
    dir: string;
    unitName: string;
    bytes: number[];
    textures: BlenderTextureRef[];
  },
  {
    path: string;
    textures: BlenderTextureWritten[];
    /** The `.glb`, for the receipt: it is keyed on the unit name too (#2680). */
    owned: ExportedFile[];
  }
>("coilbox-lego", "lego_export_glb");

/**
 * Write a unit's `.obj` and `.mtl` into a game folder, at
 * `blender/<unit>.obj` and `.mtl`, alongside the texture the `.mtl` points its
 * `map_Kd` at. The copy is what makes the reference resolve: an `.mtl` naming a
 * texture that lives only in `unittextures/` elsewhere in the game folder would
 * not open correctly relocated on its own.
 *
 * One or the other. A unit built out of parts names `atlas`, copied across as
 * it stands. An imported unit names `textures`, which are decoded to PNG on the
 * way because Blender reads no `.dds`.
 */
export const legoExportObj = defineCommand<
  {
    dir: string;
    unitName: string;
    obj: string;
    mtl: string;
    /** The atlas to copy in beside the .obj and .mtl, for a built unit. */
    atlas: AtlasRef | null;
    /** An imported unit's own textures, decoded on the way in. */
    textures: BlenderTextureRef[];
  },
  {
    obj: string;
    mtl: string;
    texture: string | null;
    textures: BlenderTextureWritten[];
    /** Both files, for the receipt: both are keyed on the unit name (#2680). */
    owned: ExportedFile[];
  }
>("coilbox-lego", "lego_export_obj");

/**
 * Prepare the scratch `.sdd` a unit is tested in, at
 * `<dataDir>/games/<folder>`, and write the files the caller generated: the
 * `modinfo.lua`, the gadget that turns Lua unit scripts on, and, when given,
 * the side data naming a built unit as the start unit and the gadget that
 * spawns it. Where each lands is fixed on the Rust side. The
 * unit itself goes in afterwards through `legoExport`, which treats it as any
 * other game folder. `folder` must be coilbox's own scratch name.
 */
export const legoScratchGame = defineCommand<
  {
    dataDir: string;
    folder: string;
    modinfo: string;
    /**
     * The side data and the gadget that spawn a start unit. Both are left out
     * by a caller that has no single unit to start with, and a copy left in the
     * folder by an earlier launch is removed.
     */
    sidedata?: string;
    gadget?: string;
    unitScriptGadget: string;
    /**
     * `LuaRules/main.lua` and `LuaRules/draw.lua`, each only for a base game
     * that lacks it. One left out is removed from the folder (issue #4475).
     */
    luaRulesMain?: string;
    luaRulesDraw?: string;
    /** What "Play with this unit" adds on top (issue #3341). */
    sandbox?: ScratchSandbox;
    /**
     * `download/coilbox_build_list.tdf`, which puts the units on base game
     * builders' build lists (issue #4515). Left out, it is removed.
     */
    buildList?: string;
    /**
     * `LuaRules/Gadgets/coilbox_player_limit.lua`, which holds a warpath's player
     * to their unlocked units (issue #5005). Left out, it is removed.
     */
    playerLimitGadget?: string;
  },
  { dir: string }
>("coilbox-lego", "lego_scratch_game");

/**
 * Remove what units that left a mutator's set wrote into its scratch game
 * (issue #4521).
 *
 * Only inside `games/<folder>` with a `coilbox-lego-*.sdd` folder, and only
 * files that still hash to a digest the unit's export recorded. A file that
 * does not is left and named under `kept`. `textures` are bare file names in
 * `unittextures/`, which carry no digest, so the caller must name only ones
 * no remaining unit uses.
 */
export const legoScratchPrune = defineCommand<
  {
    dataDir: string;
    folder: string;
    units: {
      unitName: string;
      digests: string[];
      /**
       * For a unit that stays in the set (issue #4528): remove just these
       * parts of it. Left out, the unit left the set and all its files go.
       */
      only?: ("weapons" | "wreck")[];
    }[];
    textures: string[];
  },
  { removed: string[]; kept: string[] }
>("coilbox-lego", "lego_scratch_prune");

/**
 * Remove a deleted campaign's, conquest's or run's units mutator and the stamp
 * beside it (issues #4543 and #4518). Only the folder names `unitsFolder` in
 * `src/lib/generatedGames.ts` makes, so the Test drawer's folder and every
 * installed game are refused. `removed` is false when it never launched with
 * units, so there was no folder.
 */
export const legoScratchRemove = defineCommand<
  { dataDir: string; folder: string },
  { removed: boolean }
>("coilbox-lego", "lego_scratch_remove");

/**
 * The sandbox's files, generated by `src/lego/sandbox.ts`. The plugin writes the
 * build menu entry, the gadget and the mission where the engine looks for each,
 * and installs the mission runtime when `shipRuntime` is set.
 */
export interface ScratchSandbox {
  download: string;
  gadget: string;
  missionId: string;
  mission: string;
  /** False when the base game already bundles a new enough runtime. */
  shipRuntime: boolean;
}

/**
 * The packs beside the first library, by folder name and in load order. `names`
 * are the player's, in the folder `dir`, and `shipped` come with coilbox.
 */
export const legoPacks = defineCommand<
  Record<string, never>,
  { dir: string; names: string[]; shipped: string[] }
>("coilbox-lego", "lego_packs");

/**
 * Parse an `.s3o` the user picked, so the builder can try to recover the
 * project it was exported from. Reading only: whether coilbox wrote it is a
 * question about the parts pack, which lives here rather than in Rust.
 */
export const legoReadS3o = defineCommand<{ path: string }, S3oModel>(
  "coilbox-lego",
  "lego_read_s3o",
);

/**
 * Write a unit's model alone to an exact path, and nothing else: no
 * definition, no script, no collision file. For a unit opened to fix one
 * thing and save it back, over the file it came from or to a chosen path.
 * `path` must be absolute.
 */
export const legoSaveS3o = defineCommand<
  { path: string; model: S3oBuild },
  { path: string }
>("coilbox-lego", "lego_save_s3o");

/**
 * Write a `.glb`'s bytes to an exact path the user chose, and nothing else:
 * no game folder, and no texture beside it, since the picture is already
 * embedded in the bytes. `path` must be absolute.
 */
export const legoSaveGlb = defineCommand<
  { path: string; bytes: number[] },
  { path: string }
>("coilbox-lego", "lego_save_glb");

/** Write text to an exact path the user chose. `path` must be absolute. */
export const legoWriteTextFile = defineCommand<
  { path: string; text: string },
  { path: string }
>("coilbox-lego", "lego_write_text_file");

/** Read a UTF-8 text file the user chose. `path` must be absolute. */
export const legoReadTextFile = defineCommand<
  { path: string },
  { text: string }
>("coilbox-lego", "lego_read_text_file");

/** One piece of an imported model. The vertices are in the sidecar, not here. */
export interface ImportedPiece {
  name: string;
  offset: [number, number, number];
  /** Null for a piece with no geometry: a hierarchy node, flare or aim point. */
  meshId: string | null;
  children: ImportedPiece[];
}

/** One of the two textures the model header names, once it has been looked for. */
export interface ImportedTexture {
  /** The file in the shared store, or null when it could not be found. */
  key: string | null;
  /** What the header names, or what the file found was actually called. */
  name: string;
  /** Where it was read from, so it can be refreshed after an edit elsewhere. */
  source: string | null;
  /** The stored copy has its alpha turned over from the file at `source`. */
  invertAlpha?: boolean;
}

/**
 * What one import produced.
 *
 * The three header fields are null for a format that has no header to take them
 * from, which is a `.glb`. An `.s3o` ships a collision sphere its author set and
 * the project pins it, so re-exporting the unit cannot quietly hand it a
 * different one. A `.glb` has never held one, so the builder measures the unit
 * as it goes, exactly as it does for a unit built out of parts.
 */
export interface S3oImport {
  radius: number | null;
  height: number | null;
  mid: [number, number, number] | null;
  root: ImportedPiece;
  texture: ImportedTexture;
  /** The second texture the header names, under the header's own name for it:
   *  glow in red, reflectivity in green, and a one-bit cut-out in alpha. */
  texture2: ImportedTexture;
  meshes: number;
  vertices: number;
  triangles: number;
  /** Pieces whose index list was quads or a strip and had to be converted. */
  converted: number;
  /** How large the packed geometry sidecar is. */
  bytes: number;
}

/**
 * Import somebody else's `.s3o` as raw geometry, writing the meshes into
 * `lego/geometry/<id>.bin.gz` and putting its textures in the shared store.
 *
 * The vertices never come back over the IPC: the largest model measured is 15.0
 * MB as JSON against 3.1 MiB packed, and the frontend reads the sidecar over
 * the asset protocol instead. See `rawGeometry.ts`.
 */
export const legoImportS3o = defineCommand<
  { path: string; id: string },
  S3oImport
>("coilbox-lego", "lego_import_s3o");

/**
 * Write `lego/geometry/<id>.bin.gz` from a gzipped blob packed here, replacing
 * the one before it. How a unit of parts keeps the meshes of a piece lifted
 * from a game (#3259).
 */
export const legoGeometrySave = defineCommand<
  { id: string; bytes: number[] },
  { bytes: number }
>("coilbox-lego", "lego_geometry_save");

/** What one import of a `.3do` produced, on top of what any import produces. */
export interface ThreeDoImport extends S3oImport {
  /** Faces named no texture at all and whose Total Annihilation palette entry
   *  (`unittextures/tatex/palette.pal`) could not be resolved, because the file
   *  was not found beside the model or the entry named is outside the 256 it
   *  holds. Drawn plain and counted. A face whose entry did resolve is drawn in
   *  its real colour and is not counted here. */
  paletteFaces: number;
  /** Tiles the model asked for that nothing on disk matched. Their faces are
   *  drawn plain, and naming them is how anybody works out what is missing. */
  missingTextures: string[];
  /** Child pieces dropped because they shared an earlier sibling's name and
   *  drew and rooted nothing of their own, so nothing could ever have reached
   *  them by that name. See `is_dead_duplicate` in the Rust import. */
  droppedPieces: number;
  /** Faces dropped as base plates: a large flat quad facing straight down,
   *  which is the footprint a Total Annihilation era exporter left for the
   *  selection box rather than real geometry. Nothing is wrong with the
   *  model, these are simply not drawn. */
  basePlateFaces: number;
  /** How many distinct tiles the model names, so the panel can say how many of
   *  them were found. */
  tiles: number;
  /** Whether this unit's texture is a sheet a batch conversion (issue #2573)
   *  already left beside the model, rather than one packed just for this
   *  import. True means it shares the same texture the rest of that game's
   *  converted units do. */
  sheetReused: boolean;
}

/**
 * Name the tiles a `.3do` asks for, before anything imports it.
 *
 * The pair to {@link legoReadS3o}, for the same reason: a model unpacked out of
 * a packed archive needs its textures put beside it first, and only the model
 * says which ones. Both spellings of each name come back, because the engine
 * appends `00` to a `.3do` texture name unless the game lists it in
 * `teamtex.txt`.
 */
export const legoRead3do = defineCommand<
  { path: string },
  { textures: string[] }
>("coilbox-lego", "lego_read_3do");

/**
 * Import a `.3do`, the older model format, as raw geometry.
 *
 * A conversion rather than a read, which is why it is its own command. An
 * `.s3o` names one texture and stores coordinates into it. A `.3do` names a
 * tile per face and stores no coordinates at all: a face is stretched over the
 * whole of its tile. So the tiles are packed into one sheet and every face is
 * given real coordinates onto it, and what comes out is an ordinary unit that
 * exports as an ordinary `.s3o`.
 */
export const legoImport3do = defineCommand<
  { path: string; id: string },
  ThreeDoImport
>("coilbox-lego", "lego_import_3do");

/**
 * Name the textures one of the Assimp formats asks for, before importing it.
 *
 * The pair to `legoRead3do`, for the same reason: a model unpacked out of a
 * packed archive needs its textures put beside it first. Where that one reads
 * the model, this mostly reads the Lua file next to it, since Collada carries
 * no texture binding of its own.
 */
export const legoReadDae = defineCommand<
  { path: string },
  { textures: string[] }
>("coilbox-lego", "lego_read_dae");

/** What one import of an Assimp format produced, on top of what any import
 *  produces. */
export interface DaeImport extends S3oImport {
  /** Nodes carrying a rotation or a scale, which an `.s3o` piece cannot, so
   *  theirs was baked into their own vertices. */
  transformed: number;
  /** Faces dropped for not being triangles, which is points and lines. A Spring
   *  model has no way to hold either. */
  droppedFaces: number;
  /** How many different textures the materials name, when the first of them is
   *  the one used, and 0 when it is not. A Spring unit has one texture. */
  imagesUsed: number;
  /** Pieces with geometry that says nothing about where a texture goes. */
  unmapped: number;
  /** Animations an `.fbx` holds, which are left out. */
  animations: number;
  /** Pictures stored inside the file, which are not taken out. */
  embeddedTextures: number;
  /** Whether an `.fbx` had several objects at its top level, so a root was
   *  added to hold them. */
  inventedRoot: boolean;
  /** How many metres long a `.dae` says its unit is, or null when it does not
   *  say or is another format. Nothing has been scaled by it. */
  unit: number | null;
}

/**
 * Import one of the formats the engine loads through Assimp, or an `.fbx` or
 * `.stl` picked off disk, as raw geometry.
 *
 * A conversion rather than a read, as a `.3do` is, though a smaller one: the
 * reader hands back triangles with a normal and a coordinate per vertex. The
 * texture comes from the Lua file beside the model. Failing that it comes from
 * the model's own material, for an `.fbx` and for a file of the maker's `own`.
 */
export const legoImportDae = defineCommand<
  { path: string; id: string; own?: boolean },
  DaeImport
>("coilbox-lego", "lego_import_dae");

/** What one import of a `.glb` produced, on top of what any import produces. */
export interface GlbImport extends S3oImport {
  /** Parts of the file that draw points or lines, which a Spring model has no
   *  way to hold, and which were left out. */
  skipped: number;
  /** Meshes the file carried no normals for, whose normals were worked out from
   *  the faces. glTF says a reader does this rather than refusing. */
  flatShaded: number;
  /** How many distinct pictures the file's materials paint with. A Spring unit
   *  has one texture, so anything above one means the first was taken. */
  imagesUsed: number;
  /** Whether the file had several objects at its top level and a root was added
   *  to hold them, since a Spring model has exactly one root piece. */
  inventedRoot: boolean;
  /** Objects carrying a rotation or a scale, which an `.s3o` piece cannot, so
   *  theirs was baked into their own vertices. */
  transformed: number;
  /** Doubled pieces folded back into one: every `.glb` coilbox 1.12.0 or
   *  earlier wrote gave a piece with geometry two nodes under the same name,
   *  an empty holding a same-named mesh, and this is how many of that exact
   *  shape were folded back rather than kept as two pieces. */
  folded: number;
  /** Whether the picture that came out of the file carries alpha, which an
   *  `.s3o` reads as the team-colour mask. False means it was fully opaque and
   *  the mask was written to nothing, since fully opaque means the engine paints
   *  every pixel of the unit in the player's colour. */
  teamMask: boolean;
  /** The picture the file names that could not be read, when there is one. */
  missingImage: string | null;
}

/**
 * Import a binary glTF as raw geometry, keeping its object tree as the piece
 * tree.
 *
 * The way back from Blender, and the other end of `exportGlb.ts`. What it
 * produces is the same shape an imported `.s3o` is, down to the geometry
 * sidecar, so nothing past this point knows which format a unit came in
 * through.
 *
 * A `.glb` carries one picture where an `.s3o` names two, and its objects carry
 * a full transform where an `.s3o` piece carries a position. Both gaps are
 * reported rather than papered over: see the fields above.
 */
export const legoImportGlb = defineCommand<
  { path: string; id: string },
  GlbImport
>("coilbox-lego", "lego_import_glb");

/**
 * Put a texture in the shared store, for changing which one a unit draws with
 * or for picking up an edit made outside coilbox. The store is keyed by
 * content, so unchanged bytes cost no write and changed bytes get a new key.
 */
export const legoTextureImport = defineCommand<
  { path: string; invertAlpha?: true },
  { key: string; name: string; bytes: number }
>("coilbox-lego", "lego_texture_import");

/**
 * Put a texture a shared module code carried (#5073) in the store, under the
 * key the sender's store gave it. Refused unless the key is the bytes' own
 * content hash, so a code cannot name a file or replace one already held.
 */
export const legoTextureSave = defineCommand<
  { key: string; bytes: number[] },
  { key: string }
>("coilbox-lego", "lego_texture_save");

/**
 * Watch the files an open unit's textures came from, replacing any earlier
 * watch. An empty list stops watching. Each edit that has settled arrives once
 * as {@link LEGO_TEXTURE_CHANGED_EVENT} (issue #3225).
 */
export const legoTextureWatch = defineCommand<
  { paths: string[] },
  { watching: number }
>("coilbox-lego", "lego_texture_watch");

/** Emitted when a watched texture file has been edited and has stopped
 *  changing. The payload is `{ path }`, the path as it was handed to
 *  {@link legoTextureWatch}. */
export const LEGO_TEXTURE_CHANGED_EVENT = "coilbox-lego://texture-changed";

/**
 * A stored texture as a PNG `data:` URL, decoded and scaled to fit inside 2048
 * if the game's own copy is larger.
 *
 * The store holds the game's file as it shipped, usually a `.dds` no webview
 * reads as an image. The `.glb` export embeds the decoded picture, and the
 * Texture tab draws its small preview from it.
 */
export const legoTexturePng = defineCommand<
  { key: string },
  { dataUrl: string; width: number; height: number; scaled: boolean }
>("coilbox-lego", "lego_texture_png");

/**
 * A parts atlas as a PNG `data:` URL, with the alpha the engine reads: an atlas
 * with no alpha channel comes back with an alpha of 0, and one with its own
 * alpha comes back as it is. The `.glb` export bakes team colour in by it.
 */
export const legoAtlasPng = defineCommand<
  { atlas: AtlasRef },
  { dataUrl: string }
>("coilbox-lego", "lego_atlas_png");

/**
 * One particle bitmap already extracted to a path on disk, decoded with its
 * alpha kept as a PNG `data:` URL.
 */
export const legoBitmapPng = defineCommand<
  { path: string },
  { dataUrl: string; width: number; height: number }
>("coilbox-lego", "lego_bitmap_png");

/**
 * Delete every stored texture `keep` does not name. Called after a texture
 * changes, because a content-addressed store leaves the version before it
 * behind.
 */
export const legoTexturePrune = defineCommand<
  { keep: string[] },
  { removed: number }
>("coilbox-lego", "lego_texture_prune");

/**
 * A texture the composer just built, back from the store. Shaped like
 * `store_sheet`'s own result: no `source`, because the bytes are pixels
 * coilbox composed out of the caller's own layers rather than a file it read,
 * so there is nothing on disk to refresh it from.
 */
export interface ComposedTexture {
  key: string;
  name: string;
  source: null;
}

/**
 * The width and height of each picture a mixed unit's combined sheet is laid
 * out from (#3260), in the order given. A `.dds` is measured off its header.
 */
export const legoTextureSizes = defineCommand<
  { images: SheetImage[] },
  { width: number; height: number }[]
>("coilbox-lego", "lego_texture_sizes");

/**
 * Paint a mixed unit's two combined sheets (#3260) and put both in the store.
 * Each region copies `crop`, in its source's own UVs, into `dest` on the
 * sheet. See `src/lego/textureSheet.ts` for the layout.
 */
export const legoTextureSheet = defineCommand<
  {
    width: number;
    height: number;
    regions: {
      colour: SheetImage;
      shading: SheetImage | null;
      crop: [number, number, number, number];
      dest: [number, number, number, number];
    }[];
    names: { texture1: string; texture2: string };
  },
  { texture: ComposedTexture; texture2: ComposedTexture }
>("coilbox-lego", "lego_texture_sheet");

/**
 * Build an s3o's first texture from a separate colour picture and an optional
 * team-colour mask, in the channel layout the engine reads: RGB colour, alpha
 * the mask. See `coilbox_texture::compose_texture1` for the proof.
 */
export const legoTextureComposeColour = defineCommand<
  { colour: string; mask: string | null; name: string },
  ComposedTexture
>("coilbox-lego", "lego_texture_compose_colour");

/**
 * Build an s3o's second texture from separate glow and reflectivity maps, red
 * and green respectively, blue unused. Neither input carries the one-bit
 * visibility cutout the engine also reads from this texture, so `existing` is
 * the unit's current second texture by its store key: its alpha survives into
 * the result where the sizes allow it, rather than the cutout being flattened
 * to fully visible. `null` when the unit has no second texture yet, which
 * writes fully visible because there is then no cutout to lose. See
 * `coilbox_texture::compose_texture2` for the exact rule. At least one of
 * `glow` and `reflectivity` is required.
 */
export const legoTextureComposeShading = defineCommand<
  {
    glow: string | null;
    reflectivity: string | null;
    existing: string | null;
    name: string;
  },
  ComposedTexture
>("coilbox-lego", "lego_texture_compose_shading");

/**
 * Play a unit's own script and report where its pieces are on every frame.
 *
 * `pieces` is the unit's piece names, which is what `piece("name")` resolves
 * against and the order the timeline's numbers come back in. A script that
 * throws, loops or names a piece the unit does not have is not an error: the
 * timeline carries the reason along with whatever it managed first.
 */
export const legoRunScript = defineCommand<
  {
    script: string;
    unitName: string;
    pieces: string[];
    events: ScriptEvent[];
    frames: number;
    /** The unit's own definition, for a script that reads one. Absent for a
     *  unit built out of parts, which has none. */
    unitDef?: Record<string, unknown> | null;
    /** The library files the script pulls in, keyed by the name it asks for.
     *  A name with no file behind it is noted rather than failed. */
    includes?: Record<string, string> | null;
    /** Where each piece sits, in the same order as `pieces`, for a script that
     *  asks where one of them is. */
    rest?: PieceRest[] | null;
    /** Unit values to seed before the first frame runs, keyed by id. A
     *  script's own `SetUnitValue` still overrides its own id. */
    values?: Record<number, number>;
  },
  ScriptTimeline
>("coilbox-lego", "lego_run_script");

/**
 * Ask a script which of its pieces do which job.
 *
 * Calls the call-ins that answer with a piece and reads what comes back, which
 * is the script's own answer rather than something inferred from motion. Each
 * is called several times, because a builder with more than one nozzle cycles
 * them and a single call sees one of them.
 *
 * Not a run: nothing is animated and no frames pass. A script that will not
 * load, or that answers badly, comes back saying so rather than throwing.
 */
export const legoProbeScript = defineCommand<
  {
    script: string;
    unitName: string;
    pieces: string[];
    /** Call-in names, such as `QueryNanoPiece`. */
    callins: string[];
    /** The unit's own definition, for a script that reads one. */
    unitDef?: Record<string, unknown> | null;
    /** The library files the script pulls in, keyed by the name it asks for. */
    includes?: Record<string, string> | null;
    /** Where each piece sits, in the same order as `pieces`. */
    rest?: PieceRest[] | null;
  },
  ScriptProbes
>("coilbox-lego", "lego_probe_script");

/** Reveal an exported unit in the file manager. */
export const legoOpenPath = defineCommand<
  { path: string },
  { opened: boolean }
>("coilbox-lego", "lego_open_path");
