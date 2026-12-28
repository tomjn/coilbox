import { describe, expect, it } from "vitest";

import type { OverlayFileContents } from "./bindings";
import { emptyMapDoc, parseMapDoc, serializeMapDoc } from "./mapDoc";
import { overlayFile } from "./overlayDisk.testhelper";
import { GOOD_ID } from "./overlayEdits";
import {
  MOST_FEATURES,
  MOST_POINTS,
  overLimit,
  overlayFromFile,
  overlaysToWrite,
  overlayTakenIn,
  whyLeft,
} from "./overlayFiles";

it("writes no feature for a kind with only a picture", () => {
  const overlay = {
    key: "oil",
    color: "#000000",
    kinds: [{ id: "a", picture: "stain" }],
    points: [{ x: 1, z: 2, rot: 0, kind: "a" }],
  };
  const [written] = overlaysToWrite([{ overlay, replaces: "f" }]);
  expect(written).toMatchObject({ id: "oil", key: "oil", replaces: "f" });
  expect(JSON.parse(JSON.stringify(written.points))).toEqual([
    { x: 1, z: 2, rot: 0 },
  ]);
});

describe("a file that is left", () => {
  const theirs = overlayFile("oil", null, { project: "q", overlay: "a" });
  const authors = overlayFile("Oil", null);

  it("says why", () => {
    expect(whyLeft(theirs, [theirs])).toBe("notOurs");
    expect(whyLeft(authors, [authors])).toBe("author");
    expect(whyLeft(theirs, [theirs, authors])).toBe("stuck");
    const link = { ...authors, digest: null };
    expect(whyLeft(link, [link])).toBe("stuck");
  });

  it("gives its digest with its points only when coilbox wrote it", () => {
    const [one, other] = [theirs, authors].map((file) =>
      overlayTakenIn("oil", file, "#000000"),
    );
    expect(one).toMatchObject({ key: "oil", from: theirs.digest });
    expect(other).not.toHaveProperty("from");
    expect(one.id).toMatch(GOOD_ID);
    expect(one.id).not.toBe(other.id);
  });
});

describe("overlayFromFile", () => {
  // `heading` in `features.rs`, as a file holds it.
  const heading = (rot: number) =>
    ((Math.round((rot / 360) * 65536) % 65536) << 16) >> 16;

  it("gives back every heading that was written", () => {
    const points = Array.from({ length: 65536 }, (_, i) => ({
      x: 0,
      z: 0,
      heading: i - 32768,
    }));
    const read = overlayFromFile("oil", { points }, "#000000");
    expect(read.points.map((one) => heading(one.rot))).toEqual(
      points.map((one) => one.heading),
    );
  });

  it("takes numbers of any size, which save and load", () => {
    const huge = Number.MAX_VALUE;
    const points = [
      { x: huge, z: -huge, value: huge, heading: 1e307 },
      { x: -0, z: 5e-324, value: -0, feature: "a", heading: -huge },
    ];
    const read = overlayFromFile("oil", { points }, "#000000");
    for (const { rot } of read.points) expect(rot).toBeGreaterThanOrEqual(0);
    const saved = serializeMapDoc({ ...emptyMapDoc(), overlays: [read] });
    const loaded = parseMapDoc(saved);
    expect(loaded).not.toHaveProperty("error");
    expect("doc" in loaded && loaded.doc.overlays).toEqual(
      JSON.parse(JSON.stringify([read])),
    );
  });

  it("makes one kind of each feature, and keeps None by hand", () => {
    const read = overlayFromFile(
      "oil",
      {
        points: [
          { x: 1, z: 2, value: 3, feature: "seep" },
          { x: 4, z: 5 },
          { x: 6, z: 7, feature: "seep" },
        ],
      },
      "#000000",
    );
    expect(read.kinds).toEqual([{ id: expect.any(String), feature: "seep" }]);
    const kind = read.kinds[0].id;
    expect(read.points).toEqual([
      { x: 1, z: 2, rot: 0, value: 3, kind, chosen: true },
      { x: 4, z: 5, rot: 0, chosen: true },
      { x: 6, z: 7, rot: 0, kind, chosen: true },
    ]);
  });

  it("takes only the named fields, of the right types", () => {
    const hostile = {
      name: 4,
      description: "d",
      key: "other",
      color: "red",
      kinds: [{ id: "x" }],
      points: [
        { x: "1", z: 2 },
        { x: Number.NaN, z: 2 },
        { x: 1, z: 2, value: "3", feature: 4, heading: "5", extra: true },
      ],
    } as unknown as OverlayFileContents;
    expect(overlayFromFile("oil", hostile, "#000000")).toEqual({
      key: "oil",
      description: "d",
      color: "#000000",
      kinds: [],
      points: [{ x: 1, z: 2, rot: 0 }],
    });
  });
});

describe("overLimit", () => {
  const points = (count: number, features = 0) =>
    Array.from({ length: count }, (_, i) => ({
      x: i,
      z: 0,
      feature: features ? `f${i % features}` : undefined,
    }));

  it("takes a file at the limit of points, and not one over it", () => {
    expect(overLimit({ points: points(MOST_POINTS) })).toBeUndefined();
    expect(overLimit({ points: points(MOST_POINTS + 1) })).toBe("points");
  });

  it("takes a file at the limit of features, and not one over it", () => {
    const at = points(MOST_FEATURES * 2, MOST_FEATURES);
    expect(overLimit({ points: at })).toBeUndefined();
    const over = points(MOST_FEATURES + 1, MOST_FEATURES + 1);
    expect(overLimit({ points: over })).toBe("features");
  });

  it("does not count what is not taken in", () => {
    const noPlace = { x: Number.NaN, z: 0, feature: "extra" };
    const full = points(MOST_POINTS, MOST_FEATURES);
    expect(overLimit({ points: [...full, noPlace] })).toBeUndefined();
  });
});
