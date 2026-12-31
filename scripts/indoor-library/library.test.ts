import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  type LegoConnector,
  placeJoin,
  readPartConnectors,
  resolveConnections,
} from "../../src/lego/connectors";
import { filterParts } from "../../src/lego/filter";
import { PLACES } from "../../src/lego/indoor/sheet";
import type { LegoPiece } from "../../src/lego/model";
import {
  assembleLibraries,
  groupPacks,
  type LegoLibraries,
  type LegoPackManifest,
  mergeLibrary,
  type PackSource,
  setShapeLists,
} from "../../src/lego/pack";
import { packShapeGroups } from "../../src/lego/partOrder";
import { blockSizes, sizeChoices } from "../../src/lego/resizePackBlock";
import {
  buildS3o,
  type S3oBuild,
  type S3oPiece,
} from "../../src/lego/s3oBuild";
import { shapeMesh } from "../../src/lego/shapes";
import { bundledSource } from "../../src/lego/testPack";
import { EXAMPLES } from "./examples";
import type { ShapeArgs } from "./generators";
import lock from "./ids.lock.json";
import {
  type BuiltPart,
  buildParts,
  lockOf,
  metaOf,
  roundPanels,
  SHEET,
  swatches,
} from "./library";
import { cornersOf, MOCKUP_PIECES, replacedPiece } from "./mockup";
import { CATEGORIES, COLOURWAYS } from "./parts";

const built = buildParts();
const byId = new Map(built.map((made) => [made.part.id, made]));
const get = (id: string): BuiltPart => {
  const made = byId.get(id);
  if (!made) throw new Error(`no part ${id}`);
  return made;
};

const FOLDER = `${process.cwd()}/src-tauri/legoparts/packs/indoor/`;
/** The library as it ships. */
function shipped(): PackSource {
  const manifest = JSON.parse(
    readFileSync(`${FOLDER}pack.json`, "utf8"),
  ) as LegoPackManifest;
  const blob = new Uint8Array(
    gunzipSync(readFileSync(`${FOLDER}parts.bin.gz`)),
  );
  const [vertexAt, vertexBytes, indexAt, indexBytes] = [16, 20, 24, 28].map(
    (at) => new DataView(blob.buffer).getUint32(at, true),
  );
  return {
    manifest,
    vertices: new Float32Array(
      blob.slice(vertexAt, vertexAt + vertexBytes).buffer,
    ),
    indices: new Uint16Array(blob.slice(indexAt, indexAt + indexBytes).buffer),
  };
}
const source = shipped();
function libraries(): LegoLibraries {
  const first = bundledSource();
  const grouped = groupPacks(first.manifest, [
    { place: { folder: "indoor", shipped: true }, raw: source.manifest },
  ]);
  expect(grouped.problems).toEqual([]);
  return assembleLibraries(
    [
      mergeLibrary([first], grouped.libraries[0].atlases),
      mergeLibrary([source], grouped.libraries[1].atlases),
    ],
    { dir: "/packs", problems: [] },
  );
}
const all = libraries();
const pack = all.all[1];

/** The panels a part's own table names. */
function panelsOf(args: ShapeArgs): Set<string> {
  const found = new Set<string>();
  const look = (value: unknown, key = "") => {
    if (typeof value === "string" && (key === "panel" || key === "plain"))
      found.add(value);
    else if (typeof value === "object" && value !== null)
      for (const [k, v] of Object.entries(value)) look(v, k);
  };
  look(args);
  return found;
}

/** Calls `visit` with the three vertices of each triangle, 8 numbers each. */
function eachTriangle(
  { vertices, indices }: Pick<BuiltPart, "vertices" | "indices">,
  visit: (corners: Float32Array[]) => void,
) {
  for (let k = 0; k < indices.length; k += 3)
    visit(
      [0, 1, 2].map((c) => {
        const at = indices[k + c] * 8;
        return vertices.subarray(at, at + 8);
      }),
    );
}

/** Deeper than they are long, so their ends meet before their back. Beside a corner, the next
 *  bays reach behind them. */
const CUT_AT_THE_BACK = [
  ...["deck-kerb-out90-32", "deck-girder-out90-32"],
  ...["hull-side-out90-32", "wall-rim-out135-32"],
];

describe("the shipped library", () => {
  it("loads beside the first one with nothing to report", () => {
    expect(pack.library.problems).toEqual([]);
    expect(pack.manifest.name).toBe("Indoor");
    expect(pack.parts).toHaveLength(618);
    expect(pack.manifest.swatches).toHaveLength(COLOURWAYS.length);
    expect(pack.manifest.roundPanels).toEqual(roundPanels());
    expect(pack.manifest.swatches).toEqual(swatches());
    expect(pack.manifest.categories).toEqual(CATEGORIES);
  });

  it("is what the script makes", () => {
    for (const [k, made] of built.entries()) {
      const part = source.manifest.parts[k];
      expect(part).toMatchObject({
        ...metaOf(made),
        shapeId: made.shapeId,
        bbox: made.bbox,
        vCount: made.vertices.length / 8,
      });
      const vertices = source.vertices.subarray(
        part.vFirst * 8,
        (part.vFirst + part.vCount) * 8,
      );
      let furthest = 0;
      made.vertices.forEach((v, i) => {
        furthest = Math.max(furthest, Math.abs(v - vertices[i]));
      });
      expect(furthest, part.id).toBeLessThan(2e-4);
      expect(
        source.indices.subarray(part.iFirst, part.iFirst + part.iCount),
      ).toEqual(made.indices);
    }
  });

  it("keeps what units hold of it", () => {
    // If this fails, a part that a unit may use has changed. Give the new form a new id.
    expect(lockOf(built)).toEqual(lock);
  });

  it("names its pictures as they are in its folder", () => {
    const { tex1, tex2 } = source.manifest.textures;
    const size = (name: string) =>
      readFileSync(`${FOLDER}${name}`).readUInt32BE(16);
    expect(size(tex1)).toBe(source.manifest.atlas.width);
    expect(size(tex2 as string)).toBe(source.manifest.atlas.width / 2);
  });
});

describe("the parts", () => {
  it("have ids and names of their own, in words", () => {
    expect(byId.size).toBe(built.length);
    expect(new Set(built.map(({ part }) => part.name)).size).toBe(built.length);
    for (const { part } of built) {
      expect(part.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(part.name).toMatch(/[a-z]{3}/);
      expect(CATEGORIES.map(({ id }) => id)).toContain(part.category);
      expect(COLOURWAYS.map(({ id }) => id)).toContain(part.colourway);
    }
    for (const { id } of CATEGORIES)
      expect(built.some(({ part }) => part.category === id)).toBe(true);
  });

  it("are closed, and every triangle faces the way of its normals", () => {
    for (const made of built) {
      const edges = new Map<string, number>();
      let backwards = 0;
      eachTriangle(made, (corners) => {
        const [a, b, c] = corners.map((v) => new THREE.Vector3(...v));
        const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
        for (const v of corners)
          if (normal.dot(new THREE.Vector3(v[3], v[4], v[5])) <= 0) backwards++;
        const keys = [a, b, c].map((p) =>
          p
            .toArray()
            .map((v) => Math.round(v * 1000))
            .join(),
        );
        for (let k = 0; k < 3; k++) {
          const edge = `${keys[k]} ${keys[(k + 1) % 3]}`;
          edges.set(edge, (edges.get(edge) ?? 0) + 1);
        }
      });
      expect(backwards, made.part.id).toBe(0);
      const open = [...edges].filter(([edge, count]) => {
        const [from, to] = edge.split(" ");
        return count !== 1 || edges.get(`${to} ${from}`) !== 1;
      });
      expect(open, made.part.id).toEqual([]);
      expect(made.stats.flipped, made.part.id).toBe(0);
    }
  });

  it("reach only the panels that the table gives them", () => {
    const slack = 0.01;
    for (const made of built) {
      const places = [...panelsOf(made.part.args)].map((name) => PLACES[name]);
      eachTriangle(made, (corners) => {
        const inOne = places.some(([x, y, w, h]) =>
          corners.every((v) => {
            const s = v[6] * SHEET.elmos - x;
            const t = (1 - v[7]) * SHEET.elmos - y;
            return s > -slack && s < w + slack && t > -slack && t < h + slack;
          }),
        );
        expect(inOne, made.part.id).toBe(true);
      });
    }
  });

  it("show the team colour in the parts of that colour alone", () => {
    // `sheetGolden.test.ts` says that no other panel has alpha.
    for (const { part } of built) {
      const team = [...panelsOf(part.args)].filter((name) =>
        /^(strip-)?team$/.test(name),
      );
      expect(team.length > 0, part.id).toBe(part.colourway === "team");
    }
  });

  it("are as large as their id says", () => {
    const sized = built.flatMap(({ part, bbox }) => {
      const [, w, h, d] = part.id.match(/-(\d+)x(\d+)x(\d+)(-|$)/) ?? [];
      return w
        ? [
            [
              part.id,
              bbox.max.map((v) => v * 2),
              [w, h, d].map(Number),
            ] as const,
          ]
        : [];
    });
    expect(sized.length).toBeGreaterThan(190);
    for (const [id, size, wanted] of sized) expect(size, id).toEqual(wanted);
  });

  it("give a search for pipe, lamp and floor something to find", () => {
    for (const word of ["pipe", "lamp", "floor"]) {
      const found = filterParts(pack.parts, word, null);
      expect(found.length, word).toBeGreaterThan(5);
      expect(found.some((part) => part.name.includes(word))).toBe(true);
    }
  });

  it("list a shape's colourways as one shape, and no two shapes as one", () => {
    const colours = (id: string) =>
      packShapeGroups(pack)
        .find(({ parts }) => parts.some((part) => part.id === id))
        ?.parts.map((part) => part.colourway);
    expect(colours("block-32x4x8-trim")).toEqual([
      "hull",
      "face",
      "trim",
      "team",
    ]);
    expect(colours("lens-8-main")).toHaveLength(7);
    expect(colours("wall-panel-vent-64")).toEqual(["face"]);
  });
});

describe("a drag on a side", () => {
  const reach = (id: string, axis: 0 | 1 | 2) => {
    const part = pack.byId.get(id);
    if (!part) throw new Error(`no part ${id}`);
    return sizeChoices(pack, part, axis).map(
      ({ size }) => Math.round(size * 100) / 100,
    );
  };
  const RUN = [16, 32, 45.25, 64, 90.51, 128];
  it.each([
    ["wall-foot-64", 0, RUN],
    ["wall-rim-64", 0, RUN],
    ["wall-panel-plain-64", 0, RUN],
    ["deck-kerb-64", 0, RUN],
    ["deck-girder-64", 0, RUN],
    ["hull-rim-64", 0, RUN],
    ["hull-side-64", 0, RUN],
    ["wall-panel-light-64", 0, [64, 90.51]],
    ["block-32x8x8-face", 0, [8, 16, 32, 64]],
    ["block-32x8x8-face", 1, [2, 4, 8, 16, 32]],
    ["block-64x8x8-face", 2, [8, 16, 32, 64]],
    ["block-32x4x8-team", 1, [2, 4]],
    ["beam-32x2-accent", 0, [16, 32, 64, 128]],
    ["pipe-7x32", 0, [16, 32, 64, 128]],
    ["cable-4x32", 0, [16, 32, 64, 128]],
    ["rod-32-trim", 0, [16, 32, 64, 90.51, 128]],
    ["cable-trunk-lit-64", 0, [32, 64, 128]],
    ["light-strip-32-red", 0, [16, 32, 56, 80]],
    ["roof-duct-64", 0, [32, 64, 128]],
    ["armour-beam-64", 0, [32, 64, 128]],
    ["crane-beam-64", 0, [32, 64, 128]],
    ["door-leaf-64", 0, [32, 48, 64, 96, 160]],
    ["door-sill-64", 0, [32, 64, 96]],
    ["hazard-strip-64", 0, [32, 64, 96]],
  ] as const)("on %s, axis %i, lands on %j", (id, axis, sizes) => {
    expect(reach(id, axis)).toEqual(sizes);
  });

  it("gives a mitred end its two lengths", () => {
    const mitred = built.filter(({ part }) =>
      /-(in|out)(45|90|135)-32$/.test(part.id),
    );
    expect(mitred).toHaveLength(42);
    for (const { part } of mitred) {
      if (CUT_AT_THE_BACK.includes(part.id)) continue;
      const sizes = sizeChoices(pack, pack.byId.get(part.id) as never, 0);
      expect(sizes.map((s) => s.part.id)).toEqual([
        part.id,
        part.id.replace("-32", "-d32"),
      ]);
      expect(sizes[1].size - sizes[0].size).toBeCloseTo(13.2548, 3);
    }
  });
});

describe("joins", () => {
  const piece = (partId: string, more: Partial<LegoPiece> = {}): LegoPiece => ({
    id: partId,
    name: partId,
    parentId: null,
    partId,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    ...more,
  });
  const ONE = new THREE.Vector3(1, 1, 1);
  /** Where a join puts `child`, as a matrix in the space of `parent`. */
  function joined(
    parent: LegoPiece,
    to: string,
    child: LegoPiece,
    connector: string,
  ): THREE.Matrix4 {
    const placed = placeJoin(pack, child, parent, { connector, to }, ONE);
    if (!placed) throw new Error(`${child.id} does not join ${parent.id}`);
    return new THREE.Matrix4().compose(
      new THREE.Vector3(...placed.position),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...placed.rotation)),
      new THREE.Vector3(...child.scale),
    );
  }

  it("have lists that the builder takes", () => {
    for (const { part, connectors } of built)
      if (connectors)
        expect(readPartConnectors(connectors), part.id).toEqual({ connectors });
  });

  /** The corners of the cut end, which are those beyond the square one that lie on its plane. */
  function cutCorners(id: string, matrix: THREE.Matrix4) {
    const { vertices, connectors = [] } = get(id);
    const cut = connectors.find((c) => c.id === "+x");
    const { position, facing } = cut as LegoConnector;
    const seen = new Map<string, THREE.Vector3>();
    for (let k = 0; k < vertices.length; k += 8) {
      const p = [0, 1, 2].map((a) => vertices[k + a]);
      const off = p.reduce(
        (sum, v, a) => sum + (v - position[a]) * facing[a],
        0,
      );
      if (Math.abs(off) < 0.001)
        seen.set(p.join(), new THREE.Vector3(...p).applyMatrix4(matrix));
    }
    return [...seen.values()];
  }

  it.each([
    ["in45", 45],
    ["in90", 90],
    ["in135", 135],
    ["out45", -45],
    ["out90", -90],
    ["out135", -135],
  ])("turn a wall by a corner cut %s and its mirror", (mitre, degrees) => {
    for (const family of [
      "wall-foot",
      "wall-panel",
      "wall-rim",
      "deck-kerb",
      "hull-rim",
      "hull-side",
    ].filter((family) => /^wall/.test(family) || !mitre.endsWith("135")))
      for (const size of ["32", "d32"]) {
        const first = `${family}-${mitre}-32`;
        const second = `${family}-${mitre}-${size}`;
        if (size !== "32" && CUT_AT_THE_BACK.includes(first)) continue;
        const matrix = joined(
          piece(first),
          "+x",
          piece(second, { scale: [-1, 1, 1] }),
          "+x",
        );
        // Away from the corner along the mirrored part, which is the way the wall goes on.
        const way = new THREE.Vector3(-1, 0, 0).transformDirection(matrix);
        const turn = (Math.atan2(way.z, way.x) * 180) / Math.PI;
        expect(turn, second).toBeCloseTo(degrees, 2);
        const [mine, theirs] = [
          cutCorners(first, new THREE.Matrix4()),
          cutCorners(second, matrix),
        ];
        expect(mine.length).toBeGreaterThan(3);
        for (const corner of theirs)
          expect(
            Math.min(...mine.map((p) => p.distanceTo(corner))),
            second,
          ).toBeLessThan(0.01);
      }
  });

  it("stack a foot, a panel and a rim to the wall of the mockup", () => {
    const base = get("wall-foot-64").middle;
    const onFoot = joined(
      piece("wall-foot-64"),
      "+y",
      piece("wall-panel-vent-64"),
      "-y",
    );
    const onPanel = onFoot
      .clone()
      .multiply(
        joined(piece("wall-panel-vent-64"), "+y", piece("wall-rim-64"), "-y"),
      );
    for (const [id, matrix] of [
      ["wall-panel-vent-64", onFoot],
      ["wall-rim-64", onPanel],
    ] as const) {
      const at = new THREE.Vector3().setFromMatrixPosition(matrix);
      get(id).middle.forEach((v, k) => {
        expect(at.getComponent(k) + base[k], id).toBeCloseTo(v, 3);
      });
    }
  });

  it("put bays end to end on the wall line, whatever their panels are", () => {
    const next = joined(
      piece("wall-rim-64"),
      "+x",
      piece("wall-rim-128"),
      "-x",
    );
    const at = new THREE.Vector3().setFromMatrixPosition(next).toArray();
    [96, 0, 0].forEach((v, k) => {
      expect(at[k]).toBeCloseTo(v, 3);
    });
  });
});

describe("a wall bay, a lamp and a small building", () => {
  it.each(Object.entries(EXAMPLES))("export as a sound %s", (_, project) => {
    const { broken } = resolveConnections(project, pack);
    expect(broken).toEqual([]);
    const model = buildS3o(project, pack, null, { texture1: "indoor.png" });
    let triangles = 0;
    const look = ({ vertices, indices, children }: S3oPiece) => {
      for (const { uv } of vertices)
        for (const v of uv) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
      for (let k = 0; k < indices.length; k += 3) {
        const corners = [0, 1, 2].map((c) => vertices[indices[k + c]]);
        const [a, b, c] = corners.map((v) => new THREE.Vector3(...v.pos));
        const out = b.sub(a).cross(c.sub(a));
        for (const { normal } of corners)
          expect(out.dot(new THREE.Vector3(...normal))).toBeGreaterThan(0);
        triangles++;
      }
      children.forEach(look);
    };
    look((model as S3oBuild).root);
    expect(triangles).toBeGreaterThan(50);
  });
});

describe("generated shapes", () => {
  it("stay inside the swatch of each colourway, and show its round panel", () => {
    setShapeLists(all);
    for (const { id, uv } of swatches()) {
      const mesh = shapeMesh({
        kind: "cylinder",
        size: [70, 40, 70],
        swatch: id,
      });
      if (!mesh) throw new Error("no cylinder");
      for (let k = 0; k < mesh.vertices.length; k += 8)
        for (const a of [0, 1]) {
          expect(mesh.vertices[k + 6 + a]).toBeGreaterThan(uv.min[a] - 1e-6);
          expect(mesh.vertices[k + 6 + a]).toBeLessThan(uv.max[a] + 1e-6);
        }
    }
  });
});

describe("the pieces of the mockup", () => {
  /** What a part may differ by from the entry it stands for, in elmos. A larger difference is
   *  one that was decided: */
  const CLOSE = 3.7;
  const DECIDED: [RegExp, string][] = [
    [/^(deck-kerb|hull-side)-out90-32$/, "cut where their ends meet"],
    [/^wall-panel/, "a panel is a slab, 4 thick behind its front"],
    [/^door-leaf/, "a leaf is 40 thick (#7488)"],
    [/^rod-32/, "the rope of the crane ends inside its trolley"],
    [/^pipe-5x64|^cable-4x64/, "the pipes of a bay end in the pillars"],
    [/^crane-beam/, "a run of whole lengths, over the legs"],
    [
      /^(armour-beam|pipe-7|cable-4)x?-?(128|32)?/,
      "the dock arm ends in its pad",
    ],
  ];

  it("can all be built from the parts, each in the place it had", () => {
    expect(MOCKUP_PIECES).toHaveLength(128);
    let entries = 0;
    for (const name of MOCKUP_PIECES) {
      const replaced = replacedPiece(name, byId);
      const parts = replaced.flatMap(({ placed }) =>
        placed.map((p) => ({ p, corners: cornersOf(get(p.partId), p) })),
      );
      expect(parts.length, name).toBeGreaterThan(0);
      for (const { corners, placed } of replaced) {
        entries++;
        const box = new THREE.Box3().setFromPoints(corners);
        // An entry without a part of its own is the lower half of a hull side.
        const own = placed.length
          ? placed
          : parts
              .map(({ p }) => p)
              .filter((p) => p.partId.startsWith("hull-side"));
        expect(own.length, name).toBeGreaterThan(0);
        const boxOfParts = new THREE.Box3().setFromPoints(
          parts.filter(({ p }) => own.includes(p)).flatMap((p) => p.corners),
        );
        const id = own[0].partId;
        if (DECIDED.some(([pattern]) => pattern.test(id))) {
          expect(boxOfParts.intersectsBox(box), `${name} ${id}`).toBe(true);
          continue;
        }
        if (id.startsWith("hull-side")) {
          expect(boxOfParts.clone().expandByScalar(0.01).containsBox(box)).toBe(
            true,
          );
          continue;
        }
        for (const side of ["min", "max"] as const)
          expect(
            boxOfParts[side].distanceTo(box[side]) / Math.sqrt(3),
            `${name} ${id}`,
          ).toBeLessThan(CLOSE);
      }
    }
    // 507 solid entries of the pieces, some repeated, and those of pieces inside a piece.
    expect(entries).toBeGreaterThan(507);
  });

  it("have no part of a floor above 1", () => {
    for (const { part, bbox } of built)
      if (
        /^(medallion|floor|cable-trunk|socket|door-sill|hazard-strip)-/.test(
          part.id,
        )
      )
        expect(bbox.max[1] * 2, part.id).toBeLessThanOrEqual(1);
  });

  it("use no part in the team colour", () => {
    for (const name of MOCKUP_PIECES)
      for (const { placed } of replacedPiece(name, byId))
        for (const { partId } of placed)
          expect(get(partId).part.colourway).not.toBe("team");
  });

  it("have lumps of raw metal that no two sides of are alike", () => {
    const { vertices, indices, bbox } = get("ore-lump-17x50");
    const normals = new Set<string>();
    eachTriangle({ vertices, indices }, ([a]) => {
      normals.add([a[3], a[4], a[5]].map((v) => v.toFixed(2)).join());
    });
    expect(normals.size).toBeGreaterThan(50);
    expect(blockSizes({ bbox } as never)).toEqual([17, 50, 15]);
  });
});
