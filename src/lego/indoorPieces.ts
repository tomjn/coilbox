/**
 * The pieces that indoor maps are built from, such as a wall bay or a door (issue #7495).
 *
 * `indoorPieces.json` describes each one once, in parts of the indoor library. A script makes the
 * models and definitions of the map features from it (`bun run indoor:pieces`), and
 * `indoorModules.ts` the built in compound parts.
 *
 * A piece of a wall, a deck edge or a hull runs along x from its origin, and its inner side is +z.
 * The other pieces have their origin in the middle, on the floor.
 */

import described from "./indoorPieces.json";
import { portableCos, portableSin } from "./portableAngles";

type Vec3 = [number, number, number];

/** A side of a part, in its own space before it is turned. */
export type PartSide = "-x" | "+x" | "-y" | "+y" | "-z" | "+z";

export interface IndoorPart {
  /** An id of the indoor library. */
  part: string;
  /** Where the middle of the part is. */
  at: Vec3;
  /** Degrees, XYZ order. */
  turn?: Vec3;
  /** Mirrored along its own x, before the turn. */
  mirror?: true;
  /** Nobody sees these sides in a map, so the model of the feature has no faces there. */
  hide?: PartSide[];
}

/** A rectangle that units cannot enter. */
export interface IndoorBlock {
  /** The middle, x and z. */
  at: [number, number];
  /** Across and deep, in squares of 16 elmos. */
  size: [number, number];
}

/** Something that moves or glows and is not part of the model. `coilbox_room_effects.lua` in
 *  `lua/room-effects` draws it in a game, and has a copy of these boxes. */
export interface IndoorEffect {
  name: "barrier" | "beam" | "plume" | "hologram" | "steam";
  /** The middle and the size of the box it fills. */
  at: Vec3;
  size: Vec3;
}

/** How the mirror image of a piece is made, because a feature on a map can be turned and not
 *  mirrored. */
export interface IndoorImage {
  /** The piece that is its image. Itself if left out. */
  piece?: string;
  /** Degrees more than a piece is turned whose left half is like its right half. */
  turn?: number;
}

export interface IndoorPiece {
  /** Maps hold it, so it never changes after a release. */
  name: string;
  label: string;
  category: string;
  tags: string[];
  /** How far along x from the piece's origin that of the feature is, in elmos: about the middle
   *  of the model. The engine has the box that shots hit on the wrong side of the origin
   *  otherwise, and Metal Factions has it round the origin. A corner keeps it at x = 0 or before,
   *  because there may be no floor past it. */
  along?: number;
  /** How far in front of the piece's origin that of the feature is, in elmos. The engine puts a
   *  feature as high as the ground at its origin, and inside a wall that is not the floor. */
  forward?: number;
  /** Units walk over it. */
  walk?: true;
  /** There is room to stand in the box round it, so that box may not stop shots. */
  open?: true;
  /** A geothermal building can stand on it. */
  vent?: true;
  /** Its mirror image, left to right about its own origin. Left out where it is the piece itself,
   *  or where no piece is much like it. `scripts/indoor-library/images.test.ts` compares this with
   *  the models. */
  image?: IndoorImage;
  blocks?: IndoorBlock[];
  /** How much of the floor it covers, across and deep in elmos, where `blocks` do not say. */
  covers?: [number, number];
  /** What it covers is a circle. */
  round?: true;
  /** What blocks in place of `blocks` once the piece is turned by 45 degrees: the middles of
   *  squares of 16, along the axes of the map. The engine cannot turn a rectangle by 45.
   *
   *  The engine does not turn the footprint of a unit either, so at 45 degrees a unit takes up the
   *  diagonal of it. The posts of a door are that much further apart there. */
  blocksSlanted?: [number, number][];
  effects?: IndoorEffect[];
  parts: IndoorPart[];
}

export const INDOOR_PIECES = described.pieces as unknown as IndoorPiece[];

const BY_NAME = new Map(INDOOR_PIECES.map((piece) => [piece.name, piece]));

export function indoorPiece(name: string): IndoorPiece {
  const piece = BY_NAME.get(name);
  if (!piece) throw new Error(`there is no indoor piece "${name}"`);
  return piece;
}

/** What the names of all these features start with. */
export const INDOOR_PREFIX = "cbi_";

/** The name of the piece's feature in a game. */
export const featureName = (piece: string) =>
  `${INDOOR_PREFIX}${piece.replaceAll("-", "_")}`;

/** The feature that a piece has at 45 degrees where {@link hasSlanted} says so. It does not block. */
export const slantedName = (piece: string) => `${featureName(piece)}_slanted`;

/** A feature without a model that only blocks. */
export const blockName = ([across, deep]: readonly [number, number]) =>
  `${INDOOR_PREFIX}block_${across}x${deep}`;

const BY_FEATURE = new Map(
  INDOOR_PIECES.flatMap((piece) =>
    [featureName(piece.name), slantedName(piece.name)].map(
      (name) => [name, piece] as const,
    ),
  ),
);

/** The piece whose feature is called `name`, in any case. None for one that only blocks. */
export const pieceOfFeature = (name: string) =>
  BY_FEATURE.get(name.toLowerCase());

/** The rectangle that the feature of a piece blocks itself, in squares of 16. The engine allows
 *  one, in the middle of the feature. */
export function ownFootprint({
  blocks,
  along = 0,
  forward = 0,
}: IndoorPiece): [number, number] | null {
  if (blocks?.length !== 1) return null;
  const [{ at, size }] = blocks;
  return at[0] === along && at[1] === forward ? size : null;
}

/** Whether the feature of a piece blocks itself, and needs another at 45 degrees that does not. */
export const hasSlanted = (piece: IndoorPiece) =>
  !!piece.blocksSlanted && ownFootprint(piece) !== null;

/** The sizes of all features that only block. */
export function blockSizes(): [number, number][] {
  const sizes = new Map<string, [number, number]>();
  for (const piece of INDOOR_PIECES) {
    if (piece.blocks && !ownFootprint(piece))
      for (const { size } of piece.blocks) sizes.set(blockName(size), size);
    if (piece.blocksSlanted) sizes.set(blockName([1, 1]), [1, 1]);
  }
  return [...sizes.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

/** How wide the ways through the doors are, in elmos. */
export const DOOR_WIDTHS = [96, 192, 320];

/** What each state of a door has beside its frame. An energy barrier has the lamps of a door that
 *  is shut: nobody gets through. */
const DOOR_PARTS = {
  open: ["lamp-open"],
  shut: ["leaf", "lamp-shut"],
  barrier: ["bar", "lamp-shut"],
  broken: ["broken", "lamp-broken"],
} as const;
export type DoorState = keyof typeof DOOR_PARTS;
export const DOOR_STATE_NAMES = Object.keys(DOOR_PARTS) as DoorState[];

/** The pieces that a door in a state is made of. All of them have the same origin, so that a
 *  mission can sink one and raise another while the frame stays (issue #7510). */
export const doorPieces = (width: number, state: DoorState): string[] =>
  ["frame", ...DOOR_PARTS[state]].map((part) => `door-${width}-${part}`);

/** A feature on a map. */
export interface PlacedFeature {
  name: string;
  x: number;
  z: number;
  /** Degrees. */
  rot: number;
}

/** To the two decimals that a map keeps. It also makes 96 of 95.999999, which the engine would
 *  put on 88. */
const tidy = (v: number) => Math.round(v * 100) / 100 + 0;
/** The engine cuts the place of what blocks down to a multiple of 8. */
const onGrid = (v: number) => Math.round(v / 8) * 8 + 0;

/** Where a place of a piece, `along` and in `front` of its origin, is on a map from that origin
 *  when the piece is turned by `rot` degrees. */
function turned(along: number, front: number, rot: number) {
  const angle = (rot * Math.PI) / 180;
  const [cos, sin] = [portableCos(angle), portableSin(angle)];
  return { x: along * cos + front * sin, z: front * cos - along * sin };
}

/** Where the feature of a piece is from the piece's own origin: `beside` in the direction of
 *  the piece's x, and `ahead` in front of it. */
export const featureOffset = (
  { along = 0, forward = 0 }: IndoorPiece,
  rot: number,
) => ({ beside: turned(along, 0, rot), ahead: turned(0, forward, rot) });

/**
 * The features for a piece whose origin is at `x` and `z`, turned by `rot` degrees: the piece
 * itself, and then those that only block. A piece that blocks has to be at multiples of 8.
 */
export function placedPiece(
  name: string,
  { x, z }: { x: number; z: number },
  rot: number,
): PlacedFeature[] {
  const piece = indoorPiece(name);
  const turn = ((rot % 360) + 360) % 360;
  const moved = (along: number, front: number) => {
    const by = turned(along, front, turn);
    return { x: x + by.x, z: z + by.z };
  };
  const stands = moved(piece.along ?? 0, piece.forward ?? 0);
  const itself = {
    x: tidy(stands.x),
    z: tidy(stands.z),
    rot: tidy(turn) % 360,
  };

  // In eighths of a turn. An odd one is a slant.
  const eighths = Math.round(turn / 45) % 8;
  if (piece.blocksSlanted && eighths % 2 === 1) {
    const squares = piece.blocksSlanted.map(([across, deep]) => {
      let [dx, dz] = [across, deep];
      for (let k = 1; k < eighths; k += 2) [dx, dz] = [dz, -dx];
      return {
        name: blockName([1, 1]),
        x: onGrid(x + dx),
        z: onGrid(z + dz),
        rot: 0,
      };
    });
    const own = hasSlanted(piece) ? slantedName(name) : featureName(name);
    return [{ name: own, ...itself }, ...squares];
  }

  const apart = ownFootprint(piece) ? [] : (piece.blocks ?? []);
  return [
    { name: featureName(name), ...itself },
    ...apart.map(({ at, size }) => {
      const middle = moved(...at);
      return {
        name: blockName(size),
        x: onGrid(middle.x),
        z: onGrid(middle.z),
        rot: (Math.round(turn / 90) % 4) * 90,
      };
    }),
  ];
}
