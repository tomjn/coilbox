/**
 * Reading a game's own particle bitmaps and packing them into one atlas for
 * the preview's effects layer.
 *
 * `ProjectileDrawer` reads `gamedata/resources.lua`, prefixes `bitmaps/`, and
 * falls back to the base content's defaults when a game ships neither the file
 * nor a smoke table (`ProjectileDrawer.cpp:98-150,231,137-145`). `RESOURCES_LUA`
 * plays that same lookup back through unitsync, with the game and its
 * dependencies mounted, and answers only the name and whether it exists.
 * unitsync's `LuaParser::LoadFile` hands data back with `lua_pushstring`,
 * which stops at the first zero byte (LuaParser.cpp:715), and a TGA's first
 * byte is zero, so Lua cannot return the bytes here. `loadEffectBitmaps` reads
 * them separately, through `unitsyncArchiveExtract`.
 *
 * The image decode and canvas draw are pulled out into `buildAtlas` so a test
 * can replace them: a real decode never resolves in an environment with no
 * image pipeline.
 */

import { t } from "@lingui/core/macro";
import { join, tempDir } from "@tauri-apps/api/path";
import * as THREE from "three";
import { unitsyncArchiveExtract, unitsyncLuaExec } from "@/content/bindings";
import { primeScan } from "@/content/config";
import { legoBitmapPng } from "./bindings";
import {
  BITMAP_EXPLO,
  BITMAP_HEATCLOUD,
  BITMAP_LASER,
  BITMAP_LASER_END,
  BITMAP_MUZZLE_FLAME,
  BITMAP_SMOKE,
  BITMAP_WAKE,
} from "./effects";
import type { EffectsAtlas } from "./pages/components/effectsLayer";

/** The Lua that finds and reads the bitmaps, run with the game mounted. */
export const RESOURCES_LUA = `
local function field(t, key)
  if type(t) ~= 'table' then return nil end
  for k, v in pairs(t) do
    if type(k) == 'string' and string.lower(k) == key then return v end
  end
  return nil
end

-- The engine reads gamedata/resources.lua through the game and the base
-- content under it (ProjectileDrawer.cpp:98). With neither, these are the
-- base content's defaults (springcontent/gamedata/resources.lua:97-112).
local textures = { explo = 'explo.tga', heatcloud = 'explo.tga', wake = 'wake.tga', laserfalloff = 'laserfalloff.tga', laserend = 'laserend.tga' }
local smoke = nil
if VFS.FileExists('gamedata/resources.lua') then
  local ok, res = pcall(VFS.Include, 'gamedata/resources.lua')
  if ok then
    local graphics = field(res, 'graphics')
    textures = field(graphics, 'projectiletextures') or {}
    smoke = field(graphics, 'smoke')
  end
end

-- VFS.LoadFile cannot return these bytes: unitsync's LuaParser::LoadFile
-- hands the data back with lua_pushstring, which stops at the first zero
-- byte (LuaParser.cpp:715), and a TGA's first byte is zero. So this only
-- says whether the file is there, and the caller fetches the bytes another
-- way, through unitsync_archive_extract.
local function present(file)
  return VFS.FileExists('bitmaps/' .. file) and '1' or ''
end

local out = {}
local function add(key, file)
  if type(file) ~= 'string' then file = nil end
  out[#out + 1] = key .. '|' .. (file or '') .. '|' .. (file and present(file) or '')
end

add('muzzleflame', field(textures, 'muzzleflametexture') or field(textures, 'explo'))
add('laserfalloff', field(textures, 'laserfalloff'))
add('laserend', field(textures, 'laserend'))
add('heatcloud', field(textures, 'heatcloud'))
add('explo', field(textures, 'explo'))
add('wake', field(textures, 'wake'))
if type(smoke) == 'table' and #smoke > 0 then
  for i = 1, #smoke do add('smoke' .. i, smoke[i]) end
else
  for i = 0, 11 do add('smoke' .. (i + 1), string.format('smoke/smoke%02d.tga', i)) end
end
return table.concat(out, ';')
`;

export interface BitmapFile {
  /** "muzzleflame", "laserfalloff", "laserend", "heatcloud", "explo", "wake",
   *  or "smoke1", "smoke2" and so on. */
  key: string;
  /** The name under `bitmaps/`, or null when the game names none. */
  file: string | null;
  /** Whether the file exists under `bitmaps/` in the game or its dependencies. */
  present: boolean;
}

/** Turns one `\X` escape back into the literal character it stands for,
 *  which covers both `%q`'s `\\` and `\"` in one pass. */
function unescapeQuoted(source: string): string {
  let out = "";
  for (let i = 0; i < source.length; i++) {
    if (source[i] === "\\" && i + 1 < source.length) {
      i++;
      out += source[i];
      continue;
    }
    out += source[i];
  }
  return out;
}

export function parseBitmaps(result: string | undefined): BitmapFile[] {
  if (!result) return [];
  let trimmed = result.trim();
  if (trimmed.startsWith('"')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('"')) trimmed = trimmed.slice(0, -1);
  const line = unescapeQuoted(trimmed);
  if (line === "") return [];

  const out: BitmapFile[] = [];
  for (const entry of line.split(";")) {
    const [rawKey, rawFile, rawPresent] = entry.split("|");
    const key = rawKey ?? "";
    if (key === "") continue;
    out.push({
      key,
      file: rawFile ? rawFile : null,
      present: rawPresent === "1",
    });
  }
  return out;
}

/** The atlas slot a key goes in, one of the `BITMAP_*` slots, or
 *  `BITMAP_SMOKE + n - 1` for smoke n. */
export function slotOf(key: string): number {
  if (key === "muzzleflame") return BITMAP_MUZZLE_FLAME;
  if (key === "laserfalloff") return BITMAP_LASER;
  if (key === "laserend") return BITMAP_LASER_END;
  if (key === "heatcloud") return BITMAP_HEATCLOUD;
  if (key === "explo") return BITMAP_EXPLO;
  if (key === "wake") return BITMAP_WAKE;
  const smoke = /^smoke(\d+)$/.exec(key);
  if (smoke) return BITMAP_SMOKE + Number(smoke[1]) - 1;
  return -1;
}

export interface ShelfRect {
  slot: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Shelf packs the images tallest first, one pixel apart from their
 * neighbours and from the row below, so linear filtering never samples a
 * neighbour's edge.
 */
export function packShelves(
  sizes: { slot: number; width: number; height: number }[],
): { width: number; height: number; rects: ShelfRect[] } {
  const sorted = [...sizes].sort((a, b) => b.height - a.height);

  const widest = sorted.reduce((max, size) => Math.max(max, size.width), 0);
  const paddedArea = sorted.reduce(
    (sum, size) => sum + (size.width + 1) * (size.height + 1),
    0,
  );
  const width = Math.max(widest, Math.ceil(Math.sqrt(paddedArea)));

  const rects: ShelfRect[] = [];
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  for (const size of sorted) {
    if (x > 0 && x + size.width > width) {
      y += rowHeight + 1;
      x = 0;
      rowHeight = 0;
    }
    rects.push({
      slot: size.slot,
      x,
      y,
      width: size.width,
      height: size.height,
    });
    x += size.width + 1;
    rowHeight = Math.max(rowHeight, size.height);
  }

  return { width, height: y + rowHeight, rects };
}

export interface EffectBitmaps {
  atlas: EffectsAtlas | null;
  /** What the panel says about the bitmaps, or null when every one loaded. */
  note: string | null;
}

function listed(names: string[]): string {
  const head = names.slice(0, -1).join(", ");
  const last = names[names.length - 1];
  return names.length === 1 ? last : t`${head} and ${last}`;
}

/** Names the bitmaps the game does not have and the ones it has that coilbox
 *  could not read, or null when every one loaded. */
export function missingNote(
  missing: string[],
  unread: string[] = [],
): string | null {
  const notes: string[] = [];
  if (missing.length > 0) {
    const list = listed(missing);
    notes.push(
      t`The game has no ${list}, so those are drawn as a plain round sprite.`,
    );
  }
  if (unread.length > 0) {
    const list = listed(unread);
    notes.push(
      t`Coilbox could not read ${list}, so those are drawn as a plain round sprite.`,
    );
  }
  return notes.length > 0 ? notes.join(" ") : null;
}

/** Plain English names for the keys `RESOURCES_LUA` can report with no file,
 *  so the note reads as plain words rather than a `resources.lua` key. */
function plainName(key: string): string | undefined {
  switch (key) {
    case "muzzleflame":
      return t`muzzle flame bitmap`;
    case "laserfalloff":
      return t`laser bitmap`;
    case "laserend":
      return t`laser end bitmap`;
    case "heatcloud":
      return t`heat cloud bitmap`;
    case "explo":
      return t`explosion bitmap`;
    case "wake":
      return t`wake bitmap`;
  }
}

/** How a missing entry is named in a note: by its file under `bitmaps/` when
 *  it has one, otherwise in plain words for the key. */
function missingName(entry: { key: string; file: string | null }): string {
  if (entry.file) return `bitmaps/${entry.file}`;
  const smoke = /^smoke(\d+)$/.exec(entry.key);
  if (smoke) {
    const number = smoke[1];
    return t`smoke bitmap ${number}`;
  }
  return plainName(entry.key) ?? entry.key;
}

// The engine builds four base archives (`cont/base/CMakeLists.txt:2-5`), and
// a game's own gamedata/resources.lua often names a bitmap that lives only
// in one of them, such as Balanced Annihilation's laserfalloff.tga and smoke
// set, which live in bitmaps.sdz. Tried after the game and its dependencies,
// since a mod archive outranks base content in the engine's own VFS order.
const BASE_ARCHIVES = ["bitmaps.sdz", "springcontent.sdz"];

interface AtlasEntry {
  slot: number;
  dataUrl: string;
  width: number;
  height: number;
}

/**
 * Decodes and draws every loaded bitmap into one atlas canvas, at the rects
 * `packShelves` works out, and answers a texture ready for the effects layer.
 *
 * Pulled out on its own so a test can replace it: decoding a data URL and
 * drawing into a canvas both need a real image pipeline, which an
 * environment built for logic tests does not have.
 */
async function buildAtlas(entries: AtlasEntry[]): Promise<{
  texture: THREE.Texture;
  packed: { width: number; height: number; rects: ShelfRect[] };
  failed: number[];
}> {
  const loaded: {
    slot: number;
    width: number;
    height: number;
    image: HTMLImageElement;
  }[] = [];
  const failed: number[] = [];

  for (const entry of entries) {
    try {
      const image = new Image();
      image.src = entry.dataUrl;
      await image.decode();
      loaded.push({
        slot: entry.slot,
        width: entry.width,
        height: entry.height,
        image,
      });
    } catch {
      failed.push(entry.slot);
    }
  }

  const packed = packShelves(
    loaded.map(({ slot, width, height }) => ({ slot, width, height })),
  );

  const canvas = document.createElement("canvas");
  canvas.width = packed.width;
  canvas.height = packed.height;
  const context = canvas.getContext("2d");
  if (context) {
    for (const rect of packed.rects) {
      const image = loaded.find((entry) => entry.slot === rect.slot)?.image;
      if (image) context.drawImage(image, rect.x, rect.y);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.needsUpdate = true;

  return { texture, packed, failed };
}

/**
 * `buildAtlas` behind a mutable reference, so a test can replace it with
 * `vi.spyOn(atlasBuilder, "build")`. A plain named export cannot be
 * intercepted this way: `loadEffectBitmaps` calls it as a direct binding, not
 * through the module's exports object, so a spy on the export would never be
 * seen. Real decoding and drawing need an image pipeline no logic test has.
 */
export const atlasBuilder = { build: buildAtlas };

/**
 * Reads a game's particle bitmaps through unitsync and packs the ones it has
 * into one atlas, noting the rest as drawn plain instead.
 */
export async function loadEffectBitmaps(
  target: { enginePath: string; dataDir: string },
  archive: string,
): Promise<EffectBitmaps> {
  const res = await unitsyncLuaExec({
    ...target,
    archive,
    source: RESOURCES_LUA,
  });
  if (res.error) {
    const reason = res.error;
    return {
      atlas: null,
      note: t`Could not read the game's bitmaps, so effects are drawn as a plain round sprite: ${reason}`,
    };
  }

  const bitmaps = parseBitmaps(res.result);
  const smokeCount = Math.max(
    1,
    bitmaps.filter((bitmap) => bitmap.key.startsWith("smoke")).length,
  );

  // One folder for every bitmap this load extracts, staged the way
  // `gameImport.ts`'s `stageModel` stages a model. Left for the OS to
  // reclaim: there is no delete-file command exposed to the frontend, and
  // adding one for this alone would be more to go wrong than a few
  // megabytes in the temp folder.
  const folder = await join(
    await tempDir(),
    `coilbox-effect-bitmaps-${crypto.randomUUID()}`,
  );

  // A bitmap missing from the game's own archive is usually shipped by one
  // of its dependencies instead, so the dependency list is fetched only
  // once, and only if a bitmap actually needs it.
  let dependencyArchives: string[] | null = null;
  async function dependencyArchiveNames(): Promise<string[]> {
    if (dependencyArchives) return dependencyArchives;
    const scan = await primeScan(target.enginePath, target.dataDir);
    const game = scan.games.find((g) => g.primaryArchive.name === archive);
    dependencyArchives = game ? game.dependencyArchives.map((a) => a.name) : [];
    return dependencyArchives;
  }

  const missing: string[] = [];
  // In the game, but not something coilbox could turn into a picture.
  const unread: string[] = [];
  const entries: AtlasEntry[] = [];
  for (const bitmap of bitmaps) {
    if (!bitmap.file || !bitmap.present) {
      missing.push(missingName(bitmap));
      continue;
    }
    const member = `bitmaps/${bitmap.file}`;
    const dest = await join(folder, bitmap.file);
    try {
      let extracted = await unitsyncArchiveExtract({
        ...target,
        archive,
        file: member,
        dest,
      });
      if (extracted.errors.length > 0) {
        let found = false;
        const fallbacks = [
          ...(await dependencyArchiveNames()),
          ...BASE_ARCHIVES,
        ];
        for (const dep of fallbacks) {
          extracted = await unitsyncArchiveExtract({
            ...target,
            archive: dep,
            file: member,
            dest,
          });
          if (extracted.errors.length === 0) {
            found = true;
            break;
          }
        }
        if (!found) {
          missing.push(missingName(bitmap));
          continue;
        }
      }
      const png = await legoBitmapPng({ path: dest });
      entries.push({
        slot: slotOf(bitmap.key),
        dataUrl: png.dataUrl,
        width: png.width,
        height: png.height,
      });
    } catch {
      unread.push(missingName(bitmap));
    }
  }

  const rectCount = BITMAP_SMOKE + smokeCount;
  const rects: (readonly [number, number, number, number] | null)[] = new Array(
    rectCount,
  ).fill(null);

  if (entries.length === 0) {
    return { atlas: null, note: missingNote(missing, unread) };
  }

  const { texture, packed, failed } = await atlasBuilder.build(entries);
  for (const slot of failed) {
    const bitmap = bitmaps.find((entry) => slotOf(entry.key) === slot);
    if (bitmap) unread.push(missingName(bitmap));
  }

  if (packed.rects.length === 0) {
    texture.dispose();
    return { atlas: null, note: missingNote(missing, unread) };
  }

  for (const rect of packed.rects) {
    rects[rect.slot] = [
      rect.x / packed.width,
      rect.y / packed.height,
      (rect.x + rect.width) / packed.width,
      (rect.y + rect.height) / packed.height,
    ];
  }

  return {
    atlas: { texture, rects, smokeCount },
    note: missingNote(missing, unread),
  };
}
