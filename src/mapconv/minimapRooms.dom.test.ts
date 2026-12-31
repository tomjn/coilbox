// @vitest-environment happy-dom
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UnitModelResult } from "@/content/bindings";
import { featureName, INDOOR_PIECES } from "@/lego/indoorPieces";
import type { MapFeatureSet } from "@/lib/mapFeatures/featuresLayer";
import type { MapScene3D } from "@/lib/mapScene";
import { box, hall } from "./layoutRooms";
import type { RoomShape } from "./mapDoc";
import { type MinimapRooms, makeMinimap } from "./minimapRender";
import type { PieceView } from "./pages/components/roomPiecesLayer";
import { roomGrid } from "./roomGrid";
import { roomPieces } from "./roomPieces";
import { SQUARE } from "./roomShapes";

const SIDE = 40 * SQUARE;
const SCALE = 0.01;
/** The land is higher than the floors all over. */
const LAND = 300;
const FLOORS = 64;

const MODEL = {
  ...{ format: "s3o", path: "a.s3o", radius: 0, height: 0, mid: [0, 0, 0] },
  root: {
    ...{ name: "a", offset: [0, 0, 0], children: [] },
    groups: [
      {
        ...{ positions: [0, 0, 0, 1, 0, 0, 1, 1, 0], indices: [0, 1, 2] },
        ...{ normals: [0, 0, 1, 0, 0, 1, 0, 0, 1], uvs: [0, 0, 1, 0, 1, 1] },
      },
    ],
  },
  ...{ textures: [], paletteFaces: 0, errors: [] },
} as unknown as UnitModelResult;

const SHAPES: RoomShape[] = [
  box("a", [2, 14, 20, 32], { border: 4 * SQUARE }),
  hall(
    "h",
    [
      [11, 2],
      [11, 14],
    ],
    { doors: [{ id: "d", from: "c1", at: 5, width: 96, state: "shut" }] },
  ),
];

function roomsOf(withFeatures: boolean): MinimapRooms {
  const rooms = { height: FLOORS, shapes: SHAPES };
  const grid = roomGrid(rooms, { width: SIDE, height: SIDE });
  const view: PieceView = {
    ...{ grid, height: FLOORS, style: "military", shapes: SHAPES },
    ...{ bottom: 16, below: "haze" },
    ...roomPieces(grid, rooms),
    spots: [{ piece: "crates", x: 640, z: 640, rot: 0 } as never],
  };
  const models = new Map(
    INDOOR_PIECES.map(({ name }) => [featureName(name), MODEL]),
  );
  return { view, models, withFeatures, pictures: null };
}

/** A rock on the floor and one on the land. */
const ROCKS = {
  placed: [
    { type: "rock", x: 10 * SQUARE, z: 24 * SQUARE, rotation: 0 },
    { type: "rock", x: 38 * SQUARE, z: 38 * SQUARE, rotation: 0 },
  ],
  types: new Map([["rock", { name: "rock", object: "rock.s3o" }]]),
  models: new Map([["rock.s3o", MODEL]]),
} as unknown as MapFeatureSet;

let scene: THREE.Scene;
let handle: MapScene3D;
/** What the picture has of each layer: its copies, and how high they are in elmos. */
let drawn: Record<string, { count: number; low: number }>;
const draw = vi.fn();
const onScreen = vi.fn();

function look() {
  drawn = {};
  scene.updateMatrixWorld(true);
  for (const root of scene.children) {
    if (!root.visible) continue;
    let [count, low] = [0, Number.POSITIVE_INFINITY];
    const at = new THREE.Vector3();
    const each = new THREE.Matrix4();
    root.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      const copies = node instanceof THREE.InstancedMesh ? node.count : 1;
      count += copies;
      for (let n = 0; n < copies; n++) {
        if (node instanceof THREE.InstancedMesh) node.getMatrixAt(n, each);
        else each.identity();
        at.setFromMatrixPosition(each.premultiply(node.matrixWorld));
        if (node.name !== "map-room-floors") low = Math.min(low, at.y / SCALE);
      }
    });
    drawn[root.name] = { count, low };
  }
}

beforeEach(() => {
  draw.mockReset().mockImplementation(look);
  onScreen.mockReset();
  scene = new THREE.Scene();
  const terrain = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshStandardMaterial({ wireframe: true }),
  );
  terrain.name = "terrain";
  const tool = new THREE.Group();
  tool.name = "map-rooms";
  scene.add(terrain, tool);
  scene.background = new THREE.Color("red");
  scene.fog = new THREE.Fog("red");
  handle = {
    ...{ scene, terrain, scale: SCALE, render: onScreen },
    ...{ planeWidth: SIDE * SCALE, planeDepth: SIDE * SCALE },
    ground: {
      field: { width: 2, height: 2, samples: new Float32Array(4).fill(1) },
      ...{ minHeight: 0, maxHeight: LAND, worldWidth: SIDE, worldHeight: SIDE },
    },
    renderer: {
      ...{ getRenderTarget: () => null, setRenderTarget: vi.fn() },
      ...{ render: draw, readRenderTargetPixels: vi.fn() },
    },
  } as unknown as MapScene3D;
  vi.stubGlobal("ImageData", class {});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    putImageData: vi.fn(),
  } as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) =>
    done(new Blob(["png"])),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const make = (withFeatures: boolean, features: MapFeatureSet | null = null) =>
  makeMinimap(handle, roomsOf(withFeatures), features, () => true);

describe("the minimap of a map with rooms", () => {
  it("has the floors, the walls and the doors, over the land and without the Rooms tool", async () => {
    expect(await make(false)).toBeInstanceOf(Uint8Array);
    const { pieces } = roomsOf(false).view;
    const walls = pieces.filter(({ as }) => as !== "roof");
    expect(walls.length).toBeLessThan(pieces.length);
    expect(Object.keys(drawn)).toEqual([
      ...["terrain", "map-room-pieces", "minimap-doors"],
    ]);
    // The floors are one mesh.
    expect(drawn["map-room-pieces"].count).toBe(walls.length + 1);
    expect(drawn["map-room-pieces"].low).toBeGreaterThan(LAND);
    expect(drawn["minimap-doors"].count).toBe(3);
  });

  it.each([
    ["military", "#e2a616"],
    ["dim", "#e8b320"],
  ] as const)(
    "has the stripes of a door in %s on a dark ground that shows round them",
    async (style, colour) => {
      let doors: { colour: string; from: number; to: number; high: number }[] =
        [];
      draw.mockImplementation(() => {
        const root = scene.getObjectByName("minimap-doors");
        // The hall goes south, so the parts of its door lie from north to south.
        doors = ((root?.children ?? []) as THREE.Mesh[]).map((mesh) => ({
          colour: `#${(mesh.material as THREE.MeshBasicMaterial).color.getHexString()}`,
          from: mesh.position.z - mesh.scale.z / 2,
          to: mesh.position.z + mesh.scale.z / 2,
          high: mesh.position.y,
        }));
      });
      const rooms = roomsOf(false);
      const view = { ...rooms.view, style };
      await makeMinimap(handle, { ...rooms, view }, null, () => true);
      const [ground, ...stripes] = doors;
      expect(ground.colour).toBe("#101010");
      expect(stripes.map((one) => one.colour)).toEqual([colour, colour]);
      const [north, south] = stripes.sort((a, b) => a.from - b.from);
      const one = SIDE / 256;
      expect(north.to - north.from).toBeCloseTo(one);
      // The strips of the frame are 20 elmos from its middle.
      expect(south.from - north.to).toBeCloseTo(40);
      expect(north.from - ground.from).toBeCloseTo(0.75 * one);
      expect(ground.to - south.to).toBeCloseTo(0.75 * one);
      expect(north.high).toBeGreaterThan(ground.high);
    },
  );

  it("has what stands on the solid and round metal spots with the features", async () => {
    await make(true);
    const { pieces } = roomsOf(true).view;
    expect(drawn["map-room-pieces"].count).toBe(pieces.length + 1 + 1);
  });

  it("stands the features in a room on its floor", async () => {
    await make(true, ROCKS);
    expect(drawn["map-features"].count).toBe(2);
    expect(drawn["map-features"].low).toBeCloseTo(LAND);
    const { placed } = ROCKS;
    await make(true, { ...ROCKS, placed: placed.slice(0, 1) });
    expect(drawn["map-features"].low).toBeCloseTo(SIDE + FLOORS + 1);
  });

  it.each(["made", "failed"])(
    "takes the land under the rooms away only while the picture is drawn, when it is %s",
    async (how) => {
      let isCut = false;
      const seen: boolean[] = [];
      handle.cutLand = () => {
        isCut = true;
        return () => {
          isCut = false;
        };
      };
      draw.mockImplementation(() => {
        seen.push(isCut);
        if (how === "failed") throw new Error("no context");
      });
      const made = makeMinimap(handle, roomsOf(true), null, () => true);
      expect(isCut).toBe(false);
      await made.catch(() => {});
      expect(seen).toEqual([true]);
      expect(isCut).toBe(false);
    },
  );

  it.each(["made", "failed", "left"])(
    "leaves the view as it was when it is %s",
    async (how) => {
      const state = () => ({
        children: scene.children.map((one) => [one, one.visible]),
        ...{ background: scene.background, fog: scene.fog },
        wireframe: handle.terrain?.material.wireframe,
      });
      const before = state();
      if (how === "failed")
        draw.mockImplementation(() => {
          throw new Error("no context");
        });
      const made = makeMinimap(
        ...([handle, roomsOf(true), ROCKS] as const),
        () => how !== "left",
      );
      if (how === "failed") await expect(made).rejects.toThrow("no context");
      else expect((await made) === null).toBe(how === "left");
      expect(state()).toEqual(before);
      expect(onScreen).not.toHaveBeenCalled();
    },
  );
});
