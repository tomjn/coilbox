import { describe, expect, it } from "vitest";

import { cutGroups, findMeshGroups, meshGroups } from "./meshGroups";
import { rawGeometryOf } from "./rawGeometry";
import { type Box, boxesMesh, geometryOf } from "./splitFixtures";

function groupsOf(boxes: Box[]) {
  const raw = geometryOf([boxesMesh("m", boxes)]);
  return meshGroups(raw, "m");
}

/** Every triangle of a mesh as text: all 24 numbers, in order. */
function trianglesOf(vertices: Float32Array, indices: Uint32Array): string[] {
  const out: string[] = [];
  for (let t = 0; t < indices.length; t += 3) {
    out.push(
      [0, 1, 2]
        .map((n) => {
          const at = indices[t + n] * 8;
          return vertices.subarray(at, at + 8).join(",");
        })
        .join(" "),
    );
  }
  return out;
}

describe("the groups of a mesh", () => {
  it("counts a box as one group, though its faces share no vertex", () => {
    expect(groupsOf([{ at: [0, 0, 0], half: 1 }])?.triangles).toEqual([12]);
  });

  it("joins two triangles over a seam in the texture", () => {
    const vertices = new Float32Array(
      [
        [0, 0, 0, 0, 1, 0, 0, 0],
        [1, 0, 0, 0, 1, 0, 1, 0],
        [0, 0, 1, 0, 1, 0, 0, 1],
        // The last two again, at the same place but elsewhere on the texture,
        // with -0 where they had 0.
        [1, -0, -0, 0, 1, 0, 0.5, 0.5],
        [-0, 0, 1, 0, 1, 0, 0.25, 0.5],
        [1, 0, 1, 0, 1, 0, 0.75, 0.5],
      ].flat(),
    );
    const raw = rawGeometryOf(
      "m",
      vertices,
      new Uint32Array([0, 1, 2, 3, 5, 4]),
    );
    expect(meshGroups(raw, "m")?.triangles).toEqual([2]);
  });

  it("puts the largest group first and says which triangle is in which", () => {
    // Two boxes that touch at a corner, after one on its own.
    const groups = groupsOf([
      { at: [9, 9, 9], half: 1 },
      { at: [0, 0, 0], half: 1 },
      { at: [2, 2, 2], half: 1 },
    ]);
    expect(groups?.triangles).toEqual([24, 12]);
    expect([...(groups?.groupOf ?? [])]).toEqual([
      ...Array(12).fill(1),
      ...Array(24).fill(0),
    ]);
  });

  it("reads a mesh that is not the first in the file", () => {
    const raw = geometryOf([
      boxesMesh("a", [{ at: [0, 0, 0], half: 1 }]),
      boxesMesh("b", [
        { at: [0, 0, 0], half: 1 },
        { at: [5, 0, 0], half: 1 },
      ]),
    ]);
    expect(meshGroups(raw, "b")?.triangles).toEqual([12, 12]);
  });

  it("finds them once for each mesh", () => {
    const raw = geometryOf([boxesMesh("m", [{ at: [0, 0, 0], half: 1 }])]);
    expect(meshGroups(raw, "m")).toBe(meshGroups(raw, "m"));
    expect(meshGroups(raw, "gone")).toBeNull();
  });

  it("finds thousands of groups in a large mesh", () => {
    const boxes = Array.from(
      { length: 8000 },
      (_, n): Box => ({
        at: [
          (n % 20) * 4,
          (Math.floor(n / 20) % 20) * 4,
          Math.floor(n / 400) * 4,
        ],
        half: 1,
      }),
    );
    const raw = geometryOf([boxesMesh("m", boxes)]);
    const mesh = raw.byId.get("m");
    if (!mesh) throw new Error("no mesh");
    const groups = findMeshGroups(raw, mesh);
    expect(groups.triangles).toHaveLength(8000);
    expect(groups.triangles.every((count) => count === 12)).toBe(true);
  });
});

describe("cutting a mesh", () => {
  const raw = geometryOf([
    boxesMesh(
      "m",
      Array.from({ length: 300 }, (_, n) => ({ at: [n * 4, 0, 0], half: 1 })),
    ),
  ]);

  it("shares out every triangle, with every number as it was", () => {
    const cut = cutGroups(raw, "m", new Set([1, 5, 299]), {
      rest: "rest",
      cut: "cut",
    });
    if (!cut) throw new Error("not cut");
    expect(cut.cut.indices.length / 3).toBe(36);
    // No vertex is left behind in a half that does not use it.
    expect(cut.cut.vertices.length / 8).toBe(72);
    expect(
      [
        ...trianglesOf(cut.cut.vertices, cut.cut.indices),
        ...trianglesOf(cut.rest.vertices, cut.rest.indices),
      ].sort(),
    ).toEqual(trianglesOf(raw.vertices, raw.indices).sort());
  });

  it("cuts nothing when one side would be empty", () => {
    const ids = { rest: "rest", cut: "cut" };
    expect(cutGroups(raw, "m", new Set(), ids)).toBeNull();
    const all = new Set(Array.from({ length: 300 }, (_, n) => n));
    expect(cutGroups(raw, "m", all, ids)).toBeNull();
  });
});
