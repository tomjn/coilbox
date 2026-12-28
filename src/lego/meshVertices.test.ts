import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { nearestCorner } from "./meshVertices";
import { getMeshGeometry, type RawGeometry } from "./rawGeometry";

const FACE = { a: 0, b: 1, c: 2 };

/** Three corners, at the origin, four along x and four along z. */
const ORDINARY = new THREE.BufferGeometry().setAttribute(
  "position",
  new THREE.Float32BufferAttribute([0, 0, 0, 4, 0, 0, 0, 0, 4], 3),
);

/** The same three as an imported mesh holds them: x, y, z, a normal and a uv. */
const INTERLEAVED = getMeshGeometry(
  {
    vertices: new Float32Array([
      0, 0, 0, 0, 1, 0, 0, 0, 4, 0, 0, 0, 1, 0, 1, 0, 0, 0, 4, 0, 1, 0, 0, 1,
    ]),
    indices: new Uint32Array([0, 1, 2]),
    byId: new Map([
      [
        "tri",
        {
          vFirst: 0,
          vCount: 3,
          iFirst: 0,
          iCount: 3,
          bbox: { min: [0, 0, 0], max: [4, 0, 4] },
        },
      ],
    ]),
  } as unknown as RawGeometry,
  "tri",
) as THREE.BufferGeometry;

describe.each([
  ["an ordinary attribute", ORDINARY],
  ["an interleaved attribute", INTERLEAVED],
])("nearestCorner on %s", (_, geometry) => {
  it.each([
    [new THREE.Vector3(1, 0, 1), [0, 0, 0]],
    [new THREE.Vector3(3, 0, 0.5), [4, 0, 0]],
    [new THREE.Vector3(0.5, 0, 3), [0, 0, 4]],
  ])("gives the corner nearest to %o", (point, corner) => {
    expect(nearestCorner(geometry, FACE, point)).toEqual(corner);
  });
});
