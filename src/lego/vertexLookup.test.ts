import * as THREE from "three";
import { describe, expect, it } from "vitest";

import {
  buildVertexLookup,
  lookupOf,
  nearestVertex,
  nearestVertexPair,
  type VertexSide,
} from "./vertexLookup";

/** Numbers from a fixed seed, from -10 to 10. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return (state / 2147483647) * 20 - 10;
  };
}

function cloud(values: number[]): THREE.BufferGeometry {
  return new THREE.BufferGeometry().setAttribute(
    "position",
    new THREE.Float32BufferAttribute(values, 3),
  );
}

/** Ask the tree 500 times, and go through every vertex for the same answer. */
function agrees(toWorld: THREE.Matrix4) {
  const next = random(7);
  const geometry = cloud(Array.from({ length: 6000 }, next));
  const lookup = buildVertexLookup(geometry);
  const positions = geometry.getAttribute("position");
  const world = Array.from({ length: positions.count }, (_, i) =>
    new THREE.Vector3().fromBufferAttribute(positions, i).applyMatrix4(toWorld),
  );
  for (let ask = 0; ask < 500; ask++) {
    const point = new THREE.Vector3(next(), next(), next());
    const reach = Math.abs(next()) / 4;
    const nearest = Math.min(...world.map((v) => v.distanceTo(point)));
    const found = nearestVertex(lookup, toWorld, point, reach);
    if (nearest > reach) expect(found).toBeNull();
    else expect(found?.distance).toBeCloseTo(nearest, 6);
  }
}

function transform(scale: [number, number, number]): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(1, -2, 0.5),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0.4, 1.1, -0.7)),
    new THREE.Vector3(...scale),
  );
}

function box(owner: string, x: number): VertexSide {
  return {
    lookup: lookupOf(new THREE.BoxGeometry(2, 2, 2)),
    toWorld: new THREE.Matrix4().makeTranslation(x, 0, 0),
    owner,
  };
}

describe("nearestVertex", () => {
  it("answers as going through every vertex does", () => {
    agrees(new THREE.Matrix4());
  });

  it("measures in the world, for a mesh turned and scaled unevenly", () => {
    agrees(transform([3, 1, 0.2]));
  });

  it("measures in the world, for a mirrored mesh", () => {
    agrees(transform([-1, 1, 1]));
  });

  it("takes a vertex exactly at the reach and none just outside it", () => {
    const lookup = buildVertexLookup(cloud([2, 0, 0]));
    const at = new THREE.Vector3();
    const none = new THREE.Matrix4();
    expect(nearestVertex(lookup, none, at, 2)?.at).toEqual([2, 0, 0]);
    expect(nearestVertex(lookup, none, at, 1.999)).toBeNull();
  });

  it("leaves out a mesh scaled to nothing", () => {
    const lookup = buildVertexLookup(cloud([1, 0, 0]));
    const flat = new THREE.Matrix4().makeScale(0, 1, 1);
    expect(nearestVertex(lookup, flat, new THREE.Vector3(), 5)).toBeNull();
    const side = { lookup, toWorld: flat, owner: "flat" };
    expect(nearestVertexPair(side, [box("b", 0)], 5)).toBeNull();
    expect(nearestVertexPair(box("b", 0), [side], 5)).toBeNull();
  });
});

describe("buildVertexLookup", () => {
  it("keeps each position of a box once", () => {
    expect(buildVertexLookup(new THREE.BoxGeometry()).count).toBe(8);
  });

  it("takes only its own vertices from a shared buffer", () => {
    const second = cloud([0, 0, 0, 1, 0, 0, 5, 0, 0, 6, 0, 0]);
    second.setIndex([2, 3, 2]);
    const lookup = buildVertexLookup(second);
    expect([...lookup.positions]).toEqual([5, 0, 0, 6, 0, 0]);
  });

  it("copes with one point, one place and no triangles", () => {
    const none = new THREE.Matrix4();
    const at = new THREE.Vector3();
    expect(
      nearestVertex(buildVertexLookup(cloud([0, 0, 0])), none, at, 1),
    ).not.toBeNull();
    const stacked = cloud(Array.from({ length: 300 }, () => 1));
    expect(
      nearestVertex(buildVertexLookup(stacked), none, at, 2),
    ).not.toBeNull();
    const empty = cloud([0, 0, 0]);
    empty.setIndex([]);
    expect(nearestVertex(buildVertexLookup(empty), none, at, 1)).toBeNull();
  });

  it("is built once for a geometry", () => {
    const geometry = new THREE.BoxGeometry();
    expect(lookupOf(geometry)).toBe(lookupOf(geometry));
  });
});

describe("nearestVertexPair", () => {
  it("says how far the first mesh has to move", () => {
    const pair = nearestVertexPair(box("a", 0), [box("b", 2.5)], 1);
    expect(pair?.delta).toEqual([0.5, 0, 0]);
    expect(pair?.owner).toBe("b");
  });

  it("answers the opposite with the meshes the other way round", () => {
    const pair = nearestVertexPair(box("b", 2.5), [box("a", 0)], 1);
    expect(pair?.delta).toEqual([-0.5, 0, 0]);
  });

  it("gives the same move whichever mesh has fewer vertices", () => {
    const one: VertexSide = {
      lookup: buildVertexLookup(cloud([1.5, 1, 1])),
      toWorld: new THREE.Matrix4(),
      owner: "one",
    };
    const onto = nearestVertexPair(one, [box("a", 0)], 1);
    expect(onto?.delta).toEqual([-0.5, 0, 0]);
    const from = nearestVertexPair(box("a", 0), [one], 1);
    expect(from?.delta).toEqual([0.5, 0, 0]);
  });
});
