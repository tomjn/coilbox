import { describe, expect, it } from "vitest";

import type { OverlayFile, OverlayFileContents } from "./bindings";
import { emptyMapDoc, parseMapDoc, serializeMapDoc } from "./mapDoc";
import {
  authorsFile,
  fileTaking,
  overlayFromFile,
  overlaysToWrite,
  unusedFiles,
} from "./overlayFiles";

it("writes no feature for a kind with only a picture", () => {
  const [written] = overlaysToWrite([
    {
      key: "oil",
      color: "#000000",
      kinds: [{ id: "a", picture: "stain" }],
      points: [{ x: 1, z: 2, rot: 0, kind: "a" }],
    },
  ]);
  expect(JSON.parse(JSON.stringify(written.points))).toEqual([
    { x: 1, z: 2, rot: 0 },
  ]);
});

const file = (key: string, own: boolean, error: string | null = null) =>
  ({ key, own, overlay: null, error }) satisfies OverlayFile;

describe("fileTaking", () => {
  it("takes no key that has no file", () => {
    expect(fileTaking("oil", [file("gas", false)], [])).toBeUndefined();
  });

  it("takes the key of an author's file, removed or not", () => {
    const oil = file("oil", false);
    expect(fileTaking("oil", [oil], [])).toBe(oil);
    expect(fileTaking("oil", [oil], ["oil"])).toBe(oil);
  });

  it("takes the key of coilbox's file unless this project removed it", () => {
    const oil = file("oil", true);
    expect(fileTaking("oil", [oil], [])).toBe(oil);
    expect(fileTaking("oil", [oil], ["oil"])).toBeUndefined();
  });

  it("takes a key in another case, and a file that did not run", () => {
    const oil = file("Oil", false, "bad");
    expect(fileTaking("oil", [oil], [])).toBe(oil);
    expect(fileTaking("oil", [file("Oil", true)], ["OIL"])).toBeUndefined();
  });
});

describe("authorsFile", () => {
  it("is the author's file of that key, and never coilbox's", () => {
    const oil = file("Oil", false);
    expect(authorsFile("oil", [oil])).toBe(oil);
    expect(authorsFile("oil", [file("oil", true)])).toBeUndefined();
  });
});

describe("unusedFiles", () => {
  const overlay = overlayFromFile("oil", { points: [] }, "#000000");

  it("leaves out the file of an overlay, in any case", () => {
    const files = [file("Oil", false), file("oil", true), file("gas", true)];
    expect(unusedFiles(files, [overlay], [])).toEqual([files[2]]);
  });

  it("leaves out coilbox's file for a removed key, and no author's", () => {
    const files = [file("gas", true), file("tar", false)];
    expect(unusedFiles(files, [], ["gas", "tar"])).toEqual([files[1]]);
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
