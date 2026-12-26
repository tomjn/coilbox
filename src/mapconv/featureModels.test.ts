/**
 * The models of a map's own features, whose points come as bytes (issue #6709): the view
 * draws from them what it draws from numbers in JSON.
 */
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UnitModelGroup, UnitModelResult } from "@/content/bindings";
import { buildModel, countTriangles, countVertices } from "@/content/unitModel";
import type { StoredGroup, StoredPiece } from "./bindings";
import { readCustomFeatures } from "./featureModels";

const m = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("./bindings", () => ({ mcReadCustomFeatures: m.read }));

afterEach(() => vi.unstubAllGlobals());

const TRIANGLE: UnitModelGroup = {
  positions: [0, 0.1, 0.2, 8.3, 0.4, 0.5, 0.6, 9.7, 0.8],
  normals: [0, 1, 0, 0, 0.6, 0.8, 1, 0, 0],
  uvs: [0, 0.25, 0.5, 0.75, 1, 0.1],
  indices: [0, 1, 2],
};
const SQUARE: UnitModelGroup = {
  positions: [-5, 0, 0, 5, 0, 0, 5, 8, 0, -5, 8, 0],
  normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
  uvs: [0, 0, 1, 0, 1, 1, 0, 1],
  indices: [0, 1, 2, 0, 2, 3],
};

const model = <Group>(base: Group, top: Group) => ({
  format: "s3o",
  path: "objects3d/rock.s3o",
  radius: 8,
  height: 9,
  mid: [0, 4, 0] as [number, number, number],
  root: {
    name: "base",
    offset: [1, 2, 3] as [number, number, number],
    groups: [base],
    children: [
      {
        name: "top",
        offset: [0, 10, 0] as [number, number, number],
        groups: [top],
        children: [],
      },
    ],
  },
  textures: [],
  paletteFaces: 0,
  errors: [],
});

/** Both groups in the layout that `Points` in `custom_features.rs` writes. */
function stored() {
  const parts: number[] = [];
  const places = [TRIANGLE, SQUARE].map((group): StoredGroup => {
    const at = parts.length;
    const numbers = [...group.positions, ...group.normals, ...group.uvs];
    parts.push(...new Uint8Array(new Float32Array(numbers).buffer));
    parts.push(...new Uint8Array(new Uint32Array(group.indices).buffer));
    const vertices = group.positions.length / 3;
    return { at, vertices, indices: group.indices.length };
  });
  return { places, bytes: new Uint8Array(parts) };
}

function answer(
  bytes: Uint8Array<ArrayBuffer>,
  [base, top]: StoredGroup[],
  status = 200,
) {
  const rock: { root: StoredPiece } = model(base, top);
  m.read.mockResolvedValue({
    features: [],
    models: { "rock.s3o": rock },
    points: "abc-models.bin",
    errors: [],
  });
  const fetched = vi.fn(async () => new Response(bytes, { status }));
  vi.stubGlobal("fetch", fetched);
  return fetched;
}

/** Everything about a model's shape that the view draws. */
function drawn(of: UnitModelResult) {
  const { object, box } = buildModel(of);
  const meshes: unknown[] = [];
  object.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const { attributes, index } = node.geometry as THREE.BufferGeometry;
    meshes.push({
      place: node.matrixWorld.toArray(),
      points: [...attributes.position.array],
      normals: [...attributes.normal.array],
      uvs: [...attributes.uv.array],
      triangles: [...(index?.array ?? [])],
    });
  });
  return { box, meshes };
}

describe("the models of a map's own features", () => {
  it("are drawn as they were from numbers in JSON", async () => {
    const { places, bytes } = stored();
    const fetched = answer(bytes, places);
    const read = await readCustomFeatures("/map");
    expect(read.errors).toEqual([]);
    expect(fetched).toHaveBeenCalledWith(
      expect.stringContaining("mapconvthumb/abc-models.bin"),
    );
    const now = read.models["rock.s3o"];
    expect(drawn(now)).toEqual(drawn(model(TRIANGLE, SQUARE)));
    expect(drawn(now).meshes).toHaveLength(2);
    expect(now.root && countTriangles(now.root)).toBe(3);
    expect(now.root && countVertices(now.root)).toBe(7);
  });

  it.each([
    ["more vertices than the bytes hold", { vertices: 2 ** 40 }],
    ["one index more than the bytes hold", { indices: 7 }],
    ["a place past the end", { at: 1e15 }],
    ["a place between two numbers", { at: 2 }],
    ["a negative count", { vertices: -1 }],
    ["half a vertex", { vertices: 0.5 }],
    ["no count", { indices: undefined as unknown as number }],
  ])("are an error with %s", async (_what, wrong) => {
    const { places, bytes } = stored();
    answer(bytes, [places[0], { ...places[1], ...wrong }]);
    const read = await readCustomFeatures("/map");
    expect(read.models).toEqual({});
    expect(read.errors).toHaveLength(1);
  });

  it("are an error with a file that was cut short or is gone", async () => {
    const { places, bytes } = stored();
    answer(bytes.slice(0, -4), places);
    expect((await readCustomFeatures("/map")).errors).toHaveLength(1);
    answer(bytes, places, 404);
    expect((await readCustomFeatures("/map")).errors).toHaveLength(1);
  });

  it("are asked for only when there are any", async () => {
    const { places, bytes } = stored();
    const fetched = answer(bytes, places);
    const none = { features: [], models: {}, errors: ["bad.lua"] };
    m.read.mockResolvedValue({ ...none, points: null });
    expect(await readCustomFeatures("/map")).toEqual(none);
    expect(fetched).not.toHaveBeenCalled();
  });
});
