/**
 * The pieces of indoor maps among the features of a map (issue #7495).
 *
 * A project holds each piece as one feature. What blocks beside it, such as the posts of a
 * door, is worked out from its place when the map is written. So it goes along when the author
 * moves or turns the piece, and no feature list or 3D view shows it.
 */

import type { UnitModelResult } from "@/content/bindings";
import {
  DOOR_STATE_NAMES,
  DOOR_WIDTHS,
  type DoorState,
  doorPieces,
  featureName,
  featureOffset,
  INDOOR_PREFIX,
  type IndoorPiece,
  pieceOfFeature,
  placedPiece,
} from "@/lego/indoorPieces";
import type { PickerFeature } from "@/scenario/pages/components/featureChoices";
import { indoorName } from "./indoorNames";
import type { MapFeature, MapPoint } from "./mapDoc";
import type { RoomPiece, RoomPieces } from "./roomPieces";

/** The squares that a piece stands on. The engine moves what blocks to them. */
const GRID = 8;
const onGrid = (v: number) => Math.round(v / GRID) * GRID + 0;

const STATE_LABELS: Record<DoorState, string> = {
  ...{ open: "open", shut: "shut", barrier: "energy barrier" },
  broken: "broken",
};

/** The doors as an author picks them: all parts of one in a state. Their names are in no file,
 *  because each part goes down as a feature of its own. */
const WHOLE_DOORS = new Map(
  DOOR_WIDTHS.flatMap((width) =>
    DOOR_STATE_NAMES.map((state) => [
      `${featureName(`door-${width}-${state}`)}_whole`,
      {
        label: `Door ${width}, ${STATE_LABELS[state]}`,
        parts: doorPieces(width, state).map(featureName),
      },
    ]),
  ),
);

const isDoorPart = (piece: IndoorPiece) => /^door-\d/.test(piece.name);

/** `features` with the parts of each whole door in its place. The same list if it has none. */
export const withDoorParts = (features: MapFeature[]): MapFeature[] =>
  features.some(({ name }) => WHOLE_DOORS.has(name))
    ? features.flatMap(
        (feature) =>
          WHOLE_DOORS.get(feature.name)?.parts.map((name) => ({
            ...feature,
            name,
          })) ?? feature,
      )
    : features;

/** `indices` with the other parts of each door among them, which stand in the same place. */
export function withWholeDoors(
  features: readonly MapFeature[],
  indices: readonly number[],
): number[] {
  const doorAt = ({ name, x, z, rot }: MapFeature) => {
    const piece = pieceOfFeature(name);
    return piece && isDoorPart(piece)
      ? [piece.name.split("-")[1], x, z, rot].join()
      : null;
  };
  const doors = new Set(indices.map((i) => features[i] && doorAt(features[i])));
  const others = features.flatMap((feature, i) => {
    const own = doorAt(feature);
    return own && doors.has(own) && !indices.includes(i) ? i : [];
  });
  return [...indices, ...others];
}

const indoorLabel = (label: string | undefined) => label && indoorName(label);

/** What the name of a feature says on screen. */
export const featureLabel = (name: string) =>
  indoorLabel(WHOLE_DOORS.get(name)?.label ?? pieceOfFeature(name)?.label) ??
  name;

/** Where the origin of a piece is whose feature stands somewhere. */
export const originOf = ({ x, z, rot }: MapFeature, piece: IndoorPiece) => {
  const { beside, ahead } = featureOffset(piece, rot);
  return { x: x - beside.x - ahead.x, z: z - beside.z - ahead.z };
};

/** Where a feature goes that the author puts at `at`. A wall bay has the middle of its line there,
 *  and its own origin is on the grid, or else it would not meet the next. */
export function placeOf(name: string, at: MapPoint, rot: number): MapPoint {
  // All parts of a door have the place of its frame.
  const piece = pieceOfFeature(WHOLE_DOORS.get(name)?.parts[0] ?? name);
  if (!piece) return at;
  const { beside, ahead } = featureOffset(piece, rot);
  return {
    x: onGrid(at.x - beside.x) + beside.x + ahead.x,
    z: onGrid(at.z - beside.z) + beside.z + ahead.z,
  };
}

/** How far `features` go when they are dragged by `by`. One piece among them keeps all on the
 *  grid. */
export function moveOf(
  features: readonly MapFeature[],
  by: MapPoint,
): MapPoint {
  if (!features.some(({ name }) => pieceOfFeature(name))) return by;
  return { x: onGrid(by.x), z: onGrid(by.z) };
}

/** `features` as they go into a map: each piece with what blocks beside it. */
export function withBlocks(features: readonly MapFeature[]): MapFeature[] {
  return features.flatMap((feature) => {
    const piece = pieceOfFeature(feature.name);
    if (!piece) return feature;
    const [itself, ...blocks] = placedPiece(
      piece.name,
      originOf(feature, piece),
      feature.rot,
    );
    return [{ ...feature, name: itself.name }, ...blocks];
  });
}

/** The pieces that rooms come to as they go into a map, with what blocks beside them. */
export const featuresOfPieces = (
  pieces: readonly Pick<RoomPiece, "piece" | "x" | "z" | "rot">[],
): MapFeature[] =>
  pieces.flatMap((one) => placedPiece(one.piece, one, one.rot));

/** All that rooms bring to a map. A door has the parts of every state there, because the gadget
 *  that moves it can make no new ones. It hides those that do not show. */
export function featuresOfRooms({
  pieces,
  doors,
}: Pick<RoomPieces, "doors"> & {
  pieces: Parameters<typeof featuresOfPieces>[0];
}): MapFeature[] {
  const shown = featuresOfPieces(pieces);
  const keyOf = ({ name, x, z }: MapFeature) => [name, x, z].join();
  const there = new Set(shown.map(keyOf));
  const hidden = doors
    .flatMap(({ parts: { lamps, ...others } }) => [
      ...Object.values(others),
      ...Object.values(lamps),
    ])
    .filter((part) => !there.has(keyOf(part)));
  return [...shown, ...hidden];
}

/** What a map's own files place, without what {@link withBlocks} would add again. */
export function withoutBlocks<T extends { type: string }>(
  spots: readonly T[],
): T[] {
  return spots.flatMap((spot) => {
    if (!spot.type.startsWith(INDOOR_PREFIX)) return spot;
    const piece = pieceOfFeature(spot.type);
    // An author can have a feature of their own with such a name.
    if (!piece) return /^cbi_block_\d+x\d+$/.test(spot.type) ? [] : spot;
    return { ...spot, type: featureName(piece.name) };
  });
}

/** The models of the parts of a door as one, for a picture of it. */
function joinedModel(
  parts: readonly PickerFeature[],
): UnitModelResult | undefined {
  const [first, ...others] = parts.map(({ thisMap }) => thisMap?.model);
  if (!first?.root) return first;
  const more = others.flatMap((model) => model?.root ?? []);
  const children = [...first.root.children, ...more];
  return { ...first, root: { ...first.root, children } };
}

/** The whole doors whose parts are all among `types`. */
function wholeDoors(types: readonly PickerFeature[]): PickerFeature[] {
  const byName = new Map(types.map((type) => [type.name, type]));
  return [...WHOLE_DOORS].flatMap(([name, { label, parts }]) => {
    const own = parts.flatMap((part) => byName.get(part) ?? []);
    if (own.length < parts.length) return [];
    const thisMap = { ...own[0].thisMap, model: joinedModel(own) };
    return [{ ...own[0], name, piece: indoorName(label), thisMap }];
  });
}

/** The kinds of pieces that the Rooms tool lays. */
const BY_ITSELF = new Set(["Wall", "Deck edge", "Hull", "Roof"]);

/** Splits the map's own types into the pieces, as the picker lists them, and the rest. A door is
 *  there as a whole, once for each of its states. */
export function splitPieces(types: readonly PickerFeature[]) {
  const pieces: PickerFeature[] = [];
  const rest: PickerFeature[] = [];
  for (const type of types) {
    const piece = pieceOfFeature(type.name);
    if (!piece) {
      if (!type.name.startsWith(`${INDOOR_PREFIX}block_`)) rest.push(type);
    } else if (type.name === featureName(piece.name) && !isDoorPart(piece))
      pieces.push({ ...type, piece: indoorName(piece.label) });
  }
  // The Rooms tool puts walls and edges on the map by itself, so they come last.
  const placeOfType = ({ name }: PickerFeature) =>
    BY_ITSELF.has(pieceOfFeature(name)?.category ?? "") ? 1 : 0;
  const [own, laid] = [0, 1].map((n) =>
    pieces.filter((type) => placeOfType(type) === n),
  );
  return { pieces: [...own, ...wholeDoors(types), ...laid], rest };
}
