import { describe, expect, it } from "vitest";
import type { ResolvedManifest } from "../handmade/manifest";
import type { PlacedModel } from "../placedModels";
import {
  deleteModel,
  modelLabel,
  modelList,
  moveModel,
  placeModel,
  setModelField,
  tickAngle,
} from "./models";
import { mapSize, startingManifest } from "./newMap";

const base = startingManifest({
  id: "deep",
  name: "Deep",
  game: "TG",
  kind: "space",
  size: mapSize("space"),
});
const withModels = (...models: PlacedModel[]): ResolvedManifest => ({
  ...base,
  models,
});

const CAIRN = { file: "cairn.gltf" };
const BOX = { game: "ammobox" };
const { width, height } = base.size;

describe("placeModel", () => {
  it("places a file model", () => {
    const placed = placeModel(base, CAIRN, [100, 200]);
    expect(placed?.index).toBe(0);
    expect(placed?.manifest.models).toEqual([
      { model: CAIRN, pos: [100, 200] },
    ]);
  });

  it("places a game model after the ones already there", () => {
    const placed = placeModel(
      withModels({ model: CAIRN, pos: [1, 2] }),
      BOX,
      [100, 200],
    );
    expect(placed?.index).toBe(1);
    expect(placed?.manifest.models[1]).toEqual({ model: BOX, pos: [100, 200] });
  });

  it("holds a position inside the map at each edge", () => {
    const at = (x: number, y: number) =>
      placeModel(base, CAIRN, [x, y])?.manifest.models[0].pos;
    expect(at(-5, 10)).toEqual([0, 10]);
    expect(at(width + 5, 10)).toEqual([width, 10]);
    expect(at(10, -5)).toEqual([10, 0]);
    expect(at(10, height + 5)).toEqual([10, height]);
  });

  it("rounds a position to 3 decimals", () => {
    expect(
      placeModel(base, CAIRN, [1.23456, 7.0004])?.manifest.models[0].pos,
    ).toEqual([1.235, 7]);
  });

  it("writes no entry the map could not read back", () => {
    expect(placeModel(base, { file: "../cairn.gltf" }, [1, 1])).toBeUndefined();
    expect(placeModel(base, { file: "cairn.png" }, [1, 1])).toBeUndefined();
    expect(placeModel(base, { game: "  " }, [1, 1])).toBeUndefined();
  });
});

describe("moveModel", () => {
  it("moves one entry and clamps it", () => {
    const m = withModels(
      { model: CAIRN, pos: [1, 2] },
      { model: CAIRN, pos: [3, 4] },
    );
    expect(
      moveModel(m, 1, [-10, height + 10]).models.map((p) => p.pos),
    ).toEqual([
      [1, 2],
      [0, height],
    ]);
  });
});

describe("setModelField", () => {
  const start = withModels({ model: CAIRN, pos: [1, 2] });
  const first = (m: ResolvedManifest) => m.models[0];

  it("writes and then clears the height", () => {
    const set = setModelField(start, 0, "height", 12.5);
    expect(first(set).height).toBe(12.5);
    const cleared = setModelField(set, 0, "height", undefined);
    expect("height" in first(cleared)).toBe(false);
  });

  it("keeps a height of 0, which is above zero by none", () => {
    expect(first(setModelField(start, 0, "height", 0)).height).toBe(0);
  });

  it("writes and then clears the rotation, which 0 also clears", () => {
    const set = setModelField(start, 0, "rotation", 90);
    expect(first(set).rotation).toBe(90);
    expect("rotation" in first(setModelField(set, 0, "rotation", 0))).toBe(
      false,
    );
    expect(
      "rotation" in first(setModelField(set, 0, "rotation", undefined)),
    ).toBe(false);
  });

  it("writes and then clears the scale, which 1 also clears", () => {
    const set = setModelField(start, 0, "scale", 2);
    expect(first(set).scale).toBe(2);
    expect("scale" in first(setModelField(set, 0, "scale", 1))).toBe(false);
    expect("scale" in first(setModelField(set, 0, "scale", undefined))).toBe(
      false,
    );
  });

  it("refuses a scale of 0 or less, leaving the manifest as it was", () => {
    const scaled = setModelField(start, 0, "scale", 2);
    expect(setModelField(scaled, 0, "scale", 0)).toBe(scaled);
    expect(setModelField(scaled, 0, "scale", -1)).toBe(scaled);
  });

  it("refuses a value that is not a number", () => {
    expect(setModelField(start, 0, "rotation", Number.NaN)).toBe(start);
  });
});

describe("deleteModel", () => {
  it("removes the entry at the index when two share a model", () => {
    const m = withModels(
      { model: CAIRN, pos: [1, 1] },
      { model: CAIRN, pos: [2, 2] },
      { model: BOX, pos: [3, 3] },
    );
    expect(deleteModel(m, 0).models.map((p) => p.pos)).toEqual([
      [2, 2],
      [3, 3],
    ]);
    expect(deleteModel(m, 1).models.map((p) => p.pos)).toEqual([
      [1, 1],
      [3, 3],
    ]);
  });

  it("leaves the manifest alone for an index it has no entry at", () => {
    expect(deleteModel(base, 3)).toBe(base);
  });
});

describe("modelList", () => {
  it("lists each different model once, in the order the map first uses it", () => {
    const m = withModels(
      { model: BOX, pos: [1, 1] },
      { model: CAIRN, pos: [2, 2] },
      { model: BOX, pos: [3, 3] },
    );
    expect(modelList(m, [])).toEqual([BOX, CAIRN]);
  });

  it("adds a model from this visit that is not placed, after the placed ones", () => {
    const m = withModels({ model: CAIRN, pos: [1, 1] });
    expect(modelList(m, [{ game: "armcom" }, { file: "cairn.gltf" }])).toEqual([
      CAIRN,
      { game: "armcom" },
    ]);
  });

  it("tells a file from a game model that shares its name", () => {
    expect(
      modelList(base, [{ file: "a.glb" }, { game: "a.glb" }]),
    ).toHaveLength(2);
  });
});

describe("modelLabel", () => {
  it("shows a file by its file name and a game model by its name", () => {
    expect(modelLabel({ file: "models/cairn.gltf" })).toBe("cairn.gltf");
    expect(modelLabel({ game: "ammobox" })).toBe("ammobox");
  });
});

describe("tickAngle", () => {
  // A downward tick turned clockwise on the screen by this many degrees. At 0
  // the model faces the bottom of the map, and 90 turns it to face the right.
  it("points down at 0, right at 90 and up at 180", () => {
    expect(tickAngle(0)).toBe(0);
    expect(tickAngle(undefined)).toBe(0);
    expect(tickAngle(90)).toBe(-90);
    expect(tickAngle(180)).toBe(-180);
  });

  it("agrees with the direction the rotation turns the model", () => {
    // The screen has x right and y down, so a tick that points down is (0, 1).
    const direction = (rotation: number): [number, number] => {
      const turn = (tickAngle(rotation) * Math.PI) / 180;
      // Turning (0, 1) clockwise on this screen by `turn`.
      return [-Math.sin(turn), Math.cos(turn)];
    };
    const [rx, ry] = direction(90);
    expect(rx).toBeCloseTo(1);
    expect(ry).toBeCloseTo(0);
    const [ux, uy] = direction(180);
    expect(ux).toBeCloseTo(0);
    expect(uy).toBeCloseTo(-1);
  });
});
