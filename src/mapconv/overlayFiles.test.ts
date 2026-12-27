import { describe, expect, it } from "vitest";

import type { OverlayFile } from "./bindings";
import { authorsFile, fileTaking, overlaysToWrite } from "./overlayFiles";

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
