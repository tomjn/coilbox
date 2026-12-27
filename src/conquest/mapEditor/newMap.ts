import { t } from "@lingui/core/macro";
import { hslToHex } from "@/lib/teamColor";
import type { MapKind, ResolvedManifest } from "../handmade/manifest";
import { slugifyName } from "../handmade/manifest";
import { FACTION_COLORS } from "../names";
import { TERRAIN_MAP_UNITS } from "../terrainGen";

/**
 * The rules for a new map, kept apart from the drawer that runs them so they
 * can be tested without the app.
 */

/** The id a map called `name` gets: its slug, with `-2`, `-3` and so on added
 * while another map or galaxy has it. A galaxy with the same id hides a map. */
export function newMapId(name: string, taken: Iterable<string>): string {
  const base = slugifyName(name) || "map";
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const id = `${base}-${n}`;
    if (!used.has(id)) return id;
  }
}

/** Map units are arbitrary, so three decimals is finer than any picture. The
 * reader rounds positions the same way. */
export const round = (v: number) => Math.round(v * 1000) / 1000;

/**
 * The size of a map in map units. A starmap is square. A land map's longer
 * side is {@link TERRAIN_MAP_UNITS} and its shorter side keeps the picture's
 * shape. Without a picture yet, a land map is square too.
 */
export function mapSize(
  kind: MapKind,
  pixels?: { width: number; height: number },
): { width: number; height: number } {
  if (kind === "space" || !pixels || !(pixels.width > 0 && pixels.height > 0)) {
    return { width: TERRAIN_MAP_UNITS, height: TERRAIN_MAP_UNITS };
  }
  const { width, height } = pixels;
  return width >= height
    ? {
        width: TERRAIN_MAP_UNITS,
        height: round((TERRAIN_MAP_UNITS * height) / width),
      }
    : {
        width: round((TERRAIN_MAP_UNITS * width) / height),
        height: TERRAIN_MAP_UNITS,
      };
}

/** The faction every new map starts with. */
const PLAYER_FACTION = "player";

/** The name a new location gets, in the app's language when it is made. The map
 * keeps it from then on, and its author can change it. */
export function newLocationName(n: number): string {
  return t`Location ${n}`;
}

/**
 * The colour of province number `n` in its regions image: hue `n` times 137.5
 * degrees, at 70% saturation and 50% lightness. Nobody sees these colours.
 * They only tell regions apart.
 */
function provinceColor(n: number): string {
  return hslToHex((n * 137.5) % 360, 0.7, 0.5);
}

/** The first province colour no province uses and that is not the map's
 * `background`. */
export function nextProvinceColor(manifest: ResolvedManifest): string {
  const used = new Set(manifest.provinces.map((p) => p.color.toLowerCase()));
  if (manifest.background) used.add(manifest.background.toLowerCase());
  for (let n = 0; ; n++) {
    const color = provinceColor(n);
    if (!used.has(color)) return color;
  }
}

export interface StartingMap {
  id: string;
  name: string;
  /** The game's modinfo shortname. */
  game: string;
  kind: MapKind;
  /** The picture's stored name. A land map needs one before it is saved. */
  picture?: string;
  heightmap?: string;
  size: { width: number; height: number };
}

/**
 * The manifest a new map starts as: one playable faction, and one location in
 * the middle that is its capital. A land map's location is a province whose
 * region coilbox paints, and a starmap's is a star.
 */
export function startingManifest(map: StartingMap): ResolvedManifest {
  const { size } = map;
  const middle: [number, number] = [
    round(size.width / 2),
    round(size.height / 2),
  ];
  const base: ResolvedManifest = {
    formatVersion: 1,
    id: map.id,
    kind: map.kind,
    title: map.name,
    game: { shortname: map.game },
    size: { ...size },
    files: {},
    projection: "flat",
    factions: [
      {
        id: PLAYER_FACTION,
        name: t`Player`,
        color: FACTION_COLORS[0],
        playable: true,
      },
    ],
    provinces: [],
    locations: [],
    lanes: [],
    crossings: [],
    blockedBorders: [],
    roads: [],
    models: [],
  };
  const first = {
    id: "loc-1",
    name: newLocationName(1),
    owner: PLAYER_FACTION,
    capital: true,
  };
  if (map.kind === "space") {
    return { ...base, locations: [{ ...first, pos: middle }] };
  }
  const land: ResolvedManifest = {
    ...base,
    files: {
      picture: map.picture ?? "",
      ...(map.heightmap === undefined ? {} : { heightmap: map.heightmap }),
    },
    regions: { mode: "auto" },
  };
  return {
    ...land,
    provinces: [{ ...first, anchor: middle, color: nextProvinceColor(land) }],
  };
}
