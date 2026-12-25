import { describe, expect, it } from "vitest";
import { emptyMapDoc, type MapPatch } from "./mapDoc";
import {
  addPatch,
  changedPatch,
  changePatch,
  deletePatch,
  flattenPatch,
  hasPatchHeights,
  patchAt,
  patchCorners,
  raisePatches,
  reorderPatch,
} from "./patchEdits";

const MAP = { width: 2048, height: 1024 };
const patch = (id: string, over: Partial<MapPatch> = {}): MapPatch => ({
  id,
  name: id,
  picture: `.patches/${id}.png`,
  x: 500,
  z: 300,
  sizeX: 200,
  sizeZ: 100,
  angle: 0,
  blend: 32,
  ...over,
});
const ids = (doc: { patches?: MapPatch[] }) => doc.patches?.map(({ id }) => id);

describe("addPatch", () => {
  const photo = { name: "Road", picture: ".patches/a.png" };

  it("puts a picture on top at its own size, on whole elmos", () => {
    const doc = { ...emptyMapDoc(), patches: [patch("under")] };
    const picture = { ...photo, width: 301, height: 200 };
    const { doc: next, id } = addPatch(doc, picture, { x: 700.3, z: 90 }, MAP);
    expect(ids(next)).toEqual(["under", id]);
    // The corner is at 550, so the middle of an odd side is half an elmo on.
    expect(next.patches?.[1]).toEqual({
      ...photo,
      id,
      x: 700.5,
      z: 90,
      sizeX: 301,
      sizeZ: 200,
      angle: 0,
      blend: 32,
    });
  });

  it("makes a picture that is wider than the map fit it, in its own shape", () => {
    const picture = { ...photo, width: 4096, height: 512 };
    const { doc } = addPatch(emptyMapDoc(), picture, { x: 1024, z: 512 }, MAP);
    expect(doc.patches?.[0]).toMatchObject({ sizeX: 2048, sizeZ: 256 });
  });
});

describe("changedPatch", () => {
  it("snaps the corner while the patch lies along the map", () => {
    const odd = patch("a", { sizeX: 201, sizeZ: 100 });
    expect(changedPatch(odd, { x: 40.2, z: 40.2 }, MAP)).toMatchObject({
      x: 40.5,
      z: 40,
    });
    // The odd side runs from north to south now.
    const turned = { x: 40.2, z: 40.2, angle: 90 };
    expect(changedPatch(odd, turned, MAP)).toMatchObject({ x: 40, z: 40.5 });
  });

  it("snaps the middle at any other angle", () => {
    const odd = patch("a", { sizeX: 201, angle: 30 });
    expect(changedPatch(odd, { x: 40.2, z: 40.7 }, MAP)).toMatchObject({
      x: 40,
      z: 41,
    });
  });

  it.each([
    [200, 150],
    [200, 200],
    [256, 256],
    [301, 301],
    [64, 73],
  ])("ends where it began after a whole turn at %i by %i", (sizeX, sizeZ) => {
    const start = changedPatch(
      patch("a", { sizeX, sizeZ }),
      { x: 700.3, z: 410.8 },
      MAP,
    );
    for (const by of [15, 90]) {
      let turned = start;
      for (let angle = by; angle <= 360; angle += by)
        turned = changedPatch(turned, { angle }, MAP);
      expect(turned).toEqual(start);
    }
  });

  it("keeps the middle on the map, the angle in a turn and the size above 0", () => {
    const change = { x: -900, z: 5000, angle: -90, sizeX: 0.2, blend: -4 };
    expect(changedPatch(patch("a"), change, MAP)).toMatchObject({
      x: 0,
      // The corner is on a whole elmo, which can take the middle half of one over.
      z: 1024.5,
      angle: 270,
      sizeX: 1,
      sizeZ: 100,
      blend: 0,
    });
  });

  it("leaves a middle that is off the map where it is until it is moved", () => {
    const off = patch("a", { x: -40, z: 1050 });
    for (const change of [{ blend: 8 }, { angle: 90 }, { sizeX: 300 }])
      expect(changedPatch(off, change, MAP)).toMatchObject({ x: -40, z: 1050 });
    expect(changedPatch(off, { x: -30 }, MAP)).toMatchObject({ x: 0, z: 1050 });
  });

  it("snaps one with heights to the samples of the map", () => {
    const raised = patch("a", { heights: "h.png", low: 0, high: 9 });
    expect(changedPatch(raised, { x: 105, z: 57 }, MAP)).toMatchObject({
      x: 108,
      z: 58,
    });
    const turned = { x: 105, z: 57, angle: 45 };
    expect(changedPatch(raised, turned, MAP)).toMatchObject({ x: 104, z: 56 });
    // One that is given a heightmap goes to them, and one that is turned stays.
    const odd = patch("a", { x: 105, z: 57 });
    expect(changedPatch(odd, { heights: "h.png" }, MAP)).toMatchObject({
      x: 108,
      z: 58,
    });
    const side = patch("a", { x: 108, z: 58, heights: "h.png" });
    for (const angle of [45, 90])
      expect(changedPatch(side, { angle }, MAP)).toEqual({ ...side, angle });
  });

  it("keeps a field that a later coilbox wrote", () => {
    const later = { ...patch("a"), since: 3 };
    expect(changedPatch(later, { x: 100 }, MAP)).toEqual({ ...later, x: 100 });
  });
});

describe("the list of patches", () => {
  const doc = {
    ...emptyMapDoc(),
    patches: [patch("a"), patch("b"), patch("c")],
  };

  it("changes one patch alone", () => {
    const next = changePatch(doc, "b", { angle: 45 }, MAP);
    expect(next.patches?.map(({ angle }) => angle)).toEqual([0, 45, 0]);
  });

  it("moves one up or down, and no further than the ends", () => {
    expect(ids(reorderPatch(doc, "a", 1))).toEqual(["b", "a", "c"]);
    expect(ids(reorderPatch(doc, "c", -1))).toEqual(["a", "c", "b"]);
    expect(reorderPatch(doc, "c", 1)).toBe(doc);
    expect(reorderPatch(doc, "a", -1)).toBe(doc);
    expect(reorderPatch(doc, "gone", 1)).toBe(doc);
  });

  it("is gone from the document with its last patch", () => {
    expect(ids(deletePatch(doc, "b"))).toEqual(["a", "c"]);
    const one = { ...emptyMapDoc(), patches: [patch("a")] };
    expect(deletePatch(one, "a")).toEqual(emptyMapDoc());
    expect("patches" in deletePatch(one, "a")).toBe(false);
  });
});

describe("the heights of patches", () => {
  const raised = patch("a", { heights: "h.png", low: -5, high: 40.5 });
  const doc = { ...emptyMapDoc(), patches: [raised, patch("b")] };

  it("move with the sea level, and a patch without any stays as it is", () => {
    expect(raisePatches(doc, 3).patches).toEqual([
      { ...raised, low: -2, high: 43.5 },
      patch("b"),
    ]);
    const flat = { ...emptyMapDoc(), patches: [patch("b")] };
    expect(raisePatches(flat, 3)).toBe(flat);
  });

  it("are taken off one patch", () => {
    expect(hasPatchHeights(doc)).toBe(true);
    const next = flattenPatch(doc, "a");
    expect(next.patches).toEqual([patch("a"), patch("b")]);
    expect(hasPatchHeights(next)).toBe(false);
  });
});

describe("patchAt", () => {
  it("finds the top patch at a place, as it lies", () => {
    const patches = [patch("under"), patch("over", { angle: 90 })];
    // `over` is 100 wide and 200 high now.
    expect(patchAt(patches, { x: 500, z: 390 })?.id).toBe("over");
    expect(patchAt(patches, { x: 590, z: 300 })?.id).toBe("under");
    expect(patchAt(patches, { x: 590, z: 390 })).toBeUndefined();
  });

  it("does not find one in the box round it", () => {
    const patches = [patch("a", { angle: 45 })];
    expect(patchAt(patches, { x: 560, z: 360 })?.id).toBe("a");
    expect(patchAt(patches, { x: 560, z: 240 })).toBeUndefined();
  });
});

it("turns the corners of a patch clockwise, seen from above", () => {
  expect(patchCorners(patch("a", { angle: 90 }))).toEqual([
    { x: 550, z: 200 },
    { x: 550, z: 400 },
    { x: 450, z: 400 },
    { x: 450, z: 200 },
  ]);
});
