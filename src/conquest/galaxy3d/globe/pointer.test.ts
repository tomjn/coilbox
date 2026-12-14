import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { pickProvince } from "../provinces";
import {
  createTerrainSurface,
  globeCameraLimits,
  globeMaxPolarAt,
  type HeightGrid,
  MARKER_LIFT,
  VIEW_FOV_DEGREES,
} from "../terrain";
import { createBend, globeRadius } from "./bend";
import { syncDrawingCamera } from "./camera";
import { POINTER_STEP, pointerPath, walkPointerPath } from "./pointer";

// A 200 by 150 map with rolling hills, laid out 300 world units across.
const hills: HeightGrid = {
  width: 17,
  height: 13,
  data: Float32Array.from({ length: 17 * 13 }, (_, i) => {
    const x = i % 17;
    const y = Math.floor(i / 17);
    return 0.5 + 0.5 * Math.sin(x * 0.9) * Math.cos(y * 0.7);
  }),
};
const surface = createTerrainSurface(
  { width: 200, height: 150, heightScale: 8 },
  300,
  hills,
);
const RADIUS = globeRadius(Math.max(surface.worldWidth, surface.worldDepth));

// Markers across the map, out to near its edges and corners.
const markerMapPoints: [number, number][] = [
  [100, 75],
  [20, 15],
  [180, 20],
  [15, 140],
  [190, 135],
  [60, 90],
  [140, 50],
  [100, 5],
];
const markers = markerMapPoints.map(([x, y]) => {
  const [wx, wy, wz] = surface.mapToWorld(x, y, MARKER_LIFT);
  return new THREE.Vector3(wx, wy, wz);
});
const cores = new THREE.InstancedMesh(
  new THREE.SphereGeometry(1.2, 12, 8),
  new THREE.MeshBasicMaterial(),
  markers.length,
);
markers.forEach((p, i) => {
  cores.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p));
});
cores.computeBoundingBox();
cores.computeBoundingSphere();
const CEILING = Math.max(surface.maxHeight, cores.boundingBox?.max.y ?? 0);

// Provinces 10 map units square, numbered across then down.
const provinces = {
  at: (x: number, y: number) =>
    x < 0 || y < 0 || x > 200 || y > 150
      ? -1
      : Math.floor(x / 10) + 20 * Math.floor(y / 10),
};

const WIDTH = 1200;
const HEIGHT = 800;

/** A flat camera as OrbitControls leaves it, `distance` from `target`. */
function flatCamera(
  target: THREE.Vector3,
  distance: number,
  polar: number,
  frameLeft = 0,
) {
  const camera = new THREE.PerspectiveCamera(
    VIEW_FOV_DEGREES,
    WIDTH / HEIGHT,
    0.1,
    2500,
  );
  if (frameLeft) {
    camera.setViewOffset(WIDTH, HEIGHT, -frameLeft / 2, 0, WIDTH, HEIGHT);
  }
  camera.position.setFromSphericalCoords(distance, polar, 0).add(target);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  return camera;
}

/** The drawing camera for `flat` on a planet of `radius`. */
function drawingFor(
  flat: THREE.PerspectiveCamera,
  target: THREE.Vector3,
  radius: number,
) {
  const drawing = new THREE.PerspectiveCamera();
  syncDrawingCamera(drawing, flat, target, radius);
  drawing.far = 1e9;
  drawing.updateProjectionMatrix();
  return drawing;
}

/** What GalaxyView's pointer meets on a globe at `ndc` through `drawing`. */
function pickOnGlobe(
  drawing: THREE.Camera,
  ndc: THREE.Vector2,
  radius = RADIUS,
  step = POINTER_STEP,
) {
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(ndc, drawing);
  const found = walkPointerPath(
    pointerPath(raycaster.ray, radius, CEILING, step),
    cores,
    surface.groundHeightAtWorld,
  );
  const province = found.ground
    ? pickProvince(
        provinces,
        surface,
        found.ground.origin.toArray(),
        found.ground.direction.toArray(),
      )
    : -1;
  return { marker: found.instanceId, province };
}

/** Where `drawing` shows the flat point `flat`, or null if out of view. */
function screenOf(
  drawing: THREE.Camera,
  flat: THREE.Vector3,
  radius = RADIUS,
): THREE.Vector2 | null {
  const p = createBend(radius).bend(flat).project(drawing);
  if (Math.abs(p.x) > 1 || Math.abs(p.y) > 1 || p.z < -1 || p.z > 1) {
    return null;
  }
  return new THREE.Vector2(p.x, p.y);
}

const limits = globeCameraLimits(RADIUS, VIEW_FOV_DEGREES, WIDTH / HEIGHT);
const midDistance = (limits.minDistance + limits.maxDistance) / 2;
// The ground level view looks along the land, as tilted as a globe allows.
const views = {
  ground: (target: THREE.Vector3) => ({
    target,
    distance: limits.minDistance,
    polar: limits.maxPolarAngle,
  }),
  "mid zoom": (target: THREE.Vector3) => ({
    target,
    distance: midDistance,
    polar: globeMaxPolarAt(limits, midDistance),
  }),
  orbit: () => ({
    target: new THREE.Vector3(0, surface.groundHeightAtWorld(0, 0), 0),
    distance: limits.maxDistance,
    polar: 0,
  }),
};

describe("pointer picking on a globe", () => {
  for (const [name, view] of Object.entries(views)) {
    for (const frameLeft of [0, 360]) {
      it(`picks each marker from ${name}${frameLeft ? " beside a panel" : ""}`, () => {
        markers.forEach((marker, i) => {
          const target = new THREE.Vector3(
            marker.x,
            surface.groundHeightAtWorld(marker.x, marker.z),
            marker.z,
          );
          const v = view(target);
          const flat = flatCamera(v.target, v.distance, v.polar, frameLeft);
          const drawing = drawingFor(flat, v.target, RADIUS);
          const at = screenOf(drawing, marker);
          expect(at, `marker ${i} in view`).not.toBeNull();
          if (!at) return;
          expect(pickOnGlobe(drawing, at).marker, `marker ${i}`).toBe(i);
        });
      });
    }
  }

  for (const [name, view] of Object.entries(views)) {
    it(`picks the province drawn under open ground from ${name}`, () => {
      // The middle of a province away from every marker, in map units.
      const cells: [number, number][] = [
        [35, 45],
        [165, 105],
        [85, 125],
        [125, 15],
      ];
      for (const [mx, my] of cells) {
        const [wx, wy, wz] = surface.mapToWorld(mx, my);
        const ground = new THREE.Vector3(wx, wy, wz);
        const v = view(ground);
        const flat = flatCamera(v.target, v.distance, v.polar);
        const drawing = drawingFor(flat, v.target, RADIUS);
        const at = screenOf(drawing, ground);
        expect(at).not.toBeNull();
        if (!at) continue;
        expect(pickOnGlobe(drawing, at)).toEqual({
          marker: -1,
          province: provinces.at(mx, my),
        });
      }
    });
  }

  for (const [name, view] of Object.entries(views)) {
    it(`meets the ground within half a pixel of a path 20 times finer from ${name}`, () => {
      const nothing = new THREE.Group();
      /** Where the pointer at `ndc` meets the ground, in pixels on screen. */
      const meets = (
        drawing: THREE.Camera,
        ndc: THREE.Vector2,
        step: number,
      ) => {
        const raycaster = new THREE.Raycaster();
        raycaster.setFromCamera(ndc, drawing);
        const { ground } = walkPointerPath(
          pointerPath(raycaster.ray, RADIUS, CEILING, step),
          nothing,
          surface.groundHeightAtWorld,
        );
        if (!ground) return null;
        const { x, z } = ground.origin;
        const p = createBend(RADIUS)
          .bend(new THREE.Vector3(x, surface.groundHeightAtWorld(x, z), z))
          .project(drawing);
        return new THREE.Vector2((p.x * WIDTH) / 2, (p.y * HEIGHT) / 2);
      };
      let compared = 0;
      for (const marker of [markers[0], markers[1], markers[4]]) {
        const target = new THREE.Vector3(
          marker.x,
          surface.groundHeightAtWorld(marker.x, marker.z),
          marker.z,
        );
        const v = view(target);
        const flat = flatCamera(v.target, v.distance, v.polar);
        const drawing = drawingFor(flat, v.target, RADIUS);
        for (let x = -1; x <= 1; x += 0.04) {
          for (let y = -1; y <= 1; y += 0.04) {
            const ndc = new THREE.Vector2(x, y);
            const coarse = meets(drawing, ndc, POINTER_STEP);
            const fine = meets(drawing, ndc, POINTER_STEP / 20);
            expect(!!coarse, `at ${x}, ${y}`).toBe(!!fine);
            if (!coarse || !fine) continue;
            compared++;
            expect(coarse.distanceTo(fine), `at ${x}, ${y}`).toBeLessThan(0.5);
          }
        }
      }
      expect(compared).toBeGreaterThan(0);
    });
  }

  it("picks nothing where the ray misses the planet", () => {
    const v = views.orbit();
    const flat = flatCamera(v.target, v.distance, v.polar);
    const drawing = drawingFor(flat, v.target, RADIUS);
    for (const [x, y] of [
      [0.98, 0.98],
      [-0.98, 0.98],
      [0.98, -0.98],
      [-0.98, -0.98],
    ]) {
      const ndc = new THREE.Vector2(x, y);
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(ndc, drawing);
      expect(pointerPath(raycaster.ray, RADIUS, CEILING)).toEqual([]);
      expect(pickOnGlobe(drawing, ndc)).toEqual({ marker: -1, province: -1 });
    }
  });

  it("picks what the straight ray picks on a very large planet", () => {
    const huge = 1e7;
    const target = new THREE.Vector3(0, surface.groundHeightAtWorld(0, 0), 0);
    const flat = flatCamera(target, 220, 0.9);
    const drawing = drawingFor(flat, target, huge);
    const raycaster = new THREE.Raycaster();
    let markersSeen = 0;
    for (let x = -0.95; x <= 0.95; x += 0.05) {
      for (let y = -0.95; y <= 0.95; y += 0.05) {
        const ndc = new THREE.Vector2(x, y);
        raycaster.setFromCamera(ndc, flat);
        const hit = raycaster.intersectObject(cores, false)[0];
        const straight = {
          marker: hit?.instanceId ?? -1,
          province: hit
            ? -1
            : pickProvince(
                provinces,
                surface,
                raycaster.ray.origin.toArray(),
                raycaster.ray.direction.toArray(),
              ),
        };
        if (straight.marker >= 0) markersSeen++;
        expect(pickOnGlobe(drawing, ndc, huge), `at ${x}, ${y}`).toEqual(
          straight,
        );
      }
    }
    expect(markersSeen).toBeGreaterThan(0);
  });

  it("picks nothing from a path that starts under the ground", () => {
    const path = [new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, -2, 0)];
    expect(walkPointerPath(path, cores, () => 0)).toEqual({
      instanceId: -1,
      ground: null,
    });
  });
});
