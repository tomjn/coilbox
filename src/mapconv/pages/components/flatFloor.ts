/**
 * Zones and paint as flat shapes in their own colours (issue #7505), for what the pictures of the
 * ground do not have yet: a marking in hand, or one that was put down a moment ago.
 */

import * as THREE from "three";
import type { FloorPaint } from "../../floorPaint";
import type { MapPoint } from "../../mapDoc";
import type { PlacedZone } from "../../roomFloors";

export interface FlatFloor {
  zones: readonly PlacedZone[];
  paint: readonly FloorPaint[];
}

const COLOURS = {
  ...{ metal: 0x9aa4af, hexagons: 0x6b7280, grate: 0x30363d },
  ...{ inlay: 0x5d6b8a, white: 0xf3f4f6, yellow: 0xfbbf24 },
};
/** Over the ground and under the lines of `markLine.ts`. */
const ORDER = 7;

type Pair = readonly [number, number];

const ring = ([x, z]: Pair, radius: number, corners = 48): Pair[] =>
  Array.from({ length: corners }, (_, n) => [
    x + radius * Math.cos((n * 2 * Math.PI) / corners),
    z + radius * Math.sin((n * 2 * Math.PI) / corners),
  ]);

/** All of it as one mesh, or null for nothing. `place` gives a place of the map in the scene. */
export function flatFloor(
  { zones, paint }: FlatFloor,
  place: (at: MapPoint) => readonly [number, number, number],
): { object: THREE.Mesh; free: () => void } | null {
  const positions: number[] = [];
  const colours: number[] = [];
  const colour = new THREE.Color();
  const add = (outline: readonly Pair[], hex: number, hole: Pair[] = []) => {
    const [a, b] = [outline, hole].map((all) =>
      all.map(([x, z]) => new THREE.Vector2(x, z)),
    );
    const all = [...outline, ...hole];
    colour.setHex(hex);
    for (const corners of THREE.ShapeUtils.triangulateShape(
      a,
      hole.length ? [b] : [],
    ))
      for (const n of corners) {
        const [x, z] = all[n];
        positions.push(...place({ x, z }));
        colours.push(colour.r, colour.g, colour.b);
      }
  };
  for (const zone of zones) {
    const hex = COLOURS[zone.is];
    if ("outline" in zone) add(zone.outline, hex);
    else
      add(
        ring(zone.middle, zone.outer),
        hex,
        zone.inner > 0 ? ring(zone.middle, zone.inner) : [],
      );
  }
  for (const one of paint) {
    const hex = COLOURS[one.colour];
    if ("fill" in one) {
      add(one.fill, hex);
      continue;
    }
    // The ends and the bends are round.
    for (const at of one.line) add(ring(at, one.wide / 2, 12), hex);
    for (const [n, b] of one.line.slice(1).entries()) {
      const a = one.line[n];
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const [u, v] = [(b[0] - a[0]) / long, (b[1] - a[1]) / long].map(
        (part) => (part * one.wide) / 2,
      );
      add(
        [
          [a[0] - v, a[1] + u],
          [b[0] - v, b[1] + u],
          [b[0] + v, b[1] - u],
          [a[0] + v, a[1] - u],
        ],
        hex,
      );
    }
  }
  if (positions.length === 0) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    ...{ transparent: true, opacity: 0.85 },
    ...{ depthTest: false, depthWrite: false, toneMapped: false },
  });
  const object = new THREE.Mesh(geometry, material);
  object.name = "map-rooms-flat";
  object.renderOrder = ORDER;
  object.frustumCulled = false;
  return {
    object,
    free: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}
