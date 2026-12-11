import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { PlannedCrossing } from "./crossingPlan";
import {
  APRON,
  FERRY_MIN_SEA,
  ferryPiers,
  onApron,
  PIER_REACH,
  seaPastPiers,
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

describe("ferryPiers", () => {
  it("puts a pier at both landings of a long crossing, facing out to sea", () => {
    const piers = ferryPiers([crossing(FERRY_MIN_SEA + 1)], same);
    expect(piers).toHaveLength(2);
    const [a, b] = piers;
    expect([a.x, a.z]).toEqual([2, 0]);
    expect(Math.cos(a.facing)).toBeCloseTo(1, 6);
    expect([b.x, b.z]).toEqual([FERRY_MIN_SEA + 3, 0]);
    expect(Math.cos(b.facing)).toBeCloseTo(-1, 6);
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
    expect(piers[0].x).toBe(FERRY_MIN_SEA + 3);
  });
});

describe("buildFerryLayer", () => {
  const surface = { groundHeightAtWorld: () => 0 } as unknown as TerrainSurface;

  it("draws the piers as one mesh, out along their facing", () => {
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
    // The first pier reaches out to sea past its landing, the second back.
    expect(box.min.x).toBeLessThan(2);
    expect(box.max.x).toBeGreaterThan(FERRY_MIN_SEA + 3);
    // It stands on the shore and the water, reaching out as far as the line's cut, and no
    // higher than its beacon.
    expect(box.min.y).toBeGreaterThan(-1e-6);
    expect(box.max.x - box.min.x).toBeGreaterThan(FERRY_MIN_SEA + 1);
    expect(box.max.y).toBeLessThan(0.5);
  });

  it("draws nothing where there are no piers", () => {
    const scene = new THREE.Scene();
    expect(buildFerryLayer(scene, [], surface, [], undefined).mesh).toBeNull();
    expect(scene.children).toHaveLength(0);
  });
});

describe("seaPastPiers", () => {
  it("starts and ends a long crossing's line where its piers end", () => {
    const { route } = crossing(FERRY_MIN_SEA + 1);
    if (!route) throw new Error("no route");
    const sea = seaPastPiers(route.sea, route.jettyA, route.jettyB, same);
    expect(sea[0][0]).toBeCloseTo(2 + PIER_REACH, 9);
    expect(sea[sea.length - 1][0]).toBeCloseTo(
      FERRY_MIN_SEA + 3 - PIER_REACH,
      9,
    );
  });

  it("leaves a short crossing's line and a landing-less end as they were", () => {
    const short = crossing(FERRY_MIN_SEA - 1).route;
    if (!short) throw new Error("no route");
    expect(seaPastPiers(short.sea, short.jettyA, short.jettyB, same)).toEqual(
      short.sea,
    );
    const { route } = crossing(FERRY_MIN_SEA + 1);
    if (!route) throw new Error("no route");
    const sea = seaPastPiers(
      route.sea,
      [
        [2, 0],
        [2, 0],
      ],
      route.jettyB,
      same,
    );
    expect(sea[0]).toEqual([2, 0]);
  });
});

describe("onApron", () => {
  it("covers the shore behind each pier and none of the water", () => {
    const piers = ferryPiers([crossing(FERRY_MIN_SEA + 1)], same);
    const on = onApron(piers);
    // The first pier faces +x from (2, 0), so its apron lies back towards 0.
    expect(on(2 - APRON[0] / 2, 0)).toBe(true);
    expect(on(2 - APRON[0] / 2, APRON[1] / 2 - 0.01)).toBe(true);
    expect(on(2 - APRON[0] / 2, APRON[1] / 2 + 0.01)).toBe(false);
    expect(on(2.1, 0)).toBe(false);
    expect(on(2 - APRON[0] - 0.01, 0)).toBe(false);
  });
});
