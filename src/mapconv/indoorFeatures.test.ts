import { describe, expect, it } from "vitest";
import {
  DOOR_STATE_NAMES,
  type DoorState,
  doorPieces,
  featureName,
  INDOOR_PIECES,
  placedPiece,
} from "@/lego/indoorPieces";
import {
  featureLabel,
  featuresOfPieces,
  featuresOfRooms,
  moveOf,
  placeOf,
  splitPieces,
  withBlocks,
  withDoorParts,
  withoutBlocks,
  withWholeDoors,
} from "./indoorFeatures";
import type { MapFeature } from "./mapDoc";
import type { Corners } from "./roomPieces";

const type = (name: string) => ({
  name,
  footprintX: 1,
  footprintZ: 1,
  metal: 0,
  energy: 0,
  reclaimable: false,
  blocking: false,
});

describe("what goes into the map", () => {
  it("adds the posts of a door beside it, and they turn with it", () => {
    const door: MapFeature = {
      name: "cbi_door_96_frame",
      x: 800,
      z: 432,
      rot: 0,
    };
    const at = (rot: number) =>
      withBlocks([{ ...door, rot }]).map(({ name, x, z }) => [name, x, z]);
    expect(at(0)).toEqual([
      ["cbi_door_96_frame", 800, 432],
      ["cbi_block_1x3", 744, 400],
      ["cbi_block_1x3", 856, 400],
    ]);
    expect(at(90).slice(1)).toEqual([
      ["cbi_block_1x3", 768, 488],
      ["cbi_block_1x3", 768, 376],
    ]);
  });

  it("goes by the piece and not by its feature, which stands in front of it", () => {
    const shut = placeOf("cbi_door_96_frame", { x: 801, z: 399 }, 90);
    expect(shut.x).toBeCloseTo(832);
    expect(shut.z).toBeCloseTo(400);
    const [, ...posts] = withBlocks([
      { name: "cbi_door_96_frame", ...shut, rot: 90 },
    ]);
    expect(posts.map(({ x, z }) => [x, z])).toEqual([
      [800, 456],
      [800, 344],
    ]);
  });

  it("takes the console that does not block itself at 45 degrees", () => {
    const [console45, ...squares] = withBlocks([
      { name: "cbi_console", x: 80, z: 80, rot: 45 },
    ]);
    expect(console45.name).toBe("cbi_console_slanted");
    expect(squares.length).toBeGreaterThan(0);
  });

  it("leaves other features as they are", () => {
    const rock = { name: "rock", x: 1.5, z: 2, rot: 3 };
    expect(withBlocks([rock])).toEqual([rock]);
  });

  it("gives every piece back from what it wrote", () => {
    for (const piece of INDOOR_PIECES)
      for (const rot of [0, 45, 90]) {
        const name = featureName(piece.name);
        const written = withBlocks([{ name, x: 800, z: 800, rot }]);
        const spots = written.map((f) => ({ ...f, type: f.name }));
        expect(withoutBlocks(spots).map((spot) => spot.type)).toEqual([name]);
      }
  });
});

describe("placing a piece", () => {
  it("puts wall bays on the grid, so that two meet", () => {
    expect(placeOf("cbi_wall_plain_a", { x: 101, z: 203 }, 0)).toEqual({
      x: 104,
      z: 208,
    });
    expect(placeOf("rock", { x: 101, z: 203 }, 0)).toEqual({ x: 101, z: 203 });
  });

  it("keeps them there when they are dragged", () => {
    const wall = { name: "cbi_wall_plain_a", x: 64, z: 72, rot: 0 };
    const rock = { ...wall, name: "rock" };
    expect(moveOf([rock, wall], { x: 13, z: -3 })).toEqual({ x: 16, z: 0 });
    expect(moveOf([rock], { x: 13, z: -3 })).toEqual({ x: 13, z: -3 });
  });
});

describe("a whole door", () => {
  const parts = ["frame", "leaf", "lamp-open", "lamp-shut"].map((part) =>
    type(featureName(`door-96-${part}`)),
  );

  it("is in the list once for each state that all of its parts are there for", () => {
    const { pieces } = splitPieces(parts);
    expect(pieces.map(({ piece }) => piece)).toEqual([
      ...["Door 96, open", "Door 96, shut"],
    ]);
    const all = splitPieces(
      INDOOR_PIECES.map((p) => type(featureName(p.name))),
    );
    const doors = all.pieces.filter(({ piece }) =>
      /^Door \d/.test(piece ?? ""),
    );
    expect(doors).toHaveLength(12);
    expect(new Set(doors.map(({ name }) => name)).size).toBe(12);
  });

  it("goes down as its parts, all in the place of its frame", () => {
    const [, shut] = splitPieces(parts).pieces;
    expect(featureLabel(shut.name)).toBe("Door 96, shut");
    const at = placeOf(shut.name, { x: 801, z: 399 }, 90);
    expect(at).toEqual(placeOf("cbi_door_96_frame", { x: 801, z: 399 }, 90));
    const rock = { name: "rock", x: 1, z: 2, rot: 0 };
    const placed = withDoorParts([rock, { name: shut.name, ...at, rot: 90 }]);
    expect(placed).toEqual([
      rock,
      ...["frame", "leaf", "lamp_shut"].map((part) => ({
        ...{ name: `cbi_door_96_${part}`, ...at, rot: 90 },
      })),
    ]);
    expect(withDoorParts(placed)).toBe(placed);
  });

  it("is selected with all of its parts, and with none of another door", () => {
    const part = (name: string, x: number): MapFeature => ({
      ...{ name: `cbi_door_${name}`, x, z: 64, rot: 0 },
    });
    const features = [
      ...[part("96_frame", 64), part("96_frame", 640), part("96_leaf", 64)],
      ...[part("192_leaf", 64), { ...part("96_leaf", 64), name: "rock" }],
    ];
    expect(withWholeDoors(features, [2])).toEqual([2, 0]);
    expect(withWholeDoors(features, [4])).toEqual([4]);
    expect(withWholeDoors(features, [])).toEqual([]);
  });
});

it("lists the pieces apart, without what only blocks", () => {
  const { pieces, rest } = splitPieces(
    [
      "rock",
      "cbi_console",
      "cbi_console_slanted",
      "cbi_block_1x1",
      "cbi_mine",
    ].map(type),
  );
  expect(pieces.map((one) => [one.name, one.piece])).toEqual([
    ["cbi_console", "Console"],
  ]);
  expect(rest.map((one) => one.name)).toEqual(["rock", "cbi_mine"]);
  expect(featureLabel("cbi_console")).toBe("Console");
  expect(featureLabel("rock")).toBe("rock");
});

describe("what rooms bring to a map", () => {
  const AT = { x: 512, z: 256 };
  const part = (kind: string) => placedPiece(`door-96-${kind}`, AT, 90)[0];
  const doorIn = (state: DoorState) => ({
    pieces: doorPieces(96, state).map((piece) => ({ piece, ...AT, rot: 90 })),
    doors: [
      {
        ...{ id: "d", state, clear: 96, top: 57, from: AT, to: AT },
        leaf: [AT, AT, AT, AT] as Corners,
        parts: {
          ...{ leaf: part("leaf"), bar: part("bar") },
          lamps: {
            open: part("lamp-open"),
            shut: part("lamp-shut"),
            broken: part("lamp-broken"),
          },
        },
      },
    ],
  });

  it("has the parts of every state of a door, each once", () => {
    for (const state of DOOR_STATE_NAMES) {
      const { pieces, doors } = doorIn(state);
      const all = featuresOfRooms({ pieces, doors });
      // What shows comes first, with the posts that block.
      const shown = featuresOfPieces(pieces);
      expect(all.slice(0, shown.length)).toEqual(shown);
      const names = all
        .map(({ name }) => name)
        .filter((name) => !name.startsWith("cbi_block_"));
      const parts = ["bar", "frame", "lamp_broken", "lamp_open", "lamp_shut"];
      const wanted = [...parts, "leaf", ...(state === "broken" ? [state] : [])];
      expect(names.sort()).toEqual(
        wanted.map((kind) => `cbi_door_96_${kind}`).sort(),
      );
    }
  });
});
