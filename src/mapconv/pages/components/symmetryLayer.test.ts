/**
 * The symmetry layer draws a mirror's axis as a dashed line over the ground, a
 * turn's centre as a ring, and frees what it made.
 *
 * Nothing renders: there is no WebGL here, so the scene is a bag to hang objects
 * off and what is asserted is what hangs there.
 */
import * as THREE from "three";
import type { Line2 } from "three/addons/lines/Line2.js";
import type { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { describe, expect, it, vi } from "vitest";

import type { MapScene3D } from "@/lib/mapScene";
import type { Symmetry } from "../../symmetry";
import { createSymmetryLayer } from "./symmetryLayer";

const SCALE = 100 / 1024;

function scene() {
  const render = vi.fn();
  const handle = {
    scene: new THREE.Scene(),
    scale: SCALE,
    renderer: { getSize: (into: THREE.Vector2) => into.set(1280, 720) },
    render,
  } as unknown as MapScene3D;
  return { handle, render };
}

const SQUARE = { worldWidth: 1024, worldHeight: 1024 };
const WIDE = { worldWidth: 2048, worldHeight: 1024 };

const root = (handle: MapScene3D) =>
  handle.scene.getObjectByName("map-symmetry-axis") as THREE.Group;

/** The points a line passes through, in elmos from the map's centre. */
function points(line: Line2) {
  // A line is stored as segments: each one's start, and its end.
  const starts = line.geometry.getAttribute("instanceStart");
  const ends = line.geometry.getAttribute("instanceEnd");
  const at = (a: typeof starts, i: number) => ({
    x: a.getX(i),
    y: a.getY(i),
    z: a.getZ(i),
  });
  return [
    ...Array.from({ length: starts.count }, (_, i) => at(starts, i)),
    at(ends, ends.count - 1),
  ];
}

function draw(
  symmetry: Symmetry,
  size = SQUARE,
  groundAt: (pos: { x: number; z: number }) => number = () => 0,
) {
  const { handle, render } = scene();
  const layer = createSymmetryLayer({ handle, ...size, groundAt });
  layer.draw(symmetry);
  return { handle, layer, render };
}

describe("the symmetry layer", () => {
  it("draws a left to right mirror as one dashed line down the middle", () => {
    const { handle } = draw("eastWest", WIDE);
    const [line] = root(handle).children as Line2[];
    expect(root(handle).children).toHaveLength(1);
    expect((line.material as LineMaterial).dashed).toBe(true);
    const ends = points(line);
    expect(ends[0].x).toBeCloseTo(0);
    expect(ends[0].z).toBeCloseTo(-512);
    expect(ends[ends.length - 1].x).toBeCloseTo(0);
    expect(ends[ends.length - 1].z).toBeCloseTo(512);
  });

  it("draws a top to bottom mirror across the middle", () => {
    const { handle } = draw("northSouth", WIDE);
    const ends = points(root(handle).children[0] as Line2);
    expect(ends[0].x).toBeCloseTo(-1024);
    expect(ends[0].z).toBeCloseTo(0);
    expect(ends[ends.length - 1].x).toBeCloseTo(1024);
  });

  it("draws each diagonal from corner to corner", () => {
    const first = points(root(draw("diagonal").handle).children[0] as Line2);
    expect(first[0]).toMatchObject({ x: -512, z: -512 });
    expect(first[first.length - 1]).toMatchObject({ x: 512, z: 512 });
    const other = points(
      root(draw("otherDiagonal").handle).children[0] as Line2,
    );
    expect(other[0]).toMatchObject({ x: 512, z: -512 });
    expect(other[other.length - 1]).toMatchObject({ x: -512, z: 512 });
  });

  it("lays the line on the ground, a little above it", () => {
    const { handle } = draw("eastWest", SQUARE, () => 40);
    for (const p of points(root(handle).children[0] as Line2)) {
      expect(p.y).toBeGreaterThan(40);
      expect(p.y).toBeLessThan(60);
    }
  });

  it("follows relief along the line", () => {
    const { handle } = draw("eastWest", SQUARE, (pos) => pos.z / 10);
    const heights = points(root(handle).children[0] as Line2).map((p) => p.y);
    expect(heights[heights.length - 1]).toBeGreaterThan(heights[0] + 50);
  });

  it("marks a half turn and a quarter turn with a ring about the centre", () => {
    for (const kind of ["centre", "quarterTurn"] as const) {
      const { handle } = draw(kind);
      expect(root(handle).children).toHaveLength(1);
      const ring = root(handle).children[0] as Line2;
      expect((ring.material as LineMaterial).dashed).toBe(false);
      const ringPoints = points(ring);
      expect(ringPoints.length).toBeGreaterThan(8);
      for (const p of ringPoints) {
        // A fortieth of the map's shorter side.
        expect(Math.hypot(p.x, p.z)).toBeCloseTo(1024 / 40);
      }
    }
  });

  it("works in elmos and takes the scene's scale as a whole", () => {
    const { handle } = draw("eastWest");
    expect(root(handle).scale.x).toBeCloseTo(SCALE);
  });

  it("draws nothing for none, or a kind the map cannot use", () => {
    expect(root(draw("none").handle).children).toHaveLength(0);
    expect(root(draw("diagonal", WIDE).handle).children).toHaveLength(0);
  });

  it("redraws for the new kind and renders", () => {
    const { handle, layer, render } = draw("eastWest");
    render.mockClear();
    layer.draw("centre");
    expect(root(handle).children).toHaveLength(1);
    expect(
      (root(handle).children[0] as Line2).material as LineMaterial,
    ).toMatchObject({ dashed: false });
    expect(render).toHaveBeenCalled();
    layer.draw("none");
    expect(root(handle).children).toHaveLength(0);
  });

  it("takes everything off the scene when disposed", () => {
    const { handle, layer } = draw("eastWest");
    layer.dispose();
    expect(root(handle)).toBeUndefined();
  });
});
