import { describe, expect, it } from "vitest";
import { featureName, INDOOR_PIECES } from "@/lego/indoorPieces";
import {
  featureLabel,
  moveOf,
  placeOf,
  splitPieces,
  withBlocks,
  withoutBlocks,
} from "./indoorFeatures";
import type { MapFeature } from "./mapDoc";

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
      name: "cbi_door_96_open",
      x: 800,
      z: 400,
      rot: 0,
    };
    const at = (rot: number) =>
      withBlocks([{ ...door, rot }]).map(({ name, x, z }) => [name, x, z]);
    expect(at(0)).toEqual([
      ["cbi_door_96_open", 800, 400],
      ["cbi_block_1x3", 744, 400],
      ["cbi_block_1x3", 856, 400],
    ]);
    expect(at(90).slice(1)).toEqual([
      ["cbi_block_1x3", 800, 456],
      ["cbi_block_1x3", 800, 344],
    ]);
  });

  it("goes by the piece and not by its feature, which stands in front of it", () => {
    const shut = placeOf("cbi_door_96_shut", { x: 801, z: 399 }, 90);
    expect(shut.x).toBeCloseTo(832);
    expect(shut.z).toBeCloseTo(400);
    const [, ...posts] = withBlocks([
      { name: "cbi_door_96_shut", ...shut, rot: 90 },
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
