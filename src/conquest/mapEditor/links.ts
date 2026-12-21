import type { ResolvedManifest } from "../handmade/manifest";

/**
 * The rules for the links between locations, as pure functions from one
 * manifest to the next. The page passes each result to its change function,
 * which checks it with `parseManifest`.
 *
 * A land map does not list its links. The reader links every two provinces
 * that touch on the regions image (a border), takes away the pairs in
 * `blockedBorders`, then adds the pairs in `crossings` and `roads`, a road
 * winning over a crossing. The editor keeps a pair in at most one of those
 * three lists, because `parseManifest` refuses a blocked pair that is also a
 * crossing or a road. A starmap's links are its `lanes`.
 *
 * `borders` in every function is the pairs of provinces that touch, from
 * `readHandmadeMapParts`. The manifest cannot say, because a road along a
 * border has replaced the border.
 */

export type Pair = [string, string];

/** What an author can make a link on a land map. */
export type LinkChoice = "border" | "crossing" | "road" | "blocked";

/** How a link is drawn: a land map's choice, or a starmap's lane. */
export type DrawnKind = LinkChoice | "lane";

/** One key for a pair, whichever way round it is written. */
export const pairKey = (a: string, b: string) =>
  a < b ? `${a}\0${b}` : `${b}\0${a}`;

const isPair = (pair: Pair, a: string, b: string) =>
  pairKey(pair[0], pair[1]) === pairKey(a, b);

const hasPair = (pairs: readonly Pair[], a: string, b: string) =>
  pairs.some((pair) => isPair(pair, a, b));

const withoutPair = (pairs: Pair[], a: string, b: string): Pair[] =>
  pairs.filter((pair) => !isPair(pair, a, b));

/** Whether two provinces touch on the regions image. */
export function touches(
  borders: readonly Pair[],
  a: string,
  b: string,
): boolean {
  return hasPair(borders, a, b);
}

/**
 * What a pair of locations is on a land map: a road, a crossing, a blocked
 * border or an open border, in that order of precedence, or undefined when
 * nothing joins them.
 */
export function linkChoice(
  manifest: ResolvedManifest,
  borders: readonly Pair[],
  a: string,
  b: string,
): LinkChoice | undefined {
  if (hasPair(manifest.roads, a, b)) return "road";
  if (hasPair(manifest.crossings, a, b)) return "crossing";
  if (hasPair(manifest.blockedBorders, a, b)) return "blocked";
  return touches(borders, a, b) ? "border" : undefined;
}

/** Whether a move can go from one location to the other along this link. A
 * blocked border is a link the author can see and select, but it joins
 * nothing. */
export function hasLink(
  manifest: ResolvedManifest,
  borders: readonly Pair[],
  a: string,
  b: string,
): boolean {
  if (manifest.kind === "space") return hasPair(manifest.lanes, a, b);
  const choice = linkChoice(manifest, borders, a, b);
  return choice !== undefined && choice !== "blocked";
}

/** Whether a link, or a blocked border, can be drawn and selected. */
export function linkExists(
  manifest: ResolvedManifest,
  borders: readonly Pair[],
  a: string,
  b: string,
): boolean {
  if (manifest.kind === "space") return hasPair(manifest.lanes, a, b);
  return linkChoice(manifest, borders, a, b) !== undefined;
}

/** Every link to draw, including blocked borders, one for each pair. */
export function drawnLinks(
  manifest: ResolvedManifest,
  borders: readonly Pair[],
): { a: string; b: string; kind: DrawnKind }[] {
  if (manifest.kind === "space") {
    return manifest.lanes.map(([a, b]) => ({ a, b, kind: "lane" }));
  }
  const links = new Map<string, { a: string; b: string; kind: DrawnKind }>();
  const add = (pairs: readonly Pair[], kind: DrawnKind) => {
    for (const [a, b] of pairs) links.set(pairKey(a, b), { a, b, kind });
  };
  add(borders, "border");
  add(manifest.blockedBorders, "blocked");
  add(manifest.crossings, "crossing");
  add(manifest.roads, "road");
  return [...links.values()];
}

/**
 * The kinds the Kind field offers for a land map's pair. A pair that touches
 * has all four. One that does not touch can only be a crossing or a road,
 * because a border or a block means something only where regions meet.
 */
export function linkChoices(
  borders: readonly Pair[],
  a: string,
  b: string,
): LinkChoice[] {
  return touches(borders, a, b)
    ? ["border", "crossing", "road", "blocked"]
    : ["crossing", "road"];
}

/** The manifest with the pair taken out of all three land lists. */
function cleared(
  manifest: ResolvedManifest,
  a: string,
  b: string,
): ResolvedManifest {
  return {
    ...manifest,
    crossings: withoutPair(manifest.crossings, a, b),
    roads: withoutPair(manifest.roads, a, b),
    blockedBorders: withoutPair(manifest.blockedBorders, a, b),
  };
}

/**
 * Set a land map's pair to one of the choices it is offered. A border takes
 * the pair out of all three lists, and each other choice leaves it in its own
 * list only. A choice the pair is not offered leaves the manifest as it is.
 */
export function setLinkChoice(
  manifest: ResolvedManifest,
  borders: readonly Pair[],
  a: string,
  b: string,
  choice: LinkChoice,
): ResolvedManifest {
  if (manifest.kind === "space") return manifest;
  if (!linkChoices(borders, a, b).includes(choice)) return manifest;
  const next = cleared(manifest, a, b);
  switch (choice) {
    case "crossing":
      return { ...next, crossings: [...next.crossings, [a, b]] };
    case "road":
      return { ...next, roads: [...next.roads, [a, b]] };
    case "blocked":
      return { ...next, blockedBorders: [...next.blockedBorders, [a, b]] };
    case "border":
      return next;
  }
}

/**
 * Remove a link: a starmap's lane, or a land map's pair from all three lists.
 * A pair that touches then falls back to an open border, so Delete uses
 * {@link deleteLink} instead.
 */
export function removeLink(
  manifest: ResolvedManifest,
  a: string,
  b: string,
): ResolvedManifest {
  if (manifest.kind === "space") {
    return { ...manifest, lanes: withoutPair(manifest.lanes, a, b) };
  }
  return cleared(manifest, a, b);
}

/**
 * What the Delete key does to a selected link. A lane is removed. A pair that
 * does not touch is taken out of all three lists. A pair that touches is set
 * to Blocked, which is how a link between two regions that touch is removed.
 * Returns the same manifest when there is nothing to do.
 */
export function deleteLink(
  manifest: ResolvedManifest,
  borders: readonly Pair[],
  a: string,
  b: string,
): ResolvedManifest {
  if (manifest.kind === "space" || !touches(borders, a, b)) {
    return removeLink(manifest, a, b);
  }
  if (linkChoice(manifest, borders, a, b) === "blocked") return manifest;
  return setLinkChoice(manifest, borders, a, b, "blocked");
}

/**
 * What the Link tool does once two locations are chosen. The result has the
 * manifest to save, which is the same manifest when the pair already has a
 * link, and the pair to select.
 *
 * - A starmap adds a lane, unless the pair has one.
 * - A land map selects the pair's link if it has one, unblocks a pair that
 *   touches and is blocked, which leaves a border, and adds a crossing for
 *   a pair that does not touch and has no link.
 *
 * Undefined when the two are the same location or one does not exist.
 */
export function joinLocations(
  manifest: ResolvedManifest,
  borders: readonly Pair[],
  a: string,
  b: string,
): { manifest: ResolvedManifest; link: Pair } | undefined {
  const known = new Set([
    ...manifest.provinces.map((p) => p.id),
    ...manifest.locations.map((l) => l.id),
  ]);
  if (a === b || !known.has(a) || !known.has(b)) return undefined;
  const link: Pair = [a, b];
  if (manifest.kind === "space") {
    return hasPair(manifest.lanes, a, b)
      ? { manifest, link }
      : { manifest: { ...manifest, lanes: [...manifest.lanes, link] }, link };
  }
  if (hasLink(manifest, borders, a, b)) return { manifest, link };
  const next = touches(borders, a, b)
    ? setLinkChoice(manifest, borders, a, b, "border")
    : setLinkChoice(manifest, borders, a, b, "crossing");
  return { manifest: next, link };
}
