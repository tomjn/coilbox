/** Checks the bake draws town walls at storey scale, and everything else as before. */
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { ELMO, STOREY } from "../../src/conquest/galaxy3d/landmarks/facade";
import { Builder } from "../../src/conquest/galaxy3d/landmarks/kit";
import { pattern, relief, windowLit } from "./townkit";
import { facadeAt, NO_WALL, type Wall, walls } from "./window-facade";

const FINE = 1 / 4096;
const SOUTH = new THREE.Vector3(0, 0, 1);

/** A wall `width` elmos wide with `openings`, at `along` elmos across it. */
const wall = (
  openings: number,
  along: number,
  width: number,
  top = Number.POSITIVE_INFINITY,
): Wall => ({
  openings,
  u: along * ELMO,
  w: width * ELMO,
  top: top * ELMO,
});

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
            wall(openings, a, 96),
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

  /** The window bays across a face `width` wide, as runs of elmos with glass at a window's mid height. */
  const windowsAcross = (width: number) => {
    const runs: [number, number][] = [];
    for (let a = 0.125; a < width; a += 0.25) {
      const lit =
        (facadeAt(8, wall(1, a, width), onFace(SOUTH, a, 74), SOUTH, FINE)
          ?.window ?? 0) > 0.5;
      const last = runs[runs.length - 1];
      // A window's glazing bars split it; a gap under 2 elmos is the same window.
      if (lit && last && a - last[1] < 2) last[1] = a;
      else if (lit) runs.push([a, a]);
    }
    return runs;
  };

  test("a concrete face too narrow for a punched window takes a ribbon", () => {
    const at = (y: number) =>
      facadeAt(8, wall(1, 11.5, 23), onFace(SOUTH, 11.5, y), SOUTH, FINE)
        ?.window ?? 0;
    expect(at(48 + 26)).toBeGreaterThan(0.5);
    expect(at(48 + 42)).toBe(0);
  });

  test("a wall without windows still shows storey-scale panels", () => {
    // Panel joints 32 apart and on each floor line, and no glass.
    const shade = (a: number, y: number) =>
      facadeAt(8, wall(3, a, 96), onFace(SOUTH, a, y), SOUTH, FINE);
    expect(shade(16, 72)?.window).toBe(0);
    expect(shade(32, 72)?.shade ?? 1).toBeLessThan(shade(16, 72)?.shade ?? 0);
    expect(shade(16, 96)?.shade ?? 1).toBeLessThan(shade(16, 72)?.shade ?? 0);
    expect(shade(16, 20)?.storefront).toBe(false);
  });

  test("windows come in whole bays centred on their face", () => {
    for (const width of [28, 70, 107]) {
      const runs = windowsAcross(width);
      expect(runs.length).toBe(Math.max(1, Math.floor(width / 32)));
      const first = runs[0][0];
      const last = runs[runs.length - 1][1];
      expect(Math.abs(first - (width - last))).toBeLessThan(0.5);
      for (const [a0, a1] of runs) expect(a1 - a0).toBeCloseTo(20, 0);
    }
  });

  test("a storey whose windows the face's top would cut has none", () => {
    // A face topping out 30 elmos up its fourth storey.
    const at = (y: number) =>
      facadeAt(
        8,
        wall(1, 11, 96, 3 * 48 + 30),
        onFace(SOUTH, 11, y),
        SOUTH,
        FINE,
      )?.window ?? 0;
    expect(at(2 * 48 + 20)).toBeGreaterThan(0.5);
    expect(at(3 * 48 + 20)).toBe(0);
  });

  test("a punched window is split by a mullion and a transom", () => {
    const at = (a: number, y: number) =>
      facadeAt(8, wall(1, a, 32), onFace(SOUTH, a, 48 + y), SOUTH, FINE)
        ?.window ?? 0;
    // The window runs from 6 to 26 across and 14 to 38 up.
    expect(at(16, 20)).toBe(0);
    expect(at(11, 14 + 0.7 * 24)).toBe(0);
    expect(at(11, 20)).toBeGreaterThan(0.5);
    expect(at(21, 34)).toBeGreaterThan(0.5);
  });

  test("a storefront keeps a solid pier at each corner", () => {
    const at = (a: number) =>
      facadeAt(8, wall(1, a, 100), onFace(SOUTH, a, 20), SOUTH, FINE)?.window ??
      0;
    expect(at(4)).toBe(0);
    expect(at(96)).toBe(0);
    expect(at(18)).toBeGreaterThan(0.5);
  });

  test("the ground storey is a storefront and the next is not", () => {
    expect(
      facadeAt(8, wall(1, 10, 96), onFace(SOUTH, 10, 20), SOUTH, FINE)
        ?.storefront,
    ).toBe(true);
    expect(
      facadeAt(8, wall(1, 10, 96), onFace(SOUTH, 10, 68), SOUTH, FINE)
        ?.storefront,
    ).toBe(false);
  });

  test("every kind of window sits between 14 and 38 elmos up its storey, so a band from 38 to 62 covers none", () => {
    const glassAt = (kind: number, openings: number, a: number, y: number) =>
      facadeAt(kind, wall(openings, a, 96), onFace(SOUTH, a, y), SOUTH, FINE)
        ?.window ?? 0;
    for (const [kind, openings, a] of [
      // Off the middle of each window, which is its mullion.
      [8, 1, 11],
      [8, 2, 8],
      [6, 2, 8],
      [1, 1, 9],
      [3, 1, 4],
    ]) {
      // Mid height of a pane row, clear of glass's frames.
      expect(glassAt(kind, openings, a, 48 + 20)).toBeGreaterThan(0.5);
      for (const y of [48 + 40, 48 + 46, 96 + 2, 96 + 10])
        expect(glassAt(kind, openings, a, y)).toBe(0);
    }
  });

  test("ribbon glass stops at the last whole bay, short of the face's ends", () => {
    const at = (a: number) =>
      facadeAt(8, wall(2, a, 100), onFace(SOUTH, a, 74), SOUTH, FINE)?.window ??
      0;
    // Six bays of 16 fit 100, from 2 in.
    expect(at(1)).toBe(0);
    expect(at(99)).toBe(0);
    expect(at(10)).toBeGreaterThan(0.5);
  });

  test("no two windows quite alike, each lighter towards its head", () => {
    // Mid-window shade on the panels of a long wall, storey after storey.
    const shades: number[] = [];
    let rising = 0;
    let windows = 0;
    for (let s = 1; s < 11; s++)
      for (let k = 0; k < 10; k++) {
        // Off the window's middle, which is its mullion.
        const a = 11 + 32 * k;
        const at = (y: number) =>
          pattern(
            8,
            wall(1, a, 320),
            onFace(SOUTH, a, s * 48 + y),
            SOUTH,
            FINE,
            false,
          );
        shades.push(at(26));
        windows++;
        if (at(35) > at(17)) rising++;
      }
    const mean = shades.reduce((x, y) => x + y, 0) / shades.length;
    const spread = Math.sqrt(
      shades.reduce((x, y) => x + (y - mean) ** 2, 0) / shades.length,
    );
    expect(spread).toBeGreaterThan(0.02);
    // Most rise towards the head. A blind drawn over the head can break it.
    expect(rising / windows).toBeGreaterThan(0.6);
  });

  test("lit windows are not all one brightness", () => {
    const lit = new Set<number>();
    for (let s = 1; s < 40; s++)
      for (let k = 0; k < 10; k++) {
        // Off the window's middle, which is its mullion.
        const a = 11 + 32 * k;
        const v = windowLit(
          8,
          wall(1, a, 320),
          onFace(SOUTH, a, s * 48 + 26),
          SOUTH,
          FINE,
          false,
        );
        if (v > 0) lit.add(Math.round(v * 100));
      }
    expect(lit.size).toBeGreaterThan(5);
  });

  test("glass keeps its panes on a slope, as an atrium's roof light is", () => {
    const slope = new THREE.Vector3(0, 0.28, 1).normalize();
    const pane = facadeAt(
      3,
      wall(1, 4, 96),
      onFace(SOUTH, 4, 48 + 20),
      slope,
      FINE,
    );
    expect(pane?.window ?? 0).toBeGreaterThan(0.5);
    // Concrete on the same slope is a roof's, and takes none.
    expect(
      facadeAt(8, wall(1, 11, 96), onFace(SOUTH, 11, 48 + 20), slope, FINE),
    ).toBeUndefined();
  });

  test("glass shows four pane rows to a storey", () => {
    for (let k = 0; k < 12; k++)
      expect(
        facadeAt(
          3,
          wall(1, 3, 96),
          onFace(SOUTH, 3, 48 + k * 12 + 6),
          SOUTH,
          FINE,
        )?.row,
      ).toBe((k + 1) % 4);
  });

  test("the lowest pane row of each glass storey never lights", () => {
    let litElsewhere = 0;
    for (let s = 1; s < 30; s++)
      for (let a = 0.5; a < 400; a += 4) {
        expect(
          windowLit(
            3,
            wall(1, a, 400),
            onFace(SOUTH, a, s * 48 + 42),
            SOUTH,
            FINE,
            false,
          ),
        ).toBe(0);
        litElsewhere += windowLit(
          3,
          wall(1, a, 400),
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
          wall(1, a, 400),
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

describe("reading a wall off a model", () => {
  test("reads a taper's width at the head of the point's storey, so a storey's bays line up", () => {
    // A face 1 wide at its foot and 0.6 at its head, leaning back a little.
    const g = new THREE.BufferGeometry();
    const quad = [
      [0, 0, 1],
      [1, 0, 1],
      [0.8, 1, 0.95],
      [0, 0, 1],
      [0.8, 1, 0.95],
      [0.2, 1, 0.95],
    ];
    g.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(quad.flat(), 3),
    );
    const b = new Builder();
    b.add(g, [128, 128, 128], new THREE.Matrix4(), { openings: 1 });
    const solid = b.build().solid;
    const n = new THREE.Vector3().fromBufferAttribute(
      solid.getAttribute("normal"),
      0,
    );
    const mid = new THREE.Vector3(0.5, 0.5, 0.975);
    // 0.5 up is in the sixth storey, whose head is 6 * 48 elmos up.
    const head = (6 * 48) / 512;
    expect(walls(solid)(0, mid, n).w).toBeCloseTo(1 - 0.4 * head, 4);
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
      expect(pattern(kind, NO_WALL, p, n, step, outpost === 1) + 0).toBe(s);
      expect(relief(kind, NO_WALL, p, n, step, outpost === 1) + 0).toBe(r);
      expect(windowLit(kind, NO_WALL, p, n, step, outpost === 1) + 0).toBe(w);
    }
  });
});
