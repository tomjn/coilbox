/**
 * Which way the bumps of the normal map go on a model (issue #7491). Not by eye: the head of a
 * bolt stands out, so under light from above its upper half is brighter. This takes the bolts of
 * a wall and of armour from the models and the normal map that ship.
 */

import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import layout from "../../src/lego/indoor/layout.json";
import { PLACES } from "../../src/lego/indoor/sheet";
import { indoorPiece } from "../../src/lego/indoorPieces";
import { meshOf, partsById } from "./pieces";
import type { Mesh } from "./writeS3o";

const parts = partsById();

/** The pixels of a picture with three channels of 8 bits, from the top left. */
function pixelsOf(file: string) {
  const bytes = readFileSync(file);
  const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  expect([bytes[24], bytes[25], bytes[28]]).toEqual([8, 2, 0]);
  const packed: Buffer[] = [];
  for (let at = 8; at < bytes.length; ) {
    const size = bytes.readUInt32BE(at);
    if (bytes.toString("latin1", at + 4, at + 8) === "IDAT")
      packed.push(bytes.subarray(at + 8, at + 8 + size));
    at += size + 12;
  }
  const rows = inflateSync(Buffer.concat(packed));
  const line = width * 3;
  const out = new Uint8Array(line * height);
  for (let y = 0; y < height; y++) {
    const filter = rows[y * (line + 1)];
    for (let x = 0; x < line; x++) {
      const at = y * line + x;
      const left = x >= 3 ? out[at - 3] : 0;
      const above = y > 0 ? out[at - line] : 0;
      const corner = x >= 3 && y > 0 ? out[at - line - 3] : 0;
      const guess = left + above - corner;
      const [dl, da, dc] = [left, above, corner].map((v) =>
        Math.abs(guess - v),
      );
      const paeth = dl <= da && dl <= dc ? left : da <= dc ? above : corner;
      out[at] =
        rows[y * (line + 1) + 1 + x] +
        [0, left, above, (left + above) >> 1, paeth][filter];
    }
  }
  return { width, height, out };
}

const map = pixelsOf(
  `${process.cwd()}/src-tauri/legoparts/packs/indoor/indoor-normal.png`,
);

/** The normal at a place, with v from the top of the picture. */
function mapNormal([u, v]: readonly number[]): THREE.Vector3 {
  const x = Math.floor((u - Math.floor(u)) * map.width);
  const y = Math.floor((v - Math.floor(v)) * map.height);
  const at = (y * map.width + x) * 3;
  return new THREE.Vector3(...map.out.subarray(at, at + 3))
    .divideScalar(127.5)
    .subScalar(1);
}

const at = (panel: string, x: number, y: number) => [
  (PLACES[panel][0] + x) / layout.elmos,
  (PLACES[panel][1] + y) / layout.elmos,
];
/** Bolts of two panels, where `panels.ts` draws them. They have a radius of 1 and 1.1. */
const BOLTS = [
  ...[8, 16].flatMap((x) => [9, 23].map((y) => at("bay-plain-a", x, y))),
  ...Array.from({ length: 9 }, (_, n) =>
    [3.5, 25.5, 47.5].map((y) => at("armour", 6 + 14 * n, y)),
  ).flat(),
];
const HALFWAY = 0.6;

type Frame = (
  normal: THREE.Vector3,
  alongU: THREE.Vector3,
  upPicture: THREE.Vector3,
) => THREE.Vector3;
/** Splinter Faction's shader, and `lightAsMetal` of the 3D views of a map. */
const asTheGame: Frame = (normal, alongU) => normal.clone().cross(alongU);
/** three's own way, which the unit builder draws with. */
const asTheBuilder: Frame = (_, __, upPicture) => upPicture;

/**
 * For each bolt on a side of the model, how much brighter its upper half is than its lower one
 * under light from above and in front.
 */
function boltsOf({ vertices, indices }: Mesh, frame: Frame): number[] {
  const found: number[] = [];
  const vector = (at: number) =>
    new THREE.Vector3(vertices[at], vertices[at + 1], vertices[at + 2]);
  for (let k = 0; k < indices.length; k += 3) {
    const [a, b, c] = [0, 1, 2].map((n) => indices[k + n] * 8);
    const [p, q, r] = [a, b, c].map(vector);
    const normal = vector(a + 3).normalize();
    if (Math.abs(normal.y) > 0.8) continue;
    const e1 = q.clone().sub(p);
    const e2 = r.clone().sub(p);
    const uv = (at: number) => [vertices[at + 6], vertices[at + 7]];
    const [ua, ub, uc] = [a, b, c].map(uv);
    const [u1, v1, u2, v2] = [
      ub[0] - ua[0],
      ub[1] - ua[1],
      uc[0] - ua[0],
      uc[1] - ua[1],
    ];
    const det = u1 * v2 - v1 * u2;
    if (Math.abs(det) < 1e-12) continue;
    // The way that u grows on the face, and the way that is up in the picture.
    const alongU = e1
      .clone()
      .multiplyScalar(v2)
      .addScaledVector(e2, -v1)
      .divideScalar(det)
      .normalize();
    const upPicture = e2
      .clone()
      .multiplyScalar(u1)
      .addScaledVector(e1, -u2)
      .divideScalar(-det)
      .normalize();
    const second = frame(normal, alongU, upPicture);
    const up = new THREE.Vector3(0, 1, 0);
    up.addScaledVector(normal, -normal.y).normalize();
    const light = new THREE.Vector3(0, 1, 0).add(normal).normalize();
    for (const [x, y] of BOLTS) {
      // Its place in the triangle.
      const s = ((x - ua[0]) * v2 - (y - ua[1]) * u2) / det;
      const t = ((y - ua[1]) * u1 - (x - ua[0]) * v1) / det;
      if (s < 0 || t < 0 || s + t > 1) continue;
      const bright = (way: number) => {
        const move = HALFWAY * way;
        const n = mapNormal([
          x + (up.dot(alongU) * move) / layout.elmos,
          y - (up.dot(upPicture) * move) / layout.elmos,
        ]);
        return new THREE.Vector3()
          .addScaledVector(alongU, n.x)
          .addScaledVector(second, n.y)
          .addScaledVector(normal, n.z)
          .normalize()
          .dot(light);
      };
      found.push(bright(1) - bright(-1));
    }
  }
  return found;
}

/** One part of the library as the unit builder places it, with v from the top of the picture. */
function placed(partId: string, matrix: THREE.Matrix4): Mesh {
  const made = parts.get(partId);
  if (!made) throw new Error(`no part ${partId}`);
  const geometry = new THREE.BufferGeometry();
  const own = new THREE.InterleavedBuffer(Float32Array.from(made.vertices), 8);
  for (const [name, at] of [
    ["position", 0],
    ["normal", 3],
  ] as const)
    geometry.setAttribute(
      name,
      new THREE.InterleavedBufferAttribute(own, 3, at),
    );
  geometry.applyMatrix4(matrix);
  const vertices = own.array as Float32Array;
  for (let at = 7; at < vertices.length; at += 8)
    vertices[at] = 1 - vertices[at];
  return { vertices, indices: Uint32Array.from(made.indices) };
}

const allUp = (bolts: number[]) => {
  expect(bolts.length).toBeGreaterThan(0);
  expect(Math.min(...bolts)).toBeGreaterThan(0.1);
};

describe("a bolt under light from above is brighter on its upper half", () => {
  // The corner has one arm that is turned by 90 degrees, and one that is mirrored.
  it.each(["wall-plain-a", "rampart-plain", "rampart-corner-out-o90"])(
    "on the shipped piece %s, in a game and on a map",
    (name) => allUp(boltsOf(meshOf(indoorPiece(name), parts), asTheGame)),
  );

  const quarter = Math.PI / 2;
  it.each([
    ["straight", new THREE.Matrix4()],
    ["mirrored", new THREE.Matrix4().makeScale(-1, 1, 1)],
    ["turned by 90 degrees", new THREE.Matrix4().makeRotationY(quarter)],
    ["lying on its end", new THREE.Matrix4().makeRotationZ(quarter)],
    [
      "mirrored and on its end",
      new THREE.Matrix4()
        .makeRotationZ(quarter)
        .multiply(new THREE.Matrix4().makeScale(-1, 1, 1)),
    ],
  ])("on a part in the unit builder, %s", (_, matrix) =>
    allUp(boltsOf(placed("rampart-side-64", matrix), asTheBuilder)),
  );

  // Not for a mirrored part. The game lights its bumps from below, because it takes it that no
  // texture is mirrored.
  it.each([
    ["straight", new THREE.Matrix4()],
    ["turned by 90 degrees", new THREE.Matrix4().makeRotationY(quarter)],
    ["lying on its end", new THREE.Matrix4().makeRotationZ(quarter)],
  ])("on a part of an exported unit in a game, %s", (_, matrix) =>
    allUp(boltsOf(placed("rampart-side-64", matrix), asTheGame)),
  );
});
