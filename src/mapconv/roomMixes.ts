/**
 * Which bays coilbox puts on walls, deck edges and hulls by itself (issue #7504), by the style of
 * the map and the use of a room. A bay comes more often if its name is there more often.
 */

import { INDOOR_PIECES } from "@/lego/indoorPieces";

/** A rampart is the outside of solid that faces land. */
export type PieceKind = "wall" | "deck" | "hull" | "rampart";

/** What the names of the pieces of each kind of edge start with. */
export const FAMILY = {
  ...{ wall: "wall", deck: "edge", hull: "hull", rampart: "rampart" },
} as const;

type Mix = Record<PieceKind, readonly string[]> & {
  /** On slanted edges, which have fewer bays. */
  slantedDeck: readonly string[];
};

// From the mockups of #7487.
const MIXES = {
  military: {
    wall: [
      ...["plain-b", "locker", "vent", "light", "conduit"],
      ...["plain-a", "screen", "vent", "light"],
    ],
    deck: [
      ...["machine", "window", "pipes", "machine", "rail", "crates"],
      ...["mast", "console", "machine", "window", "rail"],
    ],
    slantedDeck: ["machine", "rail", "window", "machine", "low"],
    hull: ["rib", "plain", "plain", "light"],
    rampart: ["buttress", "plate", "vent", "buttress", "plain", "light"],
  },
  flagship: {
    wall: [
      ...["plain-a", "light", "conduit", "plain-b"],
      ...["light", "vent", "screen", "light"],
    ],
    deck: ["rail", "barrier", "rail", "low"],
    slantedDeck: ["rail", "low"],
    hull: ["rib", "plain", "rib", "light"],
    rampart: ["buttress", "light", "plain", "buttress", "plate", "light"],
  },
  research: {
    wall: ["plain-a", "light", "screen", "light", "vent", "plain-b", "conduit"],
    deck: [
      ...["window", "machine", "tanks", "window", "rail"],
      ...["console", "window", "machine", "window", "tanks"],
    ],
    slantedDeck: ["window", "machine", "window", "rail"],
    hull: ["rib", "plain", "light", "plain"],
    rampart: ["buttress", "vent", "light", "plain", "buttress", "vent"],
  },
} satisfies Record<string, Mix>;

/** What a room is for. It changes the bays on its walls and deck edges. */
export const ROOM_USES = [
  ...(["command", "hangar", "lab", "storage", "hall"] as const),
];
export type RoomUse = (typeof ROOM_USES)[number];

const USES: Record<RoomUse, Pick<Mix, "wall" | "deck">> = {
  command: {
    wall: ["screen", "light", "plain-a", "screen", "conduit", "light"],
    deck: ["console", "window", "rail", "window"],
  },
  hangar: {
    wall: ["plain-b", "locker", "conduit", "light", "plain-a", "vent", "light"],
    deck: ["machine", "crates", "rail", "mast", "pipes", "rail"],
  },
  lab: {
    wall: ["screen", "light", "plain-a", "vent", "light", "plain-b"],
    deck: ["tanks", "window", "machine", "window", "console", "window"],
  },
  storage: {
    wall: ["locker", "plain-b", "locker", "vent", "plain-a", "conduit"],
    deck: ["crates", "rail", "tanks", "crates", "low"],
  },
  hall: {
    wall: ["plain-a", "light", "plain-b", "conduit", "light"],
    deck: ["rail", "low", "rail", "barrier"],
  },
};

const NAMES = new Set(INDOOR_PIECES.map(({ name }) => name));

/** The piece of a bay such as `vent`. A slanted edge without that one gets its plain bay. */
export function bayPiece(
  kind: PieceKind,
  slanted: boolean,
  bay: string,
): string {
  const family = FAMILY[kind];
  const plain = {
    ...{ wall: "plain-a", deck: "rail", hull: "plain", rampart: "plain" },
  }[kind];
  const wanted = slanted
    ? [bay, bay.replace(/-[ab]$/, ""), plain.replace(/-a$/, "")]
    : [bay, plain];
  const names = wanted.map((one) => `${family}-${slanted ? "d-" : ""}${one}`);
  return names.find((name) => NAMES.has(name)) ?? names[names.length - 1];
}

/** The bays that an author can choose on an edge, by their short names. A half bay has only one. */
export const baysOf = (kind: PieceKind, slanted: boolean): string[] => {
  const start = `${FAMILY[kind]}-${slanted ? "d-" : ""}`;
  return INDOOR_PIECES.flatMap(({ name }) => {
    const bay = name.slice(start.length);
    const isBay =
      name.startsWith(start) &&
      !/^(d-|corner-|plate-|start-|end-|half$|post$|tower$)/.test(bay);
    return isBay ? [bay] : [];
  });
};

/** The bays for an edge, in the order they take turns in. */
export function mixFor(
  kind: PieceKind,
  slanted: boolean,
  style: string | undefined,
  use: string | undefined,
): readonly string[] {
  const own: Mix = MIXES[style as keyof typeof MIXES] ?? MIXES.military;
  const ofUse =
    kind === "hull" || kind === "rampart"
      ? undefined
      : USES[use as RoomUse]?.[kind];
  if (!slanted) return ofUse ?? own[kind];
  if (kind === "wall") return ["plain", "light"];
  if (kind === "hull") return ["plain"];
  if (kind === "rampart") return ["buttress", "plain", "vent"];
  return ofUse?.filter((bay) => NAMES.has(`edge-d-${bay}`)) ?? own.slantedDeck;
}
