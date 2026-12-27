import { t } from "@lingui/core/macro";
import { starTypeForSpectral } from "../galaxy3d/GalaxyView";
import type {
  ManifestLocation,
  ManifestPointLocation,
  ManifestProvince,
  ResolvedManifest,
} from "../handmade/manifest";
import { newLocationName, nextProvinceColor, round } from "./newMap";

/**
 * The rules for placing, moving, naming and deleting locations, as pure
 * functions from one manifest to the next. The page passes each result to its
 * change function, which checks it with `parseManifest`.
 *
 * A location is one of three things. A province on a land map with automatic
 * regions has an `anchor`. A province on a land map with painted regions is
 * fixed by the paint. Anything else is a point location with a `pos`: a star
 * on a starmap, or a point beside painted provinces.
 */

export type Point = [number, number];

/** How far Add location steps right from a point that is taken. */
const FREE_POINT_STEP = 10;

/** A location the editor knows how to edit. */
export type LocationEntry =
  | { kind: "province"; item: ManifestProvince & { id: string } }
  | { kind: "point"; item: ManifestPointLocation & { id: string } };

export function findLocation(
  manifest: ResolvedManifest,
  id: string,
): LocationEntry | undefined {
  const province = manifest.provinces.find((p) => p.id === id);
  if (province) return { kind: "province", item: province };
  const point = manifest.locations.find((l) => l.id === id);
  return point ? { kind: "point", item: point } : undefined;
}

/** Whether the regions come from points the author placed. */
const automatic = (manifest: ResolvedManifest) =>
  manifest.kind === "land" && manifest.regions?.mode === "auto";

/** A province whose area is fixed by the paint, so it has no point to move. */
export function isPaintedProvince(
  manifest: ResolvedManifest,
  id: string,
): boolean {
  return (
    !automatic(manifest) &&
    manifest.provinces.some((province) => province.id === id)
  );
}

/** Where the author put a location, or undefined for a painted province. */
export function locationPoint(
  manifest: ResolvedManifest,
  id: string,
): Point | undefined {
  const found = findLocation(manifest, id);
  if (!found) return undefined;
  if (found.kind === "point") return found.item.pos;
  return automatic(manifest) ? found.item.anchor : undefined;
}

/** A point held inside the map and rounded as the reader rounds it. */
export function clampPoint(manifest: ResolvedManifest, [x, y]: Point): Point {
  const { width, height } = manifest.size;
  return [
    round(Math.min(Math.max(x, 0), width)),
    round(Math.min(Math.max(y, 0), height)),
  ];
}

/** Every point an author has placed, painted provinces having none. */
function takenPoints(manifest: ResolvedManifest): Point[] {
  const points: Point[] = [];
  for (const province of manifest.provinces) {
    if (automatic(manifest) && province.anchor) points.push(province.anchor);
  }
  for (const location of manifest.locations) points.push(location.pos);
  return points;
}

/**
 * The point Add location uses: `at`, or the first point 10 map units further
 * right that no location holds. Two automatic regions with one anchor would
 * leave one with no pixels. Past the right edge the search starts again at the
 * left, 10 units lower, so it always ends.
 */
export function freePoint(manifest: ResolvedManifest, at: Point): Point {
  const taken = takenPoints(manifest);
  const same = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1];
  let [x, y] = clampPoint(manifest, at);
  const { width, height } = manifest.size;
  // Among taken.length + 1 different points at least one is free.
  for (let tries = 0; tries <= taken.length; tries++) {
    const point = clampPoint(manifest, [x, y]);
    if (!taken.some((other) => same(other, point))) return point;
    x += FREE_POINT_STEP;
    if (x > width) {
      x %= FREE_POINT_STEP;
      y += FREE_POINT_STEP;
      if (y > height) y %= FREE_POINT_STEP;
    }
  }
  return clampPoint(manifest, [x, y]);
}

/** The number in the new location's id: the lowest `loc-N` no location has. */
export function nextLocationNumber(manifest: ResolvedManifest): number {
  const used = new Set([
    ...manifest.provinces.map((p) => p.id),
    ...manifest.locations.map((l) => l.id),
  ]);
  for (let n = 1; ; n++) {
    if (!used.has(`loc-${n}`)) return n;
  }
}

/**
 * Add a location at `at`. A land map with automatic regions gets a province
 * with the next unused colour. Any other map gets a point location.
 */
export function addLocation(
  manifest: ResolvedManifest,
  at: Point,
): { manifest: ResolvedManifest; id: string } {
  const n = nextLocationNumber(manifest);
  const id = `loc-${n}`;
  const name = newLocationName(n);
  const point = clampPoint(manifest, at);
  if (automatic(manifest)) {
    const color = nextProvinceColor(manifest);
    return {
      id,
      manifest: {
        ...manifest,
        provinces: [...manifest.provinces, { id, name, anchor: point, color }],
      },
    };
  }
  return {
    id,
    manifest: {
      ...manifest,
      locations: [...manifest.locations, { id, name, pos: point }],
    },
  };
}

/** Change one location, wherever the manifest keeps it. */
export function update(
  manifest: ResolvedManifest,
  id: string,
  change: <L extends ManifestLocation>(location: L) => L,
): ResolvedManifest {
  return {
    ...manifest,
    provinces: manifest.provinces.map((p) => (p.id === id ? change(p) : p)),
    locations: manifest.locations.map((l) => (l.id === id ? change(l) : l)),
  };
}

/** Move a location. A painted province cannot move, so it stays. */
export function moveLocation(
  manifest: ResolvedManifest,
  id: string,
  at: Point,
): ResolvedManifest {
  const point = clampPoint(manifest, at);
  return {
    ...manifest,
    provinces: automatic(manifest)
      ? manifest.provinces.map((p) =>
          p.id === id ? { ...p, anchor: point } : p,
        )
      : manifest.provinces,
    locations: manifest.locations.map((l) =>
      l.id === id ? { ...l, pos: point } : l,
    ),
  };
}

/** Rename a location. Its id stays, because saved games refer to the id. */
export function renameLocation(
  manifest: ResolvedManifest,
  id: string,
  name: string,
): ResolvedManifest {
  return update(manifest, id, (l) => ({ ...l, name }));
}

/** Set a location's blurb. An empty blurb is left out. */
export function setBlurb(
  manifest: ResolvedManifest,
  id: string,
  blurb: string,
): ResolvedManifest {
  return update(manifest, id, (l) => {
    const { blurb: _old, ...rest } = l;
    return (blurb === "" ? rest : { ...rest, blurb }) as typeof l;
  });
}

/**
 * The classes the star select offers. Each writes one `spectral` entry, and
 * `name` is the look `starTypeForSpectral` gives it.
 */
export const STAR_CLASSES = [
  { spectral: "M", name: "red dwarf" },
  { spectral: "K", name: "orange dwarf" },
  { spectral: "G", name: "yellow star" },
  { spectral: "A", name: "white star" },
  { spectral: "D", name: "white dwarf" },
  { spectral: "O", name: "blue giant" },
  { spectral: "M III", name: "red giant" },
  { spectral: "L", name: "brown dwarf" },
] as const;

/**
 * The class a star shows as: the choice whose look matches its first
 * `spectral` entry. An imported map may hold a full class such as `A1.0 V`.
 * Undefined when the star has none, so the renderer picks from its id.
 */
export function starClassOf(
  star: { spectral: string[] } | undefined,
): string | undefined {
  const first = star?.spectral[0];
  if (first === undefined) return undefined;
  const { name } = starTypeForSpectral(first);
  return STAR_CLASSES.find((c) => c.name === name)?.spectral;
}

/** Set a star's class to one entry, or remove `star` when `spectral` is
 * undefined. */
export function setStarClass(
  manifest: ResolvedManifest,
  id: string,
  spectral: string | undefined,
): ResolvedManifest {
  return {
    ...manifest,
    locations: manifest.locations.map((l) => {
      if (l.id !== id) return l;
      const { star: _old, ...rest } = l;
      return spectral === undefined
        ? rest
        : { ...rest, star: { spectral: [spectral] } };
    }),
  };
}

const withoutId = (pairs: [string, string][], id: string) =>
  pairs.filter(([a, b]) => a !== id && b !== id);

/**
 * Delete a location, with every pair that names it and the `warpath` it
 * starts or ends. Refuses a painted province, a capital and the last location,
 * and answers why.
 */
export function deleteLocation(
  manifest: ResolvedManifest,
  id: string,
): { manifest: ResolvedManifest } | { refused: string } {
  const found = findLocation(manifest, id);
  if (!found) return { manifest };
  const { name } = found.item;
  if (isPaintedProvince(manifest, id)) {
    return {
      refused: t`${name} is painted into the regions image, so it cannot be deleted here.`,
    };
  }
  const { owner, capital } = found.item;
  if (capital) {
    const faction =
      manifest.factions.find((f) => f.id === owner)?.name ?? owner ?? "";
    return {
      refused: t`${name} is the capital of ${faction}. Move the capital to another location first.`,
    };
  }
  if (manifest.provinces.length + manifest.locations.length <= 1) {
    return {
      refused: t`${name} is the last location on the map, and a map needs at least one.`,
    };
  }
  const { warpath, ...rest } = manifest;
  const ends = warpath && (warpath.start === id || warpath.goal === id);
  return {
    manifest: {
      ...rest,
      ...(warpath && !ends ? { warpath } : {}),
      provinces: manifest.provinces.filter((p) => p.id !== id),
      locations: manifest.locations.filter((l) => l.id !== id),
      lanes: withoutId(manifest.lanes, id),
      crossings: withoutId(manifest.crossings, id),
      roads: withoutId(manifest.roads, id),
      blockedBorders: withoutId(manifest.blockedBorders, id),
    },
  };
}
