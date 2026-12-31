/**
 * The metal spots and vents that are in a room (issue #7518): a socket in the floor with a clamp at
 * each corner, and lumps of raw metal, or the stacks of a vent, along up to three of its sides.
 *
 * None of it is saved, as with the walls. It is worked out from the spots, so it goes along when
 * the author moves one, and neither the metal nor its map changes. `IndoorLook` has what an author
 * can choose.
 *
 * The largest building on a spot has 9 by 9 squares of 16 elmos, and stands up to 8 off the
 * middle. So nothing that blocks is within 80 elmos of the middle, or a game would refuse to build
 * there.
 */

import { hashString } from "@/conquest/rng";
import { indoorPiece } from "@/lego/indoorPieces";
import { isVent } from "./featureEdits";
import type {
  IndoorLook,
  MapDoc,
  MapFeature,
  MapPoint,
  MetalSpot,
  SpotLook,
} from "./mapDoc";
import { medianMetal } from "./metalEdits";
import { gridOf } from "./roomDraw";
import { FLOOR, quarterAt, type RoomGrid, stateAt } from "./roomGrid";
import { hasLaidRooms, type PlacedSpot } from "./roomGround";
import type { RoomPiece } from "./roomPieces";

/** Where a lump stands from the middle of a spot whose open side is south, and its turn. */
type Head = readonly [
  size: "small" | "medium" | "large",
  x: number,
  z: number,
  turn: number,
];

/** `scripts/indoor-kit/resource-pieces.js` has the same numbers. */
export const HEADS: Record<SpotLook, readonly Head[]> = {
  poor: [
    ["small", -32, -96, 0],
    ["small", -96, -32, 70],
  ],
  normal: [
    ["medium", -32, -96, 0],
    ["small", 32, -96, 40],
    ["medium", -96, -32, 110],
    ["medium", 96, -32, 200],
  ],
  rich: [
    ["large", -32, -104, 0],
    ["medium", 32, -96, 60],
    ["large", -104, -32, 100],
    ["medium", -96, 32, 160],
    ["large", 104, -32, 230],
    ["small", 96, 32, 300],
  ],
};
export const STACKS: readonly (readonly [x: number, z: number])[] = [
  [-32, -96],
  [32, -96],
];
export const CLAMP_AT = 96;
const CORNERS = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
] as const;
const CLAMPS = { poor: "1", normal: "2", rich: "3", vent: "vent" } as const;

/** How far a spot reaches from its middle to each side, with all that stands round it. */
export const AROUND_SPOT = 128;

/** Up to this much of the middle amount of the map a spot is poor, and from that much on it is
 *  rich. Chosen and not measured. */
const POOR = 2 / 3;
const RICH = 3 / 2;

/** From the middle to just past the edge of the socket. */
const TO_SOCKET = 78;
/** From a wall to the middle of the end of a trunk: the foot of the wall, and half of that end. */
const TO_END = 21;
/** From the middle of that end to where the trunk starts, which is under it. */
const UNDER_END = 6;
const TRUNK = 64;
/** How wide the strip is that a trunk goes over. */
const TRUNK_WAY = 20;

/** What blocks stands on multiples of this, or the engine moves it to one. */
const GRID = 8;
const onGrid = (v: number) => Math.round(v / GRID) * GRID + 0;

export type Side = NonNullable<IndoorLook["open"]>;
const SIDES: readonly Side[] = [0, 1, 2, 3];
export const nextSide = (side: Side): Side => SIDES[(side + 1) % 4];
const behind = (side: Side): Side => SIDES[(side + 2) % 4];

/** Where something is from the middle of a spot with `open` as its open side. `x` and `z` are for
 *  one that has it in the south. */
export function turnedTo(open: Side, { x, z }: MapPoint): MapPoint {
  let at = { x, z };
  for (let n = 0; n < open; n++) at = { x: 0 - at.z, z: at.x };
  return at;
}

/** A metal spot or a vent in a room, with what the author did not choose filled in. */
export interface IndoorSpot extends PlacedSpot {
  /** What it is for, in the document. */
  of: MetalSpot | MapFeature;
  /** Its number among the metal spots or among the vents, from 1. */
  number: number;
  open: Side;
  /** How many pieces long the trunk is that fits behind it, whether it has one or not. */
  trunkFits: number;
  trunk: boolean;
}

export type SpotPiece = Pick<RoomPiece, "piece" | "x" | "z" | "rot" | "shape">;

export interface MapSize {
  width: number;
  height: number;
}

const isFloor = (grid: RoomGrid, at: MapPoint) => stateAt(grid, at) === FLOOR;

/** How far the floor goes from a spot to one side, over a strip that is `wide`. */
function floorTo(grid: RoomGrid, from: MapPoint, side: Side, wide: number) {
  // For a spot on a multiple of 16 none of these is on a line between two quarters.
  const across = [-wide / 2 + 1, -9, 9, wide / 2 - 1];
  const most = 64 * Math.max(grid.across, grid.down);
  let far = 8;
  for (; far < most; far += 16) {
    const isWhole = across.every((x) => {
      const by = turnedTo(side, { x, z: far });
      return isFloor(grid, { x: from.x + by.x, z: from.z + by.z });
    });
    if (!isWhole) break;
  }
  return far - 8;
}

/** How much floor an open side has at least, where any side has that much. */
const FRONT = 256;

/** The side away from the nearest wall, so the lumps stand towards it. Of two alike the south comes
 *  first, where they are behind the building as a player sees it. */
function openSide(grid: RoomGrid, at: MapPoint): Side {
  const far = SIDES.map((side) => floorTo(grid, at, side, 64));
  const [first, ...others] = SIDES.filter((side) => far[side] >= FRONT);
  if (first === undefined)
    return SIDES.reduce((best, side) => (far[side] > far[best] ? side : best));
  return others.reduce(
    (best, side) => (far[behind(side)] < far[behind(best)] ? side : best),
    first,
  );
}

/** Whether the trunk of a spot would run through another one. */
function crosses(spot: IndoorSpot, others: readonly IndoorSpot[]): boolean {
  const back = SIDES[(4 - spot.open) % 4];
  return others.some((other) => {
    if (other === spot) return false;
    const { x, z } = turnedTo(back, {
      ...{ x: other.x - spot.x, z: other.z - spot.z },
    });
    const long = TO_SOCKET + spot.trunkFits * TRUNK + AROUND_SPOT;
    return Math.abs(x) < AROUND_SPOT && z < 0 && z > -long;
  });
}

/** Poor, normal or rich, by the middle amount of all spots of the map. */
export function lookFor(metal: number, middle: number): SpotLook {
  if (middle <= 0) return "normal";
  const part = metal / middle;
  // The rest is for amounts that a computer cannot hold exactly.
  if (part <= POOR + 1e-9) return "poor";
  return part >= RICH - 1e-9 ? "rich" : "normal";
}

/** The metal spots and the vents of a map that are on the floor of a room. */
export function indoorSpots(
  doc: Pick<MapDoc, "rooms" | "metalSpots" | "features">,
  size: MapSize | null,
): IndoorSpot[] {
  const { rooms, metalSpots, features } = doc;
  if (!rooms || !size || !hasLaidRooms(rooms)) return [];
  const grid = gridOf(rooms, size);
  const middle = medianMetal(metalSpots);
  const inside = (
    of: MetalSpot | MapFeature,
    kind: PlacedSpot["kind"],
    number: number,
  ): IndoorSpot[] => {
    if (!isFloor(grid, of)) return [];
    // A few elmos aside at most, so that a piece blocks where it stands.
    const at = { x: onGrid(of.x), z: onGrid(of.z) };
    const { open = openSide(grid, at), trunk = false } = of.indoor ?? {};
    const long =
      floorTo(grid, at, behind(open), TRUNK_WAY) -
      (TO_END + UNDER_END + TO_SOCKET);
    const trunkFits = Math.max(0, Math.floor(long / TRUNK));
    return [{ of, kind, number, ...at, open, trunkFits, trunk }];
  };
  const spots = [
    ...metalSpots.flatMap((spot, n) =>
      inside(spot, spot.indoor?.look ?? lookFor(spot.metal, middle), n + 1),
    ),
    ...features
      .filter(({ name }) => isVent(name))
      .flatMap((vent, n) => inside(vent, "vent", n + 1)),
  ];
  return spots.map((spot) =>
    crosses(spot, spots) ? { ...spot, trunkFits: 0 } : spot,
  );
}

/** What the ground has round the spots, for Compile. */
export const groundSpots = (spots: readonly IndoorSpot[]): PlacedSpot[] =>
  spots.map(({ x, z, kind }) => ({ x, z, kind }));

/** How far a piece blocks to each side of its middle. All of those round a spot block a square, so
 *  no turn of one changes that. */
export const reachOf = (piece: string): number =>
  (indoorPiece(piece).blocks?.[0].size[0] ?? 0) * 8;

/** The pieces of the spots. None of them stands in a wall or over a drop. A spot without room for
 *  all of its clamps is a socket in the floor alone, so it does not close a narrow hall. */
export function spotPieces(
  spots: readonly IndoorSpot[],
  { rooms }: Pick<MapDoc, "rooms">,
  size: MapSize | null,
): SpotPiece[] {
  if (!rooms || !size || spots.length === 0) return [];
  const grid = gridOf(rooms, size);
  return spots.flatMap((spot) => {
    const { kind, open } = spot;
    const shape = rooms.shapes[grid.shape[quarterAt(grid, spot)]]?.id;
    const out: SpotPiece[] = [];
    const placeAt = (x: number, z: number): MapPoint => {
      const by = turnedTo(open, { x, z });
      return { x: spot.x + by.x, z: spot.z + by.z };
    };
    const fits = (piece: string, x: number, z: number) => {
      const at = placeAt(x, z);
      const reach = reachOf(piece) - 1;
      return [-1, 0, 1].every((a) =>
        [-1, 0, 1].every((b) =>
          isFloor(grid, { x: at.x + a * reach, z: at.z + b * reach }),
        ),
      );
    };
    const put = (piece: string, x: number, z: number, rot = 0) => {
      const at = placeAt(x, z);
      const turn = (((rot - open * 90) % 360) + 360) % 360;
      out.push({ piece, ...at, rot: turn, ...(shape && { shape }) });
    };

    put(`metal-socket-${kind}`, 0, 0);
    const clamp = `metal-clamp-${CLAMPS[kind]}`;
    if (!CORNERS.every(([x, z]) => fits(clamp, x * CLAMP_AT, z * CLAMP_AT)))
      return out;
    for (const [x, z] of CORNERS)
      put(
        clamp,
        ...([x * CLAMP_AT, z * CLAMP_AT] as const),
        // The front of a clamp is its north side, and it looks to the middle.
        (Math.atan2(x, z) * 180) / Math.PI,
      );
    if (kind === "vent")
      for (const [x, z] of STACKS) put("metal-vent-stack", x, z);
    else
      for (const [n, [size, x, z, turn]] of HEADS[kind].entries()) {
        // By the place, or all spots of a map would have the same lumps.
        const own = hashString(`${spot.x} ${spot.z} ${n}`) % 360;
        const lump = `metal-lump-${size}`;
        if (fits(lump, x, z)) put(lump, x, z, turn + own);
      }
    if (spot.trunk && spot.trunkFits > 0) {
      const end = floorTo(grid, spot, behind(open), TRUNK_WAY) - TO_END;
      put("metal-trunk-end", 0, -end);
      for (let n = 0; n < spot.trunkFits; n++)
        put("metal-trunk", 0, -(end - UNDER_END - TRUNK * (n + 0.5)), 90);
    }
    return out;
  });
}

/** A map without its metal spots and vents in rooms, for the marks on the ground, as those have a
 *  socket in place of a mark. The same document where it has none. */
export function outdoorDoc(doc: MapDoc, size: MapSize | null): MapDoc {
  const inside = new Set(indoorSpots(doc, size).map(({ of }) => of));
  if (inside.size === 0) return doc;
  return {
    ...doc,
    metalSpots: doc.metalSpots.filter((spot) => !inside.has(spot)),
    features: doc.features.filter((feature) => !inside.has(feature)),
  };
}
