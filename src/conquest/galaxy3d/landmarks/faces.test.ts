import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { faceCoords } from "./faces";

/** A flat, non-indexed geometry from triangles. */
const tris = (...t: number[][]) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(t.flat(), 3));
  g.computeVertexNormals();
  return g;
};

/** A quad as two triangles, from four corners going round it. */
const quad = (a: number[], b: number[], c: number[], d: number[]) => [
  a,
  b,
  c,
  a,
  c,
  d,
];

describe("face coordinates", () => {
  it("measures a wall from one end, and gives its width", () => {
    // A wall facing +z, from x 0.3 to 0.5.
    const g = tris(...quad([0.3, 0, 1], [0.5, 0, 1], [0.5, 1, 1], [0.3, 1, 1]));
    const { u, w } = faceCoords(g);
    for (let i = 0; i < 6; i++) expect(w[i]).toBeCloseTo(0.2, 6);
    const us = [...u].map((x) => Math.round(x * 1e6) / 1e6).sort();
    expect(us[0]).toBeCloseTo(0, 6);
    expect(us[us.length - 1]).toBeCloseTo(0.2, 6);
  });

  it("measures a 45 degree wall along itself", () => {
    const s = Math.SQRT1_2 * 0.1;
    const g = tris(...quad([0, 0, 0], [s, 0, -s], [s, 1, -s], [0, 1, 0]));
    const { w } = faceCoords(g);
    expect(w[0]).toBeCloseTo(0.1, 6);
  });

  it("says how far each point of a face is below its top", () => {
    const g = tris(...quad([0, 0.2, 1], [1, 0.2, 1], [1, 0.7, 1], [0, 0.7, 1]));
    const { rise } = faceCoords(g);
    const pos = g.getAttribute("position");
    for (let i = 0; i < pos.count; i++)
      expect(rise[i]).toBeCloseTo(0.7 - pos.getY(i), 6);
  });

  it("measures a tapering face at each height, so its windows narrow with it", () => {
    // Leaning back a little, 1 wide at its foot and 0.6 at its head, centred.
    const g = tris(
      ...quad([0, 0, 1], [1, 0, 1], [0.8, 1, 0.95], [0.2, 1, 0.95]),
    );
    const { u, w } = faceCoords(g);
    const pos = g.getAttribute("position");
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      expect(w[i]).toBeCloseTo(1 - 0.4 * y, 5);
      // Measured from one of the face's edges at that height.
      const fromLeft = pos.getX(i) - 0.2 * y;
      expect(
        Math.min(Math.abs(u[i] - fromLeft), Math.abs(u[i] - (w[i] - fromLeft))),
      ).toBeLessThan(1e-5);
    }
  });

  it("measures a face leaning back as far as a glass slope does", () => {
    // Leaning back 0.28, as an atrium's glass does.
    const g = tris(...quad([0, 0, 1], [1, 0, 1], [1, 1, 0.71], [0, 1, 0.71]));
    expect(faceCoords(g).w[0]).toBeCloseTo(1, 6);
  });

  it("gives no width to a face leaning out, a roof or a wall under a raking edge", () => {
    // Wider at its head than its foot: an overhang, no windows.
    const leaning = tris(
      ...quad([0, 0, 0.8], [1, 0, 0.8], [1, 1, 1], [0, 1, 1]),
    );
    expect(faceCoords(leaning).w[0]).toBe(0);
    const roof = tris(...quad([0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]));
    expect(faceCoords(roof).w[0]).toBe(0);
    // Upright, but its top runs down from 1 to 0.5 across it.
    const raking = tris(...quad([0, 0, 1], [1, 0, 1], [1, 0.5, 1], [0, 1, 1]));
    expect(faceCoords(raking).w[0]).toBe(0);
  });
});
