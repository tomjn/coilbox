import { describe, expect, it } from "vitest";

import { boxesMesh, geometryOf, meshPiece, unitOf } from "./splitFixtures";
import {
  closestZoom,
  outlineOf,
  outlinePieces,
  picturePlace,
  pictureView,
  shownArea,
} from "./uvOutline";

/** One triangle with these UVs, in a mesh of the unit builder's own kind. */
function triangle(id: string, uvs: [number, number][]) {
  return {
    id,
    vertices: new Float32Array(
      uvs.flatMap(([u, v], n) => [n, 0, 0, 0, 1, 0, u, v]),
    ),
    indices: new Uint32Array([0, 1, 2]),
  };
}

const CORNER = triangle("m", [
  [0, 0],
  [1, 0],
  [0, 1],
]);

function linesOf(uvs: [number, number][], over = {}, zeroAtTop = true) {
  const raw = geometryOf([triangle("m", uvs)]);
  const [piece] = outlinePieces(unitOf([meshPiece(raw, "a", "m", over)]), raw);
  return outlineOf(piece.geometry, zeroAtTop);
}

describe("picturePlace", () => {
  it("turns v over only for a picture read from the bottom", () => {
    expect(picturePlace(0.25, 0.1, true)).toEqual([0.25, 0.1]);
    expect(picturePlace(0.25, 0.1, false)).toEqual([0.25, 0.9]);
  });
});

describe("outlineOf", () => {
  const geometry = () => {
    const raw = geometryOf([CORNER]);
    return outlinePieces(unitOf([meshPiece(raw, "a", "m")]), raw)[0].geometry;
  };

  it("draws the three edges of a triangle", () => {
    expect([...outlineOf(geometry(), true).lines]).toEqual([
      0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 0,
    ]);
  });

  it("draws a .dds the other way up", () => {
    expect([...outlineOf(geometry(), false).lines]).toEqual([
      0, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 1,
    ]);
  });

  it("reads a second mesh's own UVs only", () => {
    const raw = geometryOf([
      CORNER,
      triangle("n", [
        [0.5, 0.5],
        [0.75, 0.5],
        [0.5, 0.75],
      ]),
    ]);
    const [piece] = outlinePieces(unitOf([meshPiece(raw, "b", "n")]), raw);
    expect([...outlineOf(piece.geometry, true).lines]).toEqual([
      0.5, 0.5, 0.75, 0.5, 0.75, 0.5, 0.5, 0.75, 0.5, 0.75, 0.5, 0.5,
    ]);
  });

  it("shows a flip", () => {
    const flat: [number, number][] = [
      [0, 0.1],
      [1, 0.1],
      [0.5, 0.1],
    ];
    expect(linesOf(flat, { uvFlip: true }).lines[1]).toBeCloseTo(0.9);
  });

  it("keeps the reach through a mirror", () => {
    const wide: [number, number][] = [
      [2.25, 0.5],
      [0.5, 0.5],
      [0.5, 0.75],
    ];
    const as = linesOf(wide);
    const mirrored = linesOf(wide, { uvMirror: true });
    expect(as.lines[0]).toBe(2.25);
    expect(mirrored.lines[0]).toBe(-1.25);
    expect(as.reach[0]).toBe(1.75);
    expect(mirrored.reach[0]).toBe(1.75);
  });

  it("does not change the other piece on a mesh when one is flipped", () => {
    const raw = geometryOf([CORNER]);
    const [flipped, plain] = outlinePieces(
      unitOf([
        meshPiece(raw, "a", "m", { uvFlip: true }),
        meshPiece(raw, "b", "m"),
      ]),
      raw,
    ).map((piece) => [...outlineOf(piece.geometry, true).lines]);
    expect(plain).toEqual([0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 0]);
    expect(flipped).not.toEqual(plain);
  });

  it("leaves out a triangle with a UV that is not a number", () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const outline = linesOf([
        [bad, 0],
        [1, 0],
        [0, 1],
      ]);
      expect(outline.lines.length).toBe(0);
      expect(outline.reach).toEqual([0, 0]);
    }
  });
});

describe("outlinePieces", () => {
  it("marks a hidden piece and its child as hidden", () => {
    const raw = geometryOf([boxesMesh("m", [{ at: [0, 0, 0], half: 1 }])]);
    const project = unitOf([
      meshPiece(raw, "a", "m", { hidden: true }),
      meshPiece(raw, "b", "m", { parentId: "a" }),
      meshPiece(raw, "c", "m"),
    ]);
    expect(outlinePieces(project, raw).map((piece) => piece.hidden)).toEqual([
      true,
      true,
      false,
    ]);
  });
});

describe("the view", () => {
  it("takes in the furthest reach each way, and at least the picture", () => {
    expect(shownArea([[1.75, 0.5]])).toEqual({ width: 3.5, height: 1 });
    expect(shownArea([])).toEqual({ width: 1, height: 1 });
  });

  it("stops at 16 texels across the longer side", () => {
    const one = { width: 1, height: 1 };
    expect(closestZoom(one, { width: 8192, height: 8192 })).toBe(512);
    expect(
      closestZoom({ width: 3.5, height: 1 }, { width: 1024, height: 512 }),
    ).toBe(224);
    expect(closestZoom(one, { width: 8, height: 8 })).toBe(1);
  });

  it("fits the picture inside a wider area", () => {
    const view = pictureView({ width: 3.5, height: 1 }, 2 / 7);
    expect(view.zoom).toBeCloseTo(3.5);
    expect(view.x).toBeCloseTo(0.35714, 4);
    expect(view.y).toBeCloseTo(0);
    expect(pictureView({ width: 1, height: 1 }, 2).zoom).toBe(1);
  });
});
