import { gunzipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";

const save = vi.hoisted(() => vi.fn(async (_args: { bytes: number[] }) => {}));
const load = vi.hoisted(() => vi.fn());

vi.mock("./bindings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./bindings")>()),
  legoGeometrySave: save,
}));
vi.mock("./rawGeometry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./rawGeometry")>()),
  loadRawGeometry: load,
}));

import {
  AS_READ,
  correctImport,
  importDefaults,
  transformedSize,
  transformImport,
} from "./importTransform";
import type { LegoPiece, LegoProject } from "./model";
import { parseRawGeometry, type RawGeometry } from "./rawGeometry";

/** A corner of a box: three legs from the origin, one along each axis, with
 *  its faces wound outwards. */
const CORNERS = [
  [0, 0, 0],
  [2, 0, 0],
  [0, 4, 0],
  [0, 0, 6],
];
const FACES = [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3];

function geometry(): RawGeometry {
  return {
    byId: new Map([
      [
        "m",
        {
          id: "m",
          vFirst: 0,
          vCount: 4,
          iFirst: 0,
          iCount: 12,
          bbox: { min: [0, 0, 0], max: [2, 4, 6] },
        },
      ],
    ]),
    // Every normal points up the file's z.
    vertices: new Float32Array(
      CORNERS.flatMap((corner) => [...corner, 0, 0, 1, 0.5, 0.5]),
    ),
    indices: new Uint32Array(FACES),
  };
}

function piece(
  id: string,
  parentId: string | null,
  position: [number, number, number],
): LegoPiece {
  return {
    id,
    name: id,
    parentId,
    partId: null,
    meshId: "m",
    position,
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  };
}

function project(): LegoProject {
  return {
    id: "u",
    rootPieceId: "root",
    pieces: [piece("root", null, [0, 0, 0]), piece("arm", "root", [1, 8, 10])],
    radius: 100,
    height: 50,
    mid: [1, 2, 3],
  } as LegoProject;
}

/** Six times the volume inside the faces, negative when they face inwards. */
function volume({ vertices, indices }: RawGeometry): number {
  let total = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((n) => {
      const at = indices[i + n] * 8;
      return [vertices[at], vertices[at + 1], vertices[at + 2]];
    });
    total +=
      a[0] * (b[1] * c[2] - b[2] * c[1]) -
      a[1] * (b[0] * c[2] - b[2] * c[0]) +
      a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  return total;
}

const corners = (raw: RawGeometry) =>
  [0, 1, 2, 3].map((i) => [...raw.vertices.subarray(i * 8, i * 8 + 3)]);

beforeEach(() => {
  save.mockClear();
  load.mockReset();
  load.mockImplementation(async () => geometry());
});

describe("importDefaults", () => {
  it("starts an .fbx at centimetres and an .stl at z up", () => {
    expect(importDefaults("/x/tank.FBX")).toEqual({ ...AS_READ, scale: 0.08 });
    expect(importDefaults("/x/tank.stl")).toEqual({ ...AS_READ, up: "z" });
  });

  it.each(["s3o", "3do", "dae", "obj", "glb"])("opens a .%s as read", (ext) => {
    expect(importDefaults(`/x/tank.${ext}`)).toEqual(AS_READ);
  });
});

describe("correctImport", () => {
  it("reads and writes nothing with no choice made", async () => {
    const before = project();
    const after = await correctImport(before, AS_READ);
    expect(after).toBe(before);
    expect(after).toEqual(project());
    expect(load).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("writes the corrected meshes under the unit's own id", async () => {
    await correctImport(project(), { ...AS_READ, scale: 2 });
    expect(save).toHaveBeenCalledOnce();
    const written = parseRawGeometry(
      gunzipSync(new Uint8Array(save.mock.calls[0][0].bytes)),
    );
    expect(corners(written)[3]).toEqual([0, 0, 12]);
  });
});

describe("transformImport", () => {
  it("scales and stands up a z up model", () => {
    const { project: after, raw } = transformImport(project(), geometry(), {
      scale: 2,
      up: "z",
      ground: false,
    });
    // (x, y, z) becomes (2x, 2z, -2y).
    expect(corners(raw)).toEqual([
      [0, 0, 0],
      [4, 0, 0],
      [0, 0, -8],
      [0, 12, 0],
    ]);
    expect([...raw.vertices.subarray(3, 8)]).toEqual([0, 1, 0, 0.5, 0.5]);
    expect(raw.byId.get("m")?.bbox).toEqual({
      min: [0, 0, -8],
      max: [4, 12, 0],
    });
    expect(after.pieces.map((p) => p.position)).toEqual([
      [0, 0, 0],
      [2, 20, -16],
    ]);
    expect(after.pieces.map((p) => [p.rotation, p.scale])).toEqual([
      [
        [0, 0, 0],
        [1, 1, 1],
      ],
      [
        [0, 0, 0],
        [1, 1, 1],
      ],
    ]);
    // (1, 2, 3) turned and scaled.
    expect(after.mid).toEqual([2, 6, -4]);
    // The top of the arm: 20 up, and 12 more.
    expect(after.height).toBe(32);
    // The furthest vertex from the middle is the arm's top, (2, 32, -16).
    expect(after.radius).toBeCloseTo(Math.hypot(0, 26, 12), 5);
    expect(volume(geometry())).toBeGreaterThan(0);
    expect(volume(raw)).toBeGreaterThan(0);
  });

  it("scales what the file stated when up does not change", () => {
    const { project: after } = transformImport(project(), geometry(), {
      ...AS_READ,
      scale: 0.5,
    });
    expect([after.radius, after.height, after.mid]).toEqual([
      50,
      25,
      [0.5, 1, 1.5],
    ]);
  });

  it("puts the lowest vertex on the ground and centres the model", () => {
    const low = project();
    low.pieces[0].position = [10, -5, 0];
    const { project: after, raw } = transformImport(low, geometry(), {
      ...AS_READ,
      ground: true,
    });
    // The box was (10, -5, 0) to (13, 7, 16) before.
    expect(after.pieces.map((p) => p.position)).toEqual([
      [-1.5, 0, -8],
      [1, 8, 10],
    ]);
    expect(corners(raw)).toEqual(CORNERS);
    expect(after.mid).toEqual([-10.5, 7, -5]);
    expect(after.height).toBe(12);
    expect(after.radius).toBe(100);
  });

  it("pins nothing the file did not", () => {
    const bare = project();
    delete bare.radius;
    delete bare.height;
    delete bare.mid;
    const { project: after } = transformImport(bare, geometry(), {
      scale: 2,
      up: "z",
      ground: true,
    });
    expect(after).not.toHaveProperty("radius");
    expect(after).not.toHaveProperty("height");
    expect(after).not.toHaveProperty("mid");
  });
});

describe("transformedSize", () => {
  it("is the box around every piece, after the choice", () => {
    expect(transformedSize(project(), geometry(), AS_READ)).toEqual([
      3, 12, 16,
    ]);
    expect(
      transformedSize(project(), geometry(), { ...AS_READ, scale: 2, up: "z" }),
    ).toEqual([6, 32, 24]);
  });
});
