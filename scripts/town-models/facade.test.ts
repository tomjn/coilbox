/** Checks the bake draws town walls at storey scale, and everything else as before. */
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { ELMO, STOREY } from "../../src/conquest/galaxy3d/landmarks/facade";
import { facadeAt, pattern, relief, windowLit } from "./townkit";

const FINE = 1 / 4096;
const SOUTH = new THREE.Vector3(0, 0, 1);
const DIAGONAL = new THREE.Vector3(1, 0, 1).normalize();

/** A point `along` elmos across a face looking `n`, `up` elmos above the ground. */
const onFace = (n: THREE.Vector3, along: number, up: number) =>
  new THREE.Vector3(-n.z, 0, n.x).multiplyScalar(along * ELMO).setY(up * ELMO);

describe("storey-scale walls", () => {
  test.each([
    ["punched concrete", 8, 1],
    ["punched cast", 5, 1],
    ["ribbon", 8, 2],
    ["ribs", 6, 2],
    ["brick", 1, 1],
    ["glass", 3, 1],
  ] as const)(
    "%s averages to its wall's colour over two storeys",
    (_, kind, openings) => {
      let sum = 0;
      let count = 0;
      for (let a = 0.5; a < 96; a += 1)
        for (let y = 48.5; y < 144; y += 1) {
          sum += pattern(
            kind,
            openings,
            onFace(SOUTH, a, y),
            SOUTH,
            FINE,
            false,
          );
          count++;
        }
      expect(sum / count).toBeCloseTo(1, 1);
    },
  );

  test("a window on a 45 degree face is as wide as on a square one", () => {
    const across = (n: THREE.Vector3) => {
      let lit = 0;
      for (let a = 0.125; a < 64; a += 0.25)
        if ((facadeAt(8, 1, onFace(n, a, 74), n, FINE)?.window ?? 0) > 0.5)
          lit++;
      return lit;
    };
    expect(across(SOUTH)).toBeGreaterThan(0);
    expect(Math.abs(across(DIAGONAL) - across(SOUTH))).toBeLessThanOrEqual(1);
  });

  test("the ground storey is a storefront and the next is not", () => {
    expect(facadeAt(8, 1, onFace(SOUTH, 10, 20), SOUTH, FINE)?.storefront).toBe(
      true,
    );
    expect(facadeAt(8, 1, onFace(SOUTH, 10, 68), SOUTH, FINE)?.storefront).toBe(
      false,
    );
  });

  test("glass shows four pane rows to a storey", () => {
    for (let k = 0; k < 12; k++)
      expect(
        facadeAt(3, 1, onFace(SOUTH, 3, 48 + k * 12 + 6), SOUTH, FINE)?.row,
      ).toBe(k % 4);
  });

  test("the lowest pane row of each glass storey never lights", () => {
    let litElsewhere = 0;
    for (let s = 1; s < 30; s++)
      for (let a = 0.5; a < 400; a += 4) {
        expect(
          windowLit(3, 1, onFace(SOUTH, a, s * 48 + 6), SOUTH, FINE, false),
        ).toBe(0);
        litElsewhere += windowLit(
          3,
          1,
          onFace(SOUTH, a, s * 48 + 30),
          SOUTH,
          FINE,
          false,
        );
      }
    expect(litElsewhere).toBeGreaterThan(0);
  });

  test("punched windows light in some storeys", () => {
    let lit = 0;
    for (let s = 1; s < 30; s++)
      for (let a = 16; a < 400; a += 32)
        lit += windowLit(
          8,
          1,
          onFace(SOUTH, a, s * 48 + 26),
          SOUTH,
          FINE,
          false,
        );
    expect(lit).toBeGreaterThan(0);
  });

  test("a storey is 48 elmos", () => {
    expect(STOREY / ELMO).toBe(48);
  });
});

describe("walls without windows", () => {
  test("draw exactly as they did before windows", () => {
    const rows = JSON.parse(
      readFileSync(
        new URL("./fixtures/pattern-before-windows.json", import.meta.url),
        "utf8",
      ),
    ) as number[][];
    // JSON keeps no sign on zero, so each value is compared with + 0.
    for (const [kind, outpost, x, y, z, nx, ny, nz, step, s, r, w] of rows) {
      const p = new THREE.Vector3(x, y, z);
      const n = new THREE.Vector3(nx, ny, nz);
      expect(pattern(kind, 0, p, n, step, outpost === 1) + 0).toBe(s);
      expect(relief(kind, 0, p, n, step, outpost === 1) + 0).toBe(r);
      expect(windowLit(kind, 0, p, n, step, outpost === 1) + 0).toBe(w);
    }
  });
});
