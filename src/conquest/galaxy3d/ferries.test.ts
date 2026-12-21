import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { PlannedCrossing } from "./crossingPlan";
import {
  APRON,
  FERRY_MIN_SEA,
  ferryPiers,
  hasFerries,
  onApron,
  PIER_REACH,
  pierEnd,
  seaFromPiers,
} from "./ferries";
import { buildFerryLayer, FERRY_NAME } from "./ferryLayer";
import type { TerrainSurface } from "./terrain";

const same = (x: number, y: number): [number, number] => [x, y];

/** A crossing from (0, 0) to (`span` + 4, 0), at sea between x 2 and `span` + 2. */
const crossing = (span: number): PlannedCrossing => {
  const sea: [number, number][] = [];
  for (let k = 0; k <= 10; k++) sea.push([2 + (span * k) / 10, 0]);
  return {
    a: "a",
    b: "b",
    route: {
      jettyA: [
        [0, 0],
        [2, 0],
      ],
      sea,
      jettyB: [
        [span + 2, 0],
        [span + 4, 0],
      ],
    },
  };
};

/** How far a terminal stands out from its landing: half its apron. */
const OUT = APRON[0] / 2;

describe("hasFerries", () => {
  it("has terminals on a water sea with open towns", () => {
    expect(hasFerries("water", false)).toBe(true);
  });

  it("has none on a water sea with sealed towns", () => {
    expect(hasFerries("water", true)).toBe(false);
  });

  it("has none on any other sea", () => {
    for (const look of ["acid", "lava", "ice", "basin", "maria"] as const)
      expect(hasFerries(look, false)).toBe(false);
  });
});

describe("ferryPiers", () => {
  it("puts a pier at both landings of a long crossing, facing out to sea", () => {
    const piers = ferryPiers([crossing(FERRY_MIN_SEA + 1)], same);
    expect(piers).toHaveLength(2);
    const [a, b] = piers;
    expect(a.landing).toEqual([2, 0]);
    expect(a.x).toBeCloseTo(2 + OUT, 9);
    expect(Math.cos(a.facing)).toBeCloseTo(1, 6);
    expect(b.landing).toEqual([FERRY_MIN_SEA + 3, 0]);
    expect(b.x).toBeCloseTo(FERRY_MIN_SEA + 3 - OUT, 9);
    expect(Math.cos(b.facing)).toBeCloseTo(-1, 6);
  });

  it("runs a pier down the shore's slope rather than along the route", () => {
    // Ground falling towards +z, while the route runs along +x.
    const piers = ferryPiers(
      [crossing(FERRY_MIN_SEA + 1)],
      same,
      (_x, z) => -z,
    );
    for (const p of piers) {
      expect(Math.sin(p.facing)).toBeCloseTo(1, 6);
      expect(p.z).toBeCloseTo(OUT, 9);
    }
  });

  it("puts none on a short crossing", () => {
    expect(ferryPiers([crossing(FERRY_MIN_SEA - 1)], same)).toEqual([]);
  });

  it("puts none where a location stands at sea, or no coast was found", () => {
    const atSea = crossing(FERRY_MIN_SEA + 1);
    if (!atSea.route) throw new Error("no route");
    atSea.route.jettyA = [
      [2, 0],
      [2, 0],
    ];
    const piers = ferryPiers(
      [atSea, { a: "c", b: "d", route: undefined }],
      same,
    );
    expect(piers).toHaveLength(1);
    expect(piers[0].landing[0]).toBe(FERRY_MIN_SEA + 3);
  });
});

describe("buildFerryLayer", () => {
  const surface = {
    groundHeightAtWorld: () => 0,
    heightScale: 1,
    scale: 1,
  } as unknown as TerrainSurface;

  it("draws the terminals as one mesh, out along their facing", () => {
    const scene = new THREE.Scene();
    const disposables: { dispose(): void }[] = [];
    const piers = ferryPiers([crossing(FERRY_MIN_SEA + 1)], same);
    const { mesh } = buildFerryLayer(
      scene,
      disposables,
      surface,
      piers,
      undefined,
    );
    expect(mesh?.name).toBe(FERRY_NAME);
    expect(scene.children).toContain(mesh);
    const box = new THREE.Box3().setFromBufferAttribute(
      mesh?.geometry.getAttribute("position") as THREE.BufferAttribute,
    );
    // Each pier reaches out past its landing towards the other.
    expect(box.min.x).toBeLessThan(2);
    expect(box.max.x).toBeGreaterThan(FERRY_MIN_SEA + 3);
    expect(box.max.x - box.min.x).toBeGreaterThan(FERRY_MIN_SEA + 1);
    // All of it is over the sea here, so its quay walls go a little below
    // the sea's level, and nothing stands higher than the beacon.
    expect(box.min.y).toBeGreaterThan(-0.011);
    expect(box.max.y).toBeLessThan(0.5);
  });

  it("draws nothing where there are no piers", () => {
    const scene = new THREE.Scene();
    expect(buildFerryLayer(scene, [], surface, [], undefined).mesh).toBeNull();
    expect(scene.children).toHaveLength(0);
  });
});

describe("seaFromPiers", () => {
  it("starts and ends a crossing's line at its piers' ends", () => {
    const { route } = crossing(FERRY_MIN_SEA + 1);
    if (!route) throw new Error("no route");
    const [a, b] = ferryPiers([crossing(FERRY_MIN_SEA + 1)], same);
    const sea = seaFromPiers(route.sea, a, b, same, same);
    expect(sea[0]).toEqual(pierEnd(a));
    expect(sea[sea.length - 1]).toEqual(pierEnd(b));
    expect(pierEnd(a)[0]).toBeCloseTo(2 + OUT + a.reach, 9);
    expect(a.reach).toBeGreaterThanOrEqual(PIER_REACH[0]);
    expect(a.reach).toBeLessThanOrEqual(PIER_REACH[1]);
    // Nothing of the curve is left under either pier.
    for (const [x] of sea.slice(1, -1)) {
      expect(x).toBeGreaterThan(pierEnd(a)[0]);
      expect(x).toBeLessThan(pierEnd(b)[0]);
    }
  });

  it("leaves a pier's end along the pier, then bends onto the route", () => {
    const { route } = crossing(FERRY_MIN_SEA + 1);
    if (!route) throw new Error("no route");
    // Piers facing +z, across a route that runs along +x.
    const [a, b] = ferryPiers(
      [crossing(FERRY_MIN_SEA + 1)],
      same,
      (_x, z) => -z,
    );
    const sea = seaFromPiers(route.sea, a, b, same, same);
    const [x0, z0] = sea[0];
    const [x1, z1] = sea[1];
    // Its first step is already turning a little towards the route.
    expect(Math.abs(Math.atan2(z1 - z0, x1 - x0) - a.facing)).toBeLessThan(
      0.15,
    );
    // No step anywhere along it longer than the curve's own.
    for (let k = 1; k < sea.length; k++)
      expect(
        Math.hypot(sea[k][0] - sea[k - 1][0], sea[k][1] - sea[k - 1][1]),
      ).toBeLessThan(1);
  });

  it("leaves an end with no pier as it was", () => {
    const { route } = crossing(FERRY_MIN_SEA + 1);
    if (!route) throw new Error("no route");
    expect(seaFromPiers(route.sea, undefined, undefined, same, same)).toEqual(
      route.sea,
    );
  });
});

describe("onApron", () => {
  it("covers the apron across the coast behind each pier", () => {
    const [a] = ferryPiers([crossing(FERRY_MIN_SEA + 1)], same);
    const on = onApron([a]);
    // The pier faces +x from its root, so its apron lies back towards 0.
    const middle = a.x - APRON[0] / 2;
    expect(on(middle, 0)).toBe(true);
    expect(on(middle, APRON[1] / 2 - 0.01)).toBe(true);
    expect(on(middle, APRON[1] / 2 + 0.01)).toBe(false);
    expect(on(a.x + 0.01, 0)).toBe(false);
    expect(on(a.x - APRON[0] - 0.01, 0)).toBe(false);
  });
});
