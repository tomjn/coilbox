import { readdirSync, readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import layout from "../../src/lego/indoor/layout.json";
import { PLACES } from "../../src/lego/indoor/sheet";
import {
  blockSizes,
  DOOR_WIDTHS,
  featureName,
  hasSlanted,
  INDOOR_PIECES,
  indoorPiece,
  ownFootprint,
  placedPiece,
} from "../../src/lego/indoorPieces";
import { engineUv } from "../../src/lego/s3oBuild";
import { allHoles } from "./holes";
import { cornersOf, placedPiece as mockupPiece } from "./mockup";
import {
  type Definition,
  meshOf,
  modelBytes,
  PICTURES,
  partsById,
  shippedPieces,
} from "./pieces";
import { boxOf, type Mesh } from "./writeS3o";

const FOLDER = `${process.cwd()}/src-tauri/indoorpieces/`;
const parts = partsById();
const { defs, meshes } = shippedPieces(parts);

const modelOf = (name: string): Mesh => {
  const mesh = meshes.get(name);
  if (!mesh) throw new Error(`no model of ${name}`);
  return mesh;
};

/** What is in an `.s3o` file with one piece. */
function readModel(file: string) {
  const bytes = readFileSync(`${FOLDER}objects3d/${file}`);
  const text = (at: number) =>
    bytes.toString("latin1", at, bytes.indexOf(0, at));
  const count = bytes.readUInt32LE(64);
  const [vertexAt, indices, indexAt] = [68, 80, 84].map((at) =>
    bytes.readUInt32LE(at),
  );
  return {
    head: [16, 20, 24, 28, 32].map((at) => bytes.readFloatLE(at)),
    pictures: [44, 48].map((at) => text(bytes.readUInt32LE(at))),
    vertices: Array.from({ length: count * 8 }, (_, k) =>
      bytes.readFloatLE(vertexAt + k * 4),
    ),
    indices: Array.from({ length: indices }, (_, k) =>
      bytes.readUInt32LE(indexAt + k * 4),
    ),
  };
}

/** Another computer can work out another last digit. */
const furthest = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  expect(a.length).toBe(b.length);
  let far = 0;
  for (let k = 0; k < a.length; k++) far = Math.max(far, Math.abs(a[k] - b[k]));
  return far;
};

describe("the shipped folder", () => {
  it("has the definitions that the script writes", () => {
    expect(JSON.parse(readFileSync(`${FOLDER}defs.json`, "utf8"))).toEqual(
      defs,
    );
  });

  it("has the models that the description gives", () => {
    const files = readdirSync(`${FOLDER}objects3d`);
    expect(files.sort()).toEqual(
      INDOOR_PIECES.map(({ name }) => `${featureName(name)}.s3o`).sort(),
    );
    for (const [name, mesh] of meshes) {
      const file = readModel(`${featureName(name)}.s3o`);
      expect(furthest(file.vertices, mesh.vertices), name).toBeLessThan(2e-4);
      expect(file.indices).toEqual([...mesh.indices]);
      expect(file.pictures).toEqual([PICTURES.colour, PICTURES.other]);
      const made = new DataView(modelBytes(mesh).buffer);
      const head = [16, 20, 24, 28, 32].map((at) => made.getFloat32(at, true));
      expect(furthest(file.head, head), name).toBeLessThan(1e-3);
    }
  });
});

describe("the models", () => {
  it("have every triangle facing the way of its normals", () => {
    for (const [name, { vertices, indices }] of meshes) {
      let backwards = 0;
      for (let k = 0; k < indices.length; k += 3) {
        const [a, b, c] = [0, 1, 2].map((n) =>
          new THREE.Vector3().fromArray(vertices, indices[k + n] * 8),
        );
        const out = b.sub(a).cross(c.sub(a));
        for (const n of [0, 1, 2]) {
          const normal = new THREE.Vector3().fromArray(
            vertices,
            indices[k + n] * 8 + 3,
          );
          if (out.dot(normal) <= 0) backwards++;
        }
      }
      expect(backwards, name).toBe(0);
    }
  });

  it("have no texture that is mirrored, which would turn its bumps over in a game", () => {
    const [ab, ac, normal] = [0, 1, 2].map(() => new THREE.Vector3());
    for (const { name } of INDOOR_PIECES) {
      const { vertices, indices } = modelOf(name);
      let mirrored = 0;
      for (let k = 0; k < indices.length; k += 3) {
        const [a, b, c] = [0, 1, 2].map((n) => indices[k + n] * 8);
        const from = new THREE.Vector3().fromArray(vertices, a);
        ab.fromArray(vertices, b).sub(from);
        ac.fromArray(vertices, c).sub(from);
        normal.fromArray(vertices, a + 3);
        const to = (at: number, k: number) =>
          vertices[at + k] - vertices[a + k];
        const turn = to(b, 6) * to(c, 7) - to(b, 7) * to(c, 6);
        // Down the sheet is a higher number, so the right way round is below 0.
        if (ab.cross(ac).dot(normal) * turn > 1e-9) mirrored++;
      }
      expect(mirrored, name).toBe(0);
    }
  });

  it.each(["wall-plain-a", "console", "metal-clamp-1", "metal-socket-normal"])(
    "have %s in the place and with the surface of the mockup",
    (name) => {
      const { along = 0, forward = 0 } = indoorPiece(name);
      const wanted = mockupPiece(name, parts).flatMap((placed) => {
        const part = parts.get(placed.partId);
        if (!part) throw new Error(placed.partId);
        return cornersOf(part, placed).map((at, k) => [
          at.x - along,
          at.y,
          at.z - forward,
          ...engineUv([part.vertices[k * 8 + 6], part.vertices[k * 8 + 7]]),
        ]);
      });
      const { vertices } = meshOf(indoorPiece(name), parts, true);
      expect(vertices.length / 8).toBe(wanted.length);
      /** A face that the mockup has mirrored is turned round in its panel. */
      const sameAcross = (u: number, v: number, own: number) =>
        Math.abs(u - own) < 1e-5 ||
        Object.values(PLACES).some(([left, top, wide, high]) => {
          const [x, y] = [u * layout.elmos, v * layout.elmos];
          const inside =
            x > left - 0.01 &&
            x < left + wide + 0.01 &&
            y > top - 0.01 &&
            y < top + high + 0.01;
          return (
            inside &&
            Math.abs((2 * left + wide) / layout.elmos - u - own) < 1e-5
          );
        });
      let missing = 0;
      for (let k = 0; k < vertices.length; k += 8) {
        const near = wanted.some(
          ([x, y, z, u, v]) =>
            Math.abs(x - vertices[k]) < 0.001 &&
            Math.abs(y - vertices[k + 1]) < 0.001 &&
            Math.abs(z - vertices[k + 2]) < 0.001 &&
            Math.abs(v - vertices[k + 7]) < 1e-5 &&
            sameAcross(u, v, vertices[k + 6]),
        );
        if (!near) missing++;
      }
      expect(missing).toBe(0);
    },
  );

  /** The points of a model at one end of its run, on the map. */
  function endOf(
    name: string,
    x: number,
    z: number,
    rot: number,
    along: number,
  ) {
    const [{ x: atX, z: atZ }] = placedPiece(name, { x, z }, rot);
    const { vertices } = modelOf(name);
    const end = along - (indoorPiece(name).along ?? 0);
    const turn = new THREE.Matrix4()
      .makeRotationY((rot * Math.PI) / 180)
      .setPosition(atX, 0, atZ);
    const points: THREE.Vector3[] = [];
    for (let k = 0; k < vertices.length; k += 8)
      if (Math.abs(vertices[k] - end) < 0.01)
        points.push(
          new THREE.Vector3().fromArray(vertices, k).applyMatrix4(turn),
        );
    return points;
  }

  it.each([
    ["wall-plain-a", "wall-vent", 64, 0, 64, 0],
    ["wall-plain-a", "wall-half", 64, 90, 0, -64],
    ["wall-d-plain", "wall-d-light", 90.5097, 45, 64, -64],
    ["wall-d-plain", "wall-d-plain", 90.5097, -45, 64, 64],
    ["wall-d-light", "wall-d-half", 90.5097, 135, -64, -64],
    ["edge-low", "edge-rail", 64, 0, 64, 0],
    ["edge-d-low", "edge-d-rail", 90.5097, 45, 64, -64],
    ["hull-plain", "hull-rib", 64, 180, -64, 0],
    ["rampart-plain", "rampart-vent", 64, 180, -64, 0],
    ["rampart-d-plain", "rampart-d-half", 90.5097, 45, 64, -64],
    ["hull-d-plain", "hull-d-half", 90.5097, 45, 64, -64],
  ])(
    "let %s and then %s share an edge, at %d and %i degrees",
    (first, second, long, rot, dx, dz) => {
      const ends = endOf(first, 512, 512, rot, long);
      const starts = endOf(second, 512 + dx, 512 + dz, rot, 0);
      expect(ends.length).toBeGreaterThan(5);
      // A bay can start with a post, which has corners there too.
      for (const point of ends)
        expect(
          Math.min(...starts.map((other) => other.distanceTo(point))),
        ).toBeLessThan(0.01);
    },
  );
});

describe("the faces that a model leaves out", () => {
  it("cannot be seen from the floor, from above or from below a deck", () => {
    expect(allHoles(parts)).toEqual([]);
  });

  it("are gone from the ends of a bay and from under a prop", () => {
    const facing = (name: string, axis: number, sign: number, at: number) => {
      const { vertices, indices } = modelOf(name);
      let count = 0;
      for (let k = 0; k < indices.length; k += 3)
        if (
          [0, 1, 2].every((n) => {
            const corner = indices[k + n] * 8;
            return (
              Math.abs(vertices[corner + axis] - at) < 0.01 &&
              vertices[corner + 3 + axis] * sign > 0.99
            );
          })
        )
          count++;
      return count;
    };
    expect(facing("wall-plain-a", 0, 1, 32)).toBe(0);
    expect(facing("wall-plain-a", 0, -1, -32)).toBe(0);
    for (const name of ["console", "crates", "door-96-frame", "metal-clamp-1"])
      expect(facing(name, 1, -1, 0), name).toBe(0);
  });
});

describe("a deck edge", () => {
  it("goes on under the skirt, in front of the ground there", () => {
    // The ground is at its lowest from 26 outside the line on.
    const names = INDOOR_PIECES.map(({ name }) => name).filter((name) =>
      /^edge-(?!tower$)/.test(name),
    );
    expect(names.length).toBeGreaterThan(20);
    for (const name of names) {
      const { vertices } = modelOf(name);
      const forward = indoorPiece(name).forward ?? 0;
      let out = 0;
      for (let k = 0; k < vertices.length; k += 8)
        if (vertices[k + 1] < -90) out = Math.min(out, vertices[k + 2]);
      expect(out + forward, name).toBeLessThan(-30);
    }
  });
});

describe("the floor pieces", () => {
  const FLOOR = INDOOR_PIECES.filter(({ category }) => category === "Floor");

  it.each([0, 45])(
    "are at most 1 high where units walk, turned by %i",
    (rot) => {
      for (const { name } of FLOOR) {
        // It hangs in a shaft, where nobody walks.
        if (name === "core") continue;
        const [itself, ...blocks] = placedPiece(name, { x: 512, z: 512 }, rot);
        const turn = new THREE.Matrix4()
          .makeRotationY((itself.rot * Math.PI) / 180)
          .setPosition(itself.x, 0, itself.z);
        const boxes = blocks.map((block) => {
          const [across, deep] = block.name.match(/\d+/g)?.map(Number) ?? [];
          const isAcross = block.rot % 180 === 0;
          return {
            ...block,
            wide: (isAcross ? across : deep) * 8,
            long: (isAcross ? deep : across) * 8,
          };
        });
        const { vertices } = modelOf(name);
        const at = new THREE.Vector3();
        for (let k = 0; k < vertices.length; k += 8) {
          at.fromArray(vertices, k).applyMatrix4(turn);
          if (at.y <= 1.01) continue;
          // In a square that blocks. Turned, the vessel has squares only round it.
          const reach = name === "containment" ? [1, 1.25, 1.5, 2, 3] : [1];
          const isIn = reach.some((far) =>
            boxes.some(
              ({ x, z, wide, long }) =>
                Math.abs((at.x - 512) * far - (x - 512)) <= wide + 12 &&
                Math.abs((at.z - 512) * far - (z - 512)) <= long + 12,
            ),
          );
          expect(isIn, `${name} at ${at.toArray().map(Math.round)}`).toBe(true);
        }
      }
    },
  );

  it("have a set piece for each style", () => {
    const styles = ["military", "flagship", "research", "dim"];
    const sets = FLOOR.filter(({ label }) => label.startsWith("Set piece"));
    expect(
      styles.filter((style) => sets.some(({ tags }) => tags.includes(style))),
    ).toEqual(styles);
  });
});

describe("what a prop blocks", () => {
  const PROPS = INDOOR_PIECES.filter(
    ({ category, blocks }) => category === "Prop" && blocks,
  );
  const SIZE = 16;

  it.each([0, 45, 90])("is what one sees of it, turned by %i", (rot) => {
    for (const piece of PROPS) {
      const [itself, ...blocks] = placedPiece(piece.name, { x: 0, z: 0 }, rot);
      const turn = new THREE.Matrix4().makeRotationY((rot * Math.PI) / 180);
      const own = ownFootprint(piece);
      const boxes = blocks.map(({ name, x, z, rot: way }) => {
        const [a, b] = name.match(/\d+/g)?.map(Number) ?? [];
        return { x, z, size: way % 180 === 0 ? [a, b] : [b, a] };
      });
      if (own && !itself.name.endsWith("_slanted"))
        boxes.push({
          ...{ x: 0, z: 0 },
          size: rot === 90 ? [own[1], own[0]] : own,
        });
      const { vertices } = modelOf(piece.name);
      const seen: THREE.Vector3[] = [];
      for (let k = 0; k < vertices.length; k += 8) {
        const at = new THREE.Vector3().fromArray(vertices, k);
        // Units walk under what is higher, such as the beam of a crane.
        if (at.y < 33) seen.push(at.applyMatrix4(turn));
      }
      const beside = (at: THREE.Vector3, less: number) =>
        Math.min(
          ...boxes.map(({ x, z, size: [a, b] }) =>
            Math.max(
              Math.abs(at.x - x) - (a * SIZE) / 2,
              Math.abs(at.z - z) - (b * SIZE) / 2,
            ),
          ),
        ) - less;
      // A corner of a fallen plate may stick out by a step, and no solid body does.
      const most = piece.tags.includes("wreckage") ? 24 : 12;
      for (const at of seen)
        expect(beside(at, most), `${piece.name} sticks out`).toBeLessThan(0);
      const reach = (axis: "x" | "z", sign: number) =>
        Math.max(...seen.map((at) => at[axis] * sign));
      for (const { x, z, size } of boxes)
        for (const [axis, at, wide] of [
          ["x", x, size[0]],
          ["z", z, size[1]],
        ] as const)
          for (const sign of [-1, 1])
            expect(
              at * sign + (wide * SIZE) / 2 - reach(axis, sign),
              `${piece.name} blocks where nothing is`,
            ).toBeLessThan(12);
    }
  });
});

describe("the outside of a base on land", () => {
  it("leaves room for units that walk beside it", () => {
    const names = INDOOR_PIECES.map(({ name }) => name);
    for (const name of names) {
      if (!/^rampart-(?!corner-|start-|end-)/.test(name)) continue;
      const { min } = boxOf(modelOf(name));
      expect(min[2], name).toBeGreaterThanOrEqual(-25);
    }
  });
});

describe("the outside pieces of a ship", () => {
  it("stand on the solid and reach the hull", () => {
    // The solid is 48 high, and the hull goes from 57 to -70. Its edge is 24 from the origin.
    for (const name of ["engine", "fin", "fin-r"]) {
      const { min, max } = boxOf(modelOf(name));
      expect(min[0], name).toBeGreaterThanOrEqual(24);
      expect(min[0], name).toBeLessThan(24 + 26);
      expect(max[1], name).toBeLessThan(70);
      expect(defs[featureName(name)].collisionvolumescales).toEqual([2, 2, 2]);
    }
  });
});

describe("the parts of a door", () => {
  const boxed = (name: string) => boxOf(modelOf(name));

  it("leave its way free when it is open or broken, less 8 at each side", () => {
    for (const width of DOOR_WIDTHS)
      for (const [part, less] of [
        ["frame", 6],
        ["broken", 8],
      ] as const) {
        const { vertices } = modelOf(`door-${width}-${part}`);
        for (let k = 0; k < vertices.length; k += 8)
          // What lies on the floor is walked over.
          if (vertices[k + 1] > 2)
            expect(Math.abs(vertices[k]), `${width} ${part}`).toBeGreaterThan(
              width / 2 - less,
            );
      }
  });

  it("have a leaf that hides its ground, and goes into the floor with 56", () => {
    for (const width of DOOR_WIDTHS) {
      const { min, max } = boxed(`door-${width}-leaf`);
      expect([min[0], max[0]], `${width}`).toEqual([-width / 2, width / 2]);
      expect(max[1]).toBeGreaterThan(48);
      expect(max[1]).toBeLessThanOrEqual(54);
      expect(min[2]).toBeLessThanOrEqual(-32 - 20);
      expect(max[2]).toBeGreaterThanOrEqual(-32 + 20);
    }
  });

  it("have the foot of a barrier that hides ground of 16", () => {
    for (const width of DOOR_WIDTHS) {
      const { min, max } = boxed(`door-${width}-bar`);
      expect([min[0], max[0]], `${width}`).toEqual([-width / 2, width / 2]);
      expect(max[1]).toBeGreaterThan(18);
      expect(max[1]).toBeLessThan(26);
      expect(min[2]).toBeLessThanOrEqual(-32 - 20);
    }
  });
});

describe("the definitions", () => {
  const of = (name: string): Definition => {
    const def = defs[name];
    if (!def) throw new Error(`no definition of ${name}`);
    return def;
  };
  const custom = (name: string) =>
    of(name).customparams as Record<string, string>;

  it("has one for each piece, each slanted one and each rectangle", () => {
    expect(Object.keys(defs)).toHaveLength(
      INDOOR_PIECES.length +
        INDOOR_PIECES.filter(hasSlanted).length +
        blockSizes().length,
    );
    for (const [name, def] of Object.entries(defs)) {
      for (const key of Object.keys(def))
        expect(key, name).toBe(key.toLowerCase());
      expect(def.upright, name).toBe(true);
      expect(def.reclaimable, name).toBe(false);
    }
  });

  it("marks what the gadget keeps, and what of it blocks", () => {
    for (const [name, def] of Object.entries(defs)) {
      const vent = name === "cbi_metal_socket_vent";
      expect(custom(name).coilbox_piece, name).toBe(vent ? undefined : "1");
      expect(custom(name).coilbox_blocks, name).toBe(
        def.blocking ? "1" : undefined,
      );
    }
    expect(of("cbi_metal_socket_vent").geothermal).toBe(true);
    expect(of("cbi_console").blocking).toBe(true);
    expect(of("cbi_console_slanted").blocking).toBe(false);
    expect(of("cbi_console_slanted").object).toBe("cbi_console.s3o");
    expect(of("cbi_door_96_frame").blocking).toBe(false);
    expect(of("cbi_block_1x3")).toMatchObject({ footprintx: 1, footprintz: 3 });
    expect(of("cbi_block_1x3")).not.toHaveProperty("object");
  });

  it("let shots through where units can stand", () => {
    // The engine asks for the box whether a feature blocks or not.
    expect(of("cbi_door_96_frame").collisionvolumescales).toEqual([2, 2, 2]);
    expect(of("cbi_door_96_frame").collisionvolumeoffsets).toEqual([
      -56, 0, -32,
    ]);
    expect(of("cbi_wall_plain_a").collisionvolumescales).toEqual([
      70, 57, 24.5,
    ]);
  });

  it("have the box that shots hit round their origin, from side to side", () => {
    // The engine takes the middle in the model the other way round, and Metal Factions takes none.
    for (const piece of INDOOR_PIECES) {
      if (!["Wall", "Deck edge", "Hull"].includes(piece.category)) continue;
      const [x] = of(featureName(piece.name))
        .collisionvolumeoffsets as number[];
      if (!piece.open) expect(Math.abs(x), piece.name).toBeLessThanOrEqual(16);
      // The cut end of a hull is as slanted as a corner.
      if (!/-corner-|^\w+-(start|end)-/.test(piece.name))
        expect(Math.abs(x), piece.name).toBeLessThanOrEqual(3.01);
    }
  });

  it("have no rectangle that sticks out of its model by more than 8", () => {
    for (const piece of INDOOR_PIECES) {
      const { min, max } = boxOf(modelOf(piece.name));
      const { along = 0, forward = 0 } = piece;
      for (const { at, size } of piece.blocks ?? [])
        for (const [k, axis] of [0, 2].entries()) {
          const middle = at[k] - (k ? forward : along);
          expect(middle - size[k] * 8, piece.name).toBeGreaterThanOrEqual(
            min[axis] - 8,
          );
          expect(middle + size[k] * 8, piece.name).toBeLessThanOrEqual(
            max[axis] + 8,
          );
        }
    }
  });
});
