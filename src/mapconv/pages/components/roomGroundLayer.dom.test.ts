// @vitest-environment happy-dom
import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import { box, DROP_ALL } from "../../layoutRooms";
import type { RoomShape } from "../../mapDoc";
import { roomGrid } from "../../roomGrid";
import type { Below } from "../../roomGround";
import {
  dropBottom,
  groundWithRooms,
  lowestOf,
  OVER,
  SOLID_TOP,
} from "../../roomHeights";
import { SQUARE } from "../../roomShapes";
import {
  createRoomGroundLayer,
  type GroundView,
  type RoomPictures,
  roomCut,
} from "./roomGroundLayer";
import { createRoomPiecesLayer } from "./roomPiecesLayer";

const SQUARES = 16;
const SIDE = SQUARES * SQUARE;
const [FLOORS, BOTTOM, LAND] = [400, 20, 350];

function viewOf(shapes: RoomShape[], below: Below = "haze"): GroundView {
  const grid = roomGrid({ shapes }, { width: SIDE, height: SIDE });
  return {
    ...{ grid, shapes, below, style: "military" },
    ...{ height: FLOORS, bottom: BOTTOM },
  };
}
const A = box("a", [2, 2, 6, 6]);
const B = box("b", [9, 9, 13, 13]);
const DROP = DROP_ALL(SQUARES, SQUARES);

const picturesOf = (
  view: GroundView,
  lower: RoomPictures["lower"] = [],
): RoomPictures => ({
  ...{ view, lower },
  ...{ colour: new THREE.Texture(), light: null },
  ...{ surface: new THREE.Texture(), relief: new THREE.Texture() },
});
const layerOf = (landAt?: () => number) =>
  createRoomGroundLayer({ worldWidth: SIDE, worldHeight: SIDE, landAt });

/** The faces of the ground, by the middle of each. */
function facesOf({ geometry }: THREE.Mesh) {
  const [at, normal, has] = ["position", "normal", "hasPicture"].map((name) =>
    geometry.getAttribute(name),
  );
  const { array } = geometry.index as THREE.BufferAttribute;
  return Array.from({ length: array.length / 3 }, (_, n) => {
    const three = [0, 1, 2].map((k) => array[n * 3 + k]);
    const mean = (of: (k: number) => number) =>
      three.reduce((sum, k) => sum + of(k), 0) / 3;
    return {
      ...{ x: mean((k) => at.getX(k)), z: mean((k) => at.getZ(k)) },
      low: Math.min(...three.map((k) => at.getY(k))),
      high: Math.max(...three.map((k) => at.getY(k))),
      isFlat: normal.getY(three[0]) === 1,
      hasPicture: three.every((k) => has.getX(k) > 0),
    };
  });
}
const isIn = ({ x, z }: { x: number; z: number }, side: number[]) =>
  x > side[0] * SQUARE &&
  z > side[1] * SQUARE &&
  x < side[2] * SQUARE &&
  z < side[3] * SQUARE;

describe("the ground of rooms", () => {
  it("has its pictures but where a shape has changed", () => {
    const layer = layerOf();
    const before = viewOf([A, B]);
    layer.draw(before, null);
    expect(facesOf(layer.mesh).some((one) => one.hasPicture)).toBe(false);
    layer.setPictures(picturesOf(before));
    expect(facesOf(layer.mesh).every((one) => one.hasPicture)).toBe(true);

    const wider = box("b", [9, 9, 14, 13]);
    layer.draw(viewOf([A, wider]), null);
    const faces = facesOf(layer.mesh);
    const ofA = faces.filter((one) => isIn(one, [2, 2, 6, 6]));
    expect(ofA.length).toBeGreaterThan(0);
    expect(ofA.every((one) => one.hasPicture)).toBe(true);
    const others = faces.filter((one) => !isIn(one, [2, 2, 6, 6]));
    expect(others.some((one) => one.hasPicture)).toBe(false);
  });

  it("keeps its pictures through a change that leaves a shape where it is", () => {
    const layer = layerOf();
    layer.setPictures(picturesOf(viewOf([A, B])));
    layer.draw({ ...viewOf([{ ...A, use: "lab" }, B]), style: "dim" }, null);
    expect(facesOf(layer.mesh).every((one) => one.hasPicture)).toBe(true);
  });

  it("has its pictures in a file with two shapes of one id", () => {
    const layer = layerOf();
    const view = viewOf([A, { ...B, id: "a" }]);
    layer.setPictures(picturesOf(view));
    layer.draw(view, null);
    expect(facesOf(layer.mesh).every((one) => one.hasPicture)).toBe(true);
  });

  it("has the bottom of a drop, and a side from the floors down to it", () => {
    const layer = layerOf(() => LAND);
    layer.draw(viewOf([DROP, A]), null);
    const faces = facesOf(layer.mesh);
    const levels = new Set(faces.filter((one) => one.isFlat).map((f) => f.low));
    expect([...levels].toSorted((a, b) => a - b)).toEqual([
      BOTTOM,
      FLOORS + OVER,
    ]);
    const sides = faces.filter((one) => !one.isFlat);
    // Two faces for each of 16 squares round the deck. The map has no other side.
    expect(sides).toHaveLength(32);
    for (const one of sides)
      expect([one.low, one.high]).toEqual([BOTTOM, FLOORS + OVER]);
  });

  it("has the lower decks, with a slope from each to the bottom of the drop", () => {
    const layer = layerOf();
    const view = viewOf([DROP, A], "decks");
    // Four squares wide, with its corners cut.
    const outline = [
      ...([
        [9, 10],
        [10, 9],
        [12, 9],
        [13, 10],
      ] as const),
      ...([
        [13, 12],
        [12, 13],
        [10, 13],
        [9, 12],
      ] as const),
    ].map(([x, z]): [number, number] => [x * SQUARE, z * SQUARE]);
    layer.setPictures(picturesOf(view, [{ outline, height: 210 }]));
    layer.draw(view, null);
    const up = new THREE.Vector3();
    const facesIn = () => facesOf(layer.mesh);
    const top = facesIn().filter((one) => one.isFlat && one.low === 210);
    expect(top).toHaveLength(6);
    const slope = facesIn().filter(
      (one) => !one.isFlat && isIn(one, [7, 7, 15, 15]),
    );
    expect(slope.length).toBeGreaterThanOrEqual(8 * 2 * 4 - 16);
    expect(Math.min(...slope.map((one) => one.low))).toBe(BOTTOM);
    expect(slope.every((one) => one.high <= 210 && one.hasPicture)).toBe(true);
    // All of it looks up or out, and none of it is inside out.
    const { geometry } = layer.mesh;
    const at = geometry.getAttribute("position");
    const { array } = geometry.index as THREE.BufferAttribute;
    const corner = (n: number) =>
      new THREE.Vector3().fromBufferAttribute(at, array[n]);
    for (let n = 0; n < array.length; n += 3) {
      const [a, b, c] = [corner(n), corner(n + 1), corner(n + 2)];
      if (Math.max(a.y, b.y, c.y) > 210 || Math.min(a.x, b.x) < 8 * SQUARE)
        continue;
      up.crossVectors(b.sub(a), c.sub(a));
      expect(up.y).toBeGreaterThanOrEqual(0);
    }

    // One close to the end of the map does not reach over it.
    const moved = outline.map(([x, z]): [number, number] => [
      x + 2 * SQUARE,
      z,
    ]);
    layer.setPictures(picturesOf(view, [{ outline: moved, height: 210 }]));
    const places = layer.mesh.geometry.getAttribute("position");
    const xs = Array.from({ length: places.count }, (_, n) => places.getX(n));
    expect(Math.max(...xs)).toBe(SIDE);
    layer.setPictures(picturesOf(view, [{ outline, height: 210 }]));

    // None where a room is now, or where the author picked another below.
    layer.draw(viewOf([DROP, A, B], "decks"), null);
    expect(facesIn().some((one) => one.low === 210)).toBe(false);
    layer.draw({ ...view, below: "haze" }, null);
    expect(facesIn().some((one) => one.low === 210)).toBe(false);
  });

  it("leaves space open until the pictures say what one sees there", () => {
    const layer = layerOf();
    const view = viewOf([DROP, A], "space");
    layer.draw(view, null);
    expect(facesOf(layer.mesh).some((one) => one.low === BOTTOM)).toBe(false);
    layer.setPictures(picturesOf(view));
    expect(facesOf(layer.mesh).some((one) => one.low === BOTTOM)).toBe(true);
  });

  it("has no ground of its own in a drop to the land", () => {
    const layer = layerOf(() => LAND);
    layer.draw(viewOf([DROP, A], "land"), null);
    const faces = facesOf(layer.mesh);
    expect(faces.filter((one) => one.isFlat && one.low === BOTTOM)).toEqual([]);
    expect(faces.some((one) => !one.isFlat && one.low === BOTTOM)).toBe(true);
  });

  it("has no light of the floor on the side under a deck over the land", () => {
    const layer = layerOf(() => LAND);
    const view = viewOf([DROP, A], "land");
    layer.setPictures(picturesOf(view));
    layer.draw(view, null);
    const faces = facesOf(layer.mesh);
    expect(faces.some((one) => one.isFlat && one.hasPicture)).toBe(true);
    const sides = faces.filter((one) => !one.isFlat);
    expect(sides.length).toBeGreaterThan(0);
    expect(sides.some((one) => one.hasPicture)).toBe(false);
  });

  it("has a side between the floors and the land, up or down", () => {
    for (const land of [LAND, 600]) {
      const layer = layerOf(() => land);
      layer.draw(viewOf([A]), null);
      const sides = facesOf(layer.mesh).filter((one) => !one.isFlat);
      const ends = [land, FLOORS + OVER].toSorted((a, b) => a - b);
      expect(sides.length).toBeGreaterThan(0);
      for (const one of sides) expect([one.low, one.high]).toEqual(ends);
    }
    const layer = layerOf();
    layer.draw(viewOf([A]), null);
    expect(facesOf(layer.mesh).every((one) => one.isFlat)).toBe(true);
  });
});

describe("the land under rooms", () => {
  /** How much of the squares goes, by its value. */
  const cutOf = (view: GroundView) => {
    const { data } = roomCut(view).mask.image;
    return Object.fromEntries(
      [0, 128, 255].map((one) => [
        one,
        Array.from(data as Uint8Array).filter((at) => at === one).length / 4,
      ]),
    );
  };
  const all = SQUARES * SQUARES;

  it("goes under floors and drops, and stays beside them", () => {
    expect(cutOf(viewOf([A]))).toEqual({ 0: all - 16, 128: 0, 255: 16 });
    expect(cutOf(viewOf([DROP, A]))).toEqual({ 0: 0, 128: 0, 255: all });
  });

  it("goes down in a drop to the land", () => {
    const view = viewOf([DROP, A], "land");
    expect(cutOf(view)).toEqual({ 0: 0, 128: all - 16, 255: 16 });
  });

  it("is taken away with the rooms, and without those in hand", () => {
    const cuts: number[] = [];
    let last: Uint8Array | null = null;
    const handle = {
      ...{ scene: new THREE.Scene(), scale: 1, render: vi.fn() },
      cutLand: ({ mask }: ReturnType<typeof roomCut>) => {
        last = mask.image.data as Uint8Array;
        cuts.push(1);
        return () => cuts.pop();
      },
    } as unknown as MapScene3D;
    const layer = createRoomPiecesLayer({
      ...{ handle, worldWidth: SIDE, worldHeight: SIDE },
    });
    const gone = () => Array.from(last ?? []).filter((one) => one === 255);
    const piece = { pieces: [], noBays: [] };
    layer.draw({ ...viewOf([A, B]), ...piece });
    expect(gone()).toHaveLength(2 * 16 * 4);
    layer.hide(new Set(["b"]), viewOf([A]));
    expect(gone()).toHaveLength(16 * 4);
    expect(cuts).toHaveLength(1);
    layer.draw(null);
    layer.hide(null);
    layer.dispose();
    expect(cuts).toHaveLength(0);
  });
});

describe("the height of the ground with rooms", () => {
  const solid = box("s", [2, 2, 6, 6], { is: "solid" });
  const at = (column: number, row: number) => ({
    ...{ x: (column + 0.5) * SQUARE, z: (row + 0.3) * SQUARE },
  });

  it("is that of the floor, the solid, the bottom of a drop or the land", () => {
    const drop = box("d", [0, 0, 8, 8], { is: "drop" });
    const heightAt = groundWithRooms(viewOf([drop, solid, B]), () => LAND, 5);
    expect(heightAt(at(10, 10))).toBe(FLOORS + OVER + 5);
    expect(heightAt(at(3, 3))).toBe(FLOORS + SOLID_TOP + 5);
    expect(heightAt(at(0, 0))).toBe(BOTTOM + 5);
    expect(heightAt(at(15, 0))).toBe(LAND);
    const over = groundWithRooms(viewOf([drop], "land"), () => LAND, 5);
    expect(over(at(0, 0))).toBe(BOTTOM);
  });

  it("has the bottom where Compile has it", () => {
    const { grid } = viewOf([DROP, A]);
    expect(dropBottom(grid, 400, -30)).toBe(20);
    expect(dropBottom(grid, 400, 150)).toBe(150);
    // The bots of a game must not walk up it.
    expect(dropBottom(grid, 400, 390)).toBe(352);
    expect(dropBottom(viewOf([DROP]).grid, 400, 390)).toBe(390);
    const field = { width: 2, height: 1, samples: new Float32Array([0.5, 1]) };
    const size = { worldWidth: 8, worldHeight: 8 };
    expect(lowestOf({ field, minHeight: 100, maxHeight: 200, ...size })).toBe(
      150,
    );
  });
});
