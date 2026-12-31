// @vitest-environment happy-dom
import * as THREE from "three";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UnitModelResult } from "@/content/bindings";
import { MIRRORS } from "@/content/unitModel";
import { featureName, INDOOR_PIECES } from "@/lego/indoorPieces";
import type { MapScene3D } from "@/lib/mapScene";
import { box, hall } from "../../layoutRooms";
import type { RoomShape, Rooms } from "../../mapDoc";
import { roomGrid } from "../../roomGrid";
import { type RoomStyle, styleOf } from "../../roomGround";
import { SOLID_TOP } from "../../roomHeights";
import { roomPieces } from "../../roomPieces";
import { SQUARE } from "../../roomShapes";
import {
  createRoomPiecesLayer,
  type PieceModels,
  type PieceView,
} from "./roomPiecesLayer";

const SIDE = 40 * SQUARE;
const SCALE = 0.01;

function model(second?: string): UnitModelResult {
  const group = {
    ...{ positions: [0, 0, 0, 1, 0, 0, 1, 1, 0], indices: [0, 1, 2] },
    ...{ normals: [0, 0, 1, 0, 0, 1, 0, 0, 1], uvs: [0, 0, 1, 0, 1, 1] },
  };
  const root = { name: "a", offset: [0, 0, 0], groups: [group], children: [] };
  return {
    ...{ format: "s3o", path: "a.s3o", radius: 0, height: 0, mid: [0, 0, 0] },
    root,
    ...{ textures: [], paletteFaces: 0, errors: [] },
    ...(second && {
      textures: [{ name: "a", file: "a.dds" }],
      texture2: { name: "b", file: "b.dds" },
      root: { ...root, groups: [{ ...group, texture: "a" }] },
    }),
  } as unknown as UnitModelResult;
}
const modelsOf = (second?: string): PieceModels =>
  new Map(INDOOR_PIECES.map(({ name }) => [featureName(name), model(second)]));

function viewOf(shapes: RoomShape[], style: RoomStyle = "military"): PieceView {
  const rooms: Rooms = { height: 64, shapes, style };
  const grid = roomGrid(rooms, { width: SIDE, height: SIDE });
  return {
    ...{ grid, height: 64, style: styleOf(rooms) },
    ...roomPieces(grid, rooms),
    ...{ shapes, bottom: 16, below: "haze" },
  };
}
const A = box("a", [2, 2, 8, 8], { border: SQUARE });
const B = box("b", [14, 2, 34, 30], { border: SQUARE });

let scene: THREE.Scene;
let layer: ReturnType<typeof createRoomPiecesLayer>;
const render = vi.fn();
const root = () => scene.getObjectByName("map-room-pieces") as THREE.Group;
const floor = () => scene.getObjectByName("map-room-floors") as THREE.Mesh;
const copies = () =>
  root().children.filter((one) => one instanceof THREE.InstancedMesh);
const drawn = () => copies().reduce((sum, { count }) => sum + count, 0);
/** The highest and the lowest floor, and the corners of all of it. */
function heights() {
  const at = floor().geometry.getAttribute("position");
  if (!at) return [];
  const all = Array.from({ length: at.count }, (_, n) => at.getY(n));
  return [...new Set(all)].toSorted((a, b) => a - b);
}

beforeEach(() => {
  render.mockClear();
  scene = new THREE.Scene();
  const handle = { scene, scale: SCALE, render } as unknown as MapScene3D;
  layer = createRoomPiecesLayer({
    ...{ handle, worldWidth: SIDE, worldHeight: SIDE },
  });
  layer.setModels(modelsOf());
});

describe("the pieces of rooms on the view", () => {
  it("are each drawn once, at the height of the floors", () => {
    const view = viewOf([A]);
    layer.draw(view);
    expect(drawn()).toBe(view.pieces.length);
    const [mesh] = copies();
    const at = new THREE.Matrix4();
    mesh.getMatrixAt(0, at);
    expect(new THREE.Vector3().setFromMatrixPosition(at).y).toBe(65);
    expect(root().position.x).toBeCloseTo((-SIDE / 2) * SCALE);
  });

  it("keep their meshes through a change, and get more room when they need it", () => {
    layer.draw(viewOf([A]));
    const before = new Set(copies());
    layer.draw(viewOf([{ ...A, border: 2 * SQUARE } as RoomShape]));
    expect(copies().filter((one) => before.has(one))).toHaveLength(before.size);
    const large = viewOf([A, B]);
    layer.draw(large);
    expect(drawn()).toBe(large.pieces.length);
    expect(Math.max(...copies().map(({ count }) => count))).toBeGreaterThan(16);
    layer.draw(viewOf([A]));
    expect(drawn()).toBe(viewOf([A]).pieces.length);
  });

  it("are gone with nothing to draw, and with their layer", () => {
    layer.draw(viewOf([A]));
    layer.draw(null);
    expect(drawn()).toBe(0);
    expect(heights()).toEqual([]);
    layer.dispose();
    expect(scene.children).toEqual([]);
  });

  it("come with their models, when those are read later", () => {
    layer.setModels(new Map());
    const view = viewOf([A]);
    layer.draw(view);
    expect(drawn()).toBe(0);
    layer.setModels(modelsOf());
    expect(drawn()).toBe(view.pieces.length);
  });

  it("are lit as the chosen game does, with no more to draw", () => {
    layer.setModels(modelsOf("s3o"));
    layer.draw(viewOf([A, B]));
    const before = copies();
    const materials = () => new Set(copies().map(({ material }) => material));
    const count = { drawn: drawn(), materials: materials().size };
    const mirrored = () =>
      copies().filter(
        ({ material }) => (material as THREE.Material).userData[MIRRORS],
      ).length;
    expect(mirrored()).toBe(0);
    const models = modelsOf("s3o");
    layer.setModels(models, "engine");
    expect(copies()).toHaveLength(before.length);
    expect(copies().some((one) => before.includes(one))).toBe(false);
    expect({ drawn: drawn(), materials: materials().size }).toEqual(count);
    expect(mirrored()).toBe(before.length);
    // The same again builds nothing.
    const engine = copies();
    layer.setModels(models, "engine");
    expect(copies()).toEqual(engine);
  });

  it("of a room in hand are hidden, and come back in the picture after", async () => {
    const view = viewOf([A, { ...B, border: 4 * SQUARE } as RoomShape]);
    // What is on the roof goes along.
    expect(
      view.pieces.some(({ as, shape }) => as === "roof" && shape === "b"),
    ).toBe(true);
    layer.draw(view);
    layer.hide(new Set(["b"]));
    const others = view.pieces.filter(({ shape }) => shape !== "b");
    expect(drawn()).toBe(others.length);
    // The list from before the drop does not come back for a moment.
    render.mockClear();
    layer.hide(null);
    expect(render).not.toHaveBeenCalled();
    expect(drawn()).toBe(others.length);
    await vi.waitFor(() => expect(drawn()).toBe(view.pieces.length));
  });

  it("leave a face of the solid where a bay was taken away", () => {
    const count = () => floor().geometry.index?.count ?? 0;
    layer.draw(viewOf([A]));
    const before = count();
    const bays = [{ from: "c1", at: 4, piece: "none" }];
    layer.draw(viewOf([{ ...A, bays } as RoomShape]));
    expect(count()).toBe(before + 6);
  });

  it("stand on plain floors, with solid over them", () => {
    layer.draw(
      viewOf([
        A,
        hall("h", [
          [5, 5],
          [5, 20],
        ]),
      ]),
    );
    expect(heights()).toEqual([65, 64 + SOLID_TOP]);
    const tints = floor().geometry.getAttribute("color");
    const seen = new Set(
      Array.from({ length: tints.count }, (_, n) => tints.getX(n).toFixed(3)),
    );
    // A light floor, the dark one of the hall, and solid.
    expect(seen.size).toBe(3);
  });
});
