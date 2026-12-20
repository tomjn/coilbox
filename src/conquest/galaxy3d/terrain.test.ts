import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { createBend, globeRadius } from "./globe/bend";
import { fitNodes, layoutNodes, playBounds, playExtentFor } from "./layout";
import {
  CAMERA_CLEARANCE,
  cameraFloorAt,
  clampPanToSheet,
  createMarginSurface,
  createTerrainSurface,
  DEFAULT_HEIGHT_SCALE_FRACTION,
  GLOBE_CHORD_ERROR,
  globeCameraLimits,
  globeMaxPolarAt,
  type HeightGrid,
  heightGridFromPixels,
  layoutStrategicMap,
  MARKER_LIFT,
  marginGeometry,
  SHORE_RANGE,
  sampleHeightGrid,
  TERRAIN_MAX_SEGMENTS,
  TERRAIN_SUN,
  type TerrainSurface,
  terrainCameraLimits,
  terrainCavityPixels,
  terrainMarginPixels,
  terrainNormalPixels,
  terrainShorePixels,
  terrainSpecOf,
  terrainTriangles,
  VIEW_FOV_DEGREES,
} from "./terrain";

/** A 3 by 3 grid with a single peak in the middle. */
const peak: HeightGrid = {
  data: new Float32Array([0, 0, 0, 0, 1, 0, 0, 0, 0]),
  width: 3,
  height: 3,
};

/** A 2 by 2 grid rising from 0 on the left edge to 1 on the right. */
const ramp: HeightGrid = {
  data: new Float32Array([0, 1, 0, 1]),
  width: 2,
  height: 2,
};

describe("heightGridFromPixels", () => {
  it("reads the red channel of RGBA bytes", () => {
    const grid = heightGridFromPixels({
      data: new Uint8ClampedArray([0, 9, 9, 255, 255, 9, 9, 255]),
      width: 2,
      height: 1,
    });
    expect(Array.from(grid.data)).toEqual([0, 1]);
  });

  it("reads one value per pixel, scaled by what the array can hold", () => {
    const bytes = heightGridFromPixels({
      data: new Uint8Array([0, 255]),
      width: 2,
      height: 1,
    });
    expect(Array.from(bytes.data)).toEqual([0, 1]);
    const words = heightGridFromPixels({
      data: new Uint16Array([0, 65535]),
      width: 2,
      height: 1,
    });
    expect(Array.from(words.data)).toEqual([0, 1]);
    const floats = heightGridFromPixels({
      data: new Float32Array([0.25, 2]),
      width: 2,
      height: 1,
    });
    expect(Array.from(floats.data)).toEqual([0.25, 1]);
    const plain = heightGridFromPixels({ data: [0.5], width: 1, height: 1 });
    expect(Array.from(plain.data)).toEqual([0.5]);
  });

  it("rejects an array of the wrong length and a bad size", () => {
    expect(() =>
      heightGridFromPixels({ data: [0, 0, 0], width: 2, height: 1 }),
    ).toThrow();
    expect(() =>
      heightGridFromPixels({ data: [], width: 0, height: 1 }),
    ).toThrow();
  });
});

describe("sampleHeightGrid", () => {
  it("puts the first and last pixels on the edges of the map", () => {
    expect(sampleHeightGrid(ramp, 0, 0)).toBe(0);
    expect(sampleHeightGrid(ramp, 1, 1)).toBe(1);
    expect(sampleHeightGrid(peak, 0.5, 0.5)).toBe(1);
  });

  it("blends between pixels", () => {
    expect(sampleHeightGrid(ramp, 0.25, 0.5)).toBeCloseTo(0.25);
    expect(sampleHeightGrid(peak, 0.25, 0.5)).toBeCloseTo(0.5);
    expect(sampleHeightGrid(peak, 0.25, 0.25)).toBeCloseTo(0.25);
  });

  it("clamps a point off the map to the nearest edge", () => {
    expect(sampleHeightGrid(ramp, -3, 0.5)).toBe(0);
    expect(sampleHeightGrid(ramp, 7, 0.5)).toBe(1);
  });
});

describe("createTerrainSurface", () => {
  it("maps map units to a centred sheet whose longer side is the extent", () => {
    const s = createTerrainSurface({ width: 2000, height: 1000 }, 100);
    expect(s.scale).toBe(0.05);
    expect(s.worldWidth).toBe(100);
    expect(s.worldDepth).toBe(50);
    // Top left of the picture is the far left corner, map y runs along +Z.
    expect(s.mapToWorldXZ(0, 0)).toEqual([-50, -25]);
    expect(s.mapToWorldXZ(2000, 1000)).toEqual([50, 25]);
    expect(s.mapToWorldXZ(1000, 500)).toEqual([0, 0]);
    expect(s.bounds).toEqual({ minX: -50, maxX: 50, minZ: -25, maxZ: 25 });
  });

  it("maps world positions back to map units", () => {
    const s = createTerrainSurface({ width: 2000, height: 1000 }, 100);
    const [x, z] = s.mapToWorldXZ(350, 720);
    const [mapX, mapY] = s.worldToMap(x, z);
    expect(mapX).toBeCloseTo(350);
    expect(mapY).toBeCloseTo(720);
  });

  it("is flat without a heightmap", () => {
    const s = createTerrainSurface({ width: 800, height: 800 }, 100);
    expect(s.segmentsX).toBe(1);
    expect(s.segmentsY).toBe(1);
    expect(s.maxHeight).toBe(0);
    expect(s.groundHeightAt(400, 400)).toBe(0);
    expect(s.mapToWorld(400, 400)).toEqual([0, 0, 0]);
  });

  it("scales height by heightScale and the same factor as the ground", () => {
    // 1000 map units across 100 world units, a white pixel is 200 map units.
    const s = createTerrainSurface(
      { width: 1000, height: 1000, heightScale: 200 },
      100,
      peak,
    );
    expect(s.groundHeightAt(500, 500)).toBeCloseTo(20);
    expect(s.maxHeight).toBeCloseTo(20);
    expect(s.groundHeightAt(0, 0)).toBe(0);
    expect(s.groundHeightAtWorld(0, 0)).toBeCloseTo(20);
    expect(s.mapToWorld(500, 500, 1.5)).toEqual([0, 21.5, 0]);
  });

  it("defaults heightScale to a fraction of the longer side", () => {
    const s = createTerrainSurface({ width: 1000, height: 400 }, 100, peak);
    expect(s.heightScale).toBe(1000 * DEFAULT_HEIGHT_SCALE_FRACTION);
    expect(s.maxHeight).toBeCloseTo(s.heightScale * s.scale);
  });

  it("reads a position off the sheet as the nearest edge", () => {
    const s = createTerrainSurface(
      { width: 100, height: 100, heightScale: 10 },
      100,
      ramp,
    );
    expect(s.groundHeightAt(-50, 50)).toBe(0);
    expect(s.groundHeightAt(500, 50)).toBeCloseTo(10);
  });

  it("caps the mesh detail and shares it by the map's shape", () => {
    const big: HeightGrid = {
      data: new Float32Array(600 * 300),
      width: 600,
      height: 300,
    };
    const s = createTerrainSurface({ width: 2000, height: 1000 }, 100, big, 64);
    expect(s.segmentsX).toBe(64);
    expect(s.segmentsY).toBe(32);
    expect(s.vertexHeights.length).toBe(65 * 33);
  });

  it("answers the height of the triangles the mesh draws", () => {
    // One cell: only the top right corner is raised. The mesh splits the cell
    // from top right to bottom left, so the top left triangle slopes and the
    // bottom right triangle also slopes, meeting on a diagonal at height 5.
    const corner: HeightGrid = {
      data: new Float32Array([0, 1, 0, 0]),
      width: 2,
      height: 2,
    };
    const s = createTerrainSurface(
      { width: 100, height: 100, heightScale: 10 },
      100,
      corner,
    );
    expect(Array.from(terrainTriangles(1, 1))).toEqual([0, 2, 1, 1, 2, 3]);
    expect(s.groundHeightAt(100, 0)).toBeCloseTo(10);
    expect(s.groundHeightAt(50, 50)).toBeCloseTo(5);
    expect(s.groundHeightAt(50, 0)).toBeCloseTo(5);
    // Inside the bottom right triangle, a quarter of the way in from the
    // diagonal's far corner: (10 * 0.25) by the plane through its vertices.
    expect(s.groundHeightAt(75, 75)).toBeCloseTo(2.5);
    expect(s.groundHeightAt(25, 25)).toBeCloseTo(2.5);
  });
});

/**
 * How far the furthest cell of a sheet bent onto a planet falls below the
 * ground it stands for, in world units. The middle of a cell's diagonal is the
 * point furthest from its corners.
 */
function worstSag(s: TerrainSurface): number {
  const radius = globeRadius(Math.max(s.worldWidth, s.worldDepth));
  const { bend } = createBend(radius);
  const centre = new Vector3(0, -radius, 0);
  const cols = s.segmentsX + 1;
  const vertex = (i: number, j: number) =>
    bend(
      new Vector3(
        (i / s.segmentsX - 0.5) * s.worldWidth,
        s.vertexHeights[j * cols + i],
        (j / s.segmentsY - 0.5) * s.worldDepth,
      ),
    );
  let worst = 0;
  for (let j = 0; j < s.segmentsY; j++) {
    for (let i = 0; i < s.segmentsX; i++) {
      const a = vertex(i + 1, j);
      const b = vertex(i, j + 1);
      const height = (a.distanceTo(centre) + b.distanceTo(centre)) / 2 - radius;
      const middle = a.add(b).multiplyScalar(0.5);
      worst = Math.max(worst, height - (middle.distanceTo(centre) - radius));
    }
  }
  return worst;
}

describe("a globe map's sheet", () => {
  const globe = {
    width: 2000,
    height: 1000,
    heightScale: 100,
    projection: "globe" as const,
  };
  const level = (value: number): HeightGrid => ({
    data: new Float32Array(4).fill(value),
    width: 2,
    height: 2,
  });

  it.each([
    ["no heightmap", undefined],
    ["a black heightmap of one level", level(0)],
    ["a grey heightmap of one level", level(0.5)],
    ["a coarse heightmap with relief", ramp],
  ])("follows the planet with %s", (_, heights) => {
    for (const extent of [100, 400]) {
      const s = createTerrainSurface(globe, extent, heights);
      expect(worstSag(s)).toBeLessThanOrEqual(GLOBE_CHORD_ERROR);
    }
  });

  it("is not cut back by the cap on mesh detail", () => {
    const s = createTerrainSurface(globe, 100, undefined, 4);
    expect(worstSag(s)).toBeLessThanOrEqual(GLOBE_CHORD_ERROR);
  });

  it("still follows the planet at performance mode's half steps", () => {
    const fine = {
      data: new Float32Array(513 * 257).map((_, i) => (i % 7) / 7),
      width: 513,
      height: 257,
    };
    const half = TERRAIN_MAX_SEGMENTS / 2;
    for (const extent of [100, 400]) {
      const full = createTerrainSurface(globe, extent, fine);
      const s = createTerrainSurface(globe, extent, fine, half);
      expect(s.segmentsX).toBeLessThan(full.segmentsX);
      expect(worstSag(s)).toBeLessThanOrEqual(GLOBE_CHORD_ERROR);
    }
  });

  it("leaves a flat map's sheet alone", () => {
    const { projection: _, ...spec } = globe;
    for (const flat of [spec, { ...spec, projection: "flat" as const }]) {
      const s = createTerrainSurface(flat, 100);
      expect([s.segmentsX, s.segmentsY]).toEqual([1, 1]);
    }
  });
});

describe("terrainNormalPixels", () => {
  const rgba = (bytes: Uint8Array, i: number) =>
    Array.from(bytes.slice(i * 4, i * 4 + 4));

  it("points level ground straight up and carries its height in alpha", () => {
    const grid: HeightGrid = {
      data: new Float32Array(4).fill(0.5),
      width: 2,
      height: 2,
    };
    const s = createTerrainSurface({ width: 100, height: 100 }, 100, grid);
    const bytes = terrainNormalPixels(s, grid);
    expect(bytes.length).toBe(16);
    for (let i = 0; i < 4; i++)
      expect(rgba(bytes, i)).toEqual([128, 255, 128, 128]);
  });

  it("takes the slope from finer heights and the height from the grid", () => {
    const flat: HeightGrid = {
      data: new Float32Array(4).fill(0.5),
      width: 2,
      height: 2,
    };
    const s = createTerrainSurface(
      { width: 100, height: 100, heightScale: 40 },
      100,
      flat,
    );
    const [r, g, , a] = rgba(terrainNormalPixels(s, flat, undefined, ramp), 1);
    expect(r).toBeLessThan(128);
    expect(g).toBeGreaterThan(128);
    expect(a).toBe(128);
  });

  it("tilts the normal away from the rise", () => {
    const s = createTerrainSurface(
      { width: 100, height: 100, heightScale: 40 },
      100,
      ramp,
    );
    const [r, g, b, a] = rgba(terrainNormalPixels(s, ramp), 1);
    // Rising toward +x, so the normal leans toward -x and not along z.
    expect(r).toBeLessThan(128);
    expect(g).toBeGreaterThan(128);
    expect(b).toBe(128);
    expect(a).toBe(255);
  });

  it("turns the north and west of a peak toward the sun", () => {
    const s = createTerrainSurface(
      { width: 100, height: 100, heightScale: 40 },
      100,
      peak,
    );
    const bytes = terrainNormalPixels(s, peak);
    const facing = (i: number) => {
      const [r, g, b] = rgba(bytes, i).map((v) => v / 127.5 - 1);
      const [sx, sy, sz] = TERRAIN_SUN;
      return r * sx + g * sy + b * sz;
    };
    // North and west of the peak face the sun, south and east face away.
    expect(facing(1)).toBeGreaterThan(facing(7));
    expect(facing(3)).toBeGreaterThan(facing(5));
  });
});

describe("terrainCavityPixels", () => {
  // 41 pixels across 40 world units, so a pixel is one world unit and the
  // blurs reach 1, 3, 1 and 2 pixels.
  const SIZE = 41;
  const surfaceFor = (grid: HeightGrid) =>
    createTerrainSurface({ width: 40, height: 40, heightScale: 40 }, 40, grid);
  const gridOf = (value: (x: number, y: number) => number): HeightGrid => {
    const data = new Float32Array(SIZE * SIZE);
    for (let y = 0; y < SIZE; y++)
      for (let x = 0; x < SIZE; x++) data[y * SIZE + x] = value(x, y);
    return { data, width: SIZE, height: SIZE };
  };
  const at = (bytes: Uint8Array, x: number, y: number) =>
    Array.from(bytes.slice((y * SIZE + x) * 4, (y * SIZE + x) * 4 + 4));

  it("leaves level land at the middle of both fields with no face or sea", () => {
    const grid = gridOf(() => 0.5);
    const bytes = terrainCavityPixels(surfaceFor(grid), grid);
    expect(bytes.length).toBe(SIZE * SIZE * 4);
    expect(at(bytes, 20, 20)).toEqual([128, 128, 0, 0]);
    expect(at(bytes, 0, 0)).toEqual([128, 128, 0, 0]);
  });

  it("is positive on a ridge and negative in a gully", () => {
    const ridge = gridOf((x) => (x === 20 ? 0.6 : 0.5));
    const gully = gridOf((x) => (x === 20 ? 0.4 : 0.5));
    const onRidge = at(terrainCavityPixels(surfaceFor(ridge), ridge), 20, 20);
    const inGully = at(terrainCavityPixels(surfaceFor(gully), gully), 20, 20);
    expect(onRidge[0]).toBeGreaterThan(128);
    expect(inGully[0]).toBeLessThan(128);
  });

  it("keeps the fine field when a pixel is wider than the fine reach", () => {
    const ridge = gridOf((x) => (x === 20 ? 0.6 : 0.5));
    const wide = createTerrainSurface(
      { width: 160, height: 160, heightScale: 40 },
      160,
      ridge,
    );
    expect(at(terrainCavityPixels(wide, ridge), 20, 20)[0]).toBeGreaterThan(
      128,
    );
  });

  it("is positive on a dome and negative in a basin at the wide reach", () => {
    const dome = gridOf(
      (x, y) => 0.5 + 0.2 * Math.exp(-((x - 20) ** 2 + (y - 20) ** 2) / 20),
    );
    const basin = gridOf(
      (x, y) => 0.7 - 0.2 * Math.exp(-((x - 20) ** 2 + (y - 20) ** 2) / 20),
    );
    expect(
      at(terrainCavityPixels(surfaceFor(dome), dome), 20, 20)[1],
    ).toBeGreaterThan(128);
    expect(
      at(terrainCavityPixels(surfaceFor(basin), basin), 20, 20)[1],
    ).toBeLessThan(128);
  });

  it("clamps a difference larger than its range", () => {
    const spike = gridOf((x, y) => (x === 20 && y === 20 ? 1 : 0.1));
    const bytes = terrainCavityPixels(surfaceFor(spike), spike);
    expect(at(bytes, 20, 20)[0]).toBe(255);
  });

  it("wets land next to the sea and not land far from it", () => {
    const shore = gridOf((x) => (x < 20 ? 0 : 0.5));
    const bytes = terrainCavityPixels(surfaceFor(shore), shore);
    expect(at(bytes, 20, 20)[3]).toBeGreaterThan(0);
    expect(at(bytes, 40, 20)[3]).toBe(0);
    // The sea itself reads as mostly sea.
    expect(at(bytes, 5, 20)[3]).toBe(255);
  });

  it("marks ground near a steep face and not ground far from one", () => {
    const step = gridOf((x) => (x < 20 ? 0.2 : 1));
    const bytes = terrainCavityPixels(surfaceFor(step), step);
    expect(at(bytes, 19, 20)[2]).toBeGreaterThan(0);
    expect(at(bytes, 2, 20)[2]).toBe(0);
    expect(at(bytes, 38, 20)[2]).toBe(0);
  });

  it("takes the fields from the heights it is given and the sea from the grid", () => {
    const grid = gridOf(() => 0.5);
    const gully = gridOf((x) => (x === 20 ? 0.4 : 0.5));
    const surface = surfaceFor(grid);
    const bytes = terrainCavityPixels(surface, grid, undefined, gully);
    expect(at(bytes, 20, 20)[0]).toBeLessThan(128);
    expect(at(bytes, 20, 20)[3]).toBe(0);
  });
});

describe("terrainShorePixels", () => {
  it("puts the water line at 128 and tells either side apart to the range", () => {
    const distance = new Float32Array([
      0,
      1,
      -1,
      SHORE_RANGE,
      -SHORE_RANGE,
      SHORE_RANGE * 3,
      -SHORE_RANGE * 3,
    ]);
    const bytes = terrainShorePixels(distance, new Float32Array(7));
    const red = Array.from({ length: 7 }, (_, i) => bytes[i * 2]);
    expect(red[0]).toBe(128);
    expect(red[1]).toBeGreaterThan(128);
    expect(red[2]).toBeLessThan(128);
    expect(red[3]).toBe(255);
    expect(red[4]).toBe(1);
    expect(red[5]).toBe(255);
    expect(red[6]).toBe(1);
    // As the shader reads it back.
    const back = (byte: number) => ((byte - 128) / 127) * SHORE_RANGE;
    expect(Math.abs(back(red[1]) - 1)).toBeLessThan(SHORE_RANGE / 127);
    expect(Math.abs(back(red[2]) + 1)).toBeLessThan(SHORE_RANGE / 127);
  });

  it("keeps the fine steps of depth for the shallows", () => {
    const depth = new Float32Array([0, 0.05, 0.1, 1, 8, 1000, -2]);
    const bytes = terrainShorePixels(new Float32Array(7), depth);
    const green = Array.from({ length: 7 }, (_, i) => bytes[i * 2 + 1]);
    expect(green[0]).toBe(0);
    expect(green[6]).toBe(0);
    expect(green[2]).toBeGreaterThan(green[1]);
    expect(green[1]).toBeGreaterThan(green[0]);
    expect(green[5]).toBeGreaterThan(green[4]);
    // As the shader reads it back: depth is the share over what is left.
    const back = (byte: number) => byte / 255 / (1 - byte / 255);
    expect(Math.abs(back(green[1]) - 0.05)).toBeLessThan(0.005);
    expect(Math.abs(back(green[3]) - 1)).toBeLessThan(0.02);
  });
});

describe("terrainMarginPixels", () => {
  it("covers half the furthest top-down view past the edge", () => {
    // 28 locations: the sheet is playExtentFor(28) across and the furthest
    // zoom is the galaxy view's 220, which beats the sheet's own fit.
    const sheet = playExtentFor(28);
    const reach = (220 * Math.tan((VIEW_FOV_DEGREES * Math.PI) / 360)) / sheet;
    expect(terrainMarginPixels(28, 512)).toBe(Math.ceil(reach * 0.5 * 512));
  });

  it("reaches a smaller share of a large map, whose fit sets the zoom", () => {
    expect(terrainMarginPixels(400, 512) / 512).toBeLessThan(
      terrainMarginPixels(28, 512) / 512,
    );
  });
});

describe("the ground past the sheet's edge", () => {
  // A 4 by 4 map with a 2 pixel margin, rising from west to east.
  const margin = 2;
  const across = 4 + 2 * margin;
  const extended: HeightGrid = {
    data: Float32Array.from(
      { length: across * across },
      (_, i) => (i % across) / (across - 1),
    ),
    width: across,
    height: across,
  };
  const mapGrid: HeightGrid = {
    data: Float32Array.from({ length: 16 }, (_, i) => {
      const x = (i % 4) + margin;
      return x / (across - 1);
    }),
    width: 4,
    height: 4,
  };
  const s = createTerrainSurface(
    { width: 90, height: 90, heightScale: 30 },
    90,
    mapGrid,
  );
  const m = createMarginSurface(s, extended, margin);

  it("reads the sheet's own heights on the sheet", () => {
    for (const [mx, my] of [
      [0, 0],
      [45, 20],
      [90, 90],
    ]) {
      const [x, z] = s.mapToWorldXZ(mx, my);
      expect(m.heightAtWorld(x, z)).toBeCloseTo(s.groundHeightAt(mx, my));
    }
  });

  it("keeps the camera clear of hills past the edge", () => {
    // A hill just past the east edge, higher than the sheet's edge there.
    const hill: HeightGrid = {
      data: Float32Array.from(extended.data, (v, i) =>
        i % across === across - 1 ? 1 : v,
      ),
      width: across,
      height: across,
    };
    const withHill = createMarginSurface(s, hill, margin);
    const x = 45 + 60;
    expect(cameraFloorAt(s, x, 0)).toBeCloseTo(
      s.groundHeightAt(90, 45) + CAMERA_CLEARANCE,
    );
    expect(cameraFloorAt(s, x, 0, withHill)).toBeCloseTo(30 + CAMERA_CLEARANCE);
  });

  it("reaches the margin's pixels past every side", () => {
    // Three map pixels span the 90 unit sheet, so two pixels reach 60.
    expect(m.reachX).toBeCloseTo(60);
    expect(m.reachZ).toBeCloseTo(60);
    expect(m.heightAtWorld(-45 - 60, 0)).toBeCloseTo(0);
  });

  it("joins the sheet at its own edge vertices, with no cell over it", () => {
    const geo = marginGeometry(s, m);
    const at = (v: number) => Array.from(geo.positions.slice(v * 3, v * 3 + 3));
    const count = geo.positions.length / 3;
    // Every sheet edge vertex is in the ring, at the sheet's height.
    const cols = s.segmentsX + 1;
    for (let j = 0; j <= s.segmentsY; j++) {
      for (let i = 0; i <= s.segmentsX; i++) {
        if (i > 0 && i < s.segmentsX && j > 0 && j < s.segmentsY) continue;
        const [x, z] = s.mapToWorldXZ(
          (i / s.segmentsX) * s.width,
          (j / s.segmentsY) * s.height,
        );
        const y = s.vertexHeights[j * cols + i];
        let found = false;
        for (let v = 0; v < count && !found; v++) {
          const [px, py, pz] = at(v);
          found =
            Math.abs(px - x) < 1e-4 &&
            Math.abs(pz - z) < 1e-4 &&
            Math.abs(py - y) < 1e-6;
        }
        expect(found).toBe(true);
      }
    }
    // No triangle's centre lies inside the sheet.
    for (let t = 0; t < geo.index.length; t += 3) {
      const [a, b, c] = [geo.index[t], geo.index[t + 1], geo.index[t + 2]];
      const cx = (at(a)[0] + at(b)[0] + at(c)[0]) / 3;
      const cz = (at(a)[2] + at(b)[2] + at(c)[2]) / 3;
      expect(Math.abs(cx) < 45 && Math.abs(cz) < 45).toBe(false);
    }
    // And it reaches the margin's edge.
    const xs = Array.from({ length: count }, (_, v) => at(v)[0]);
    expect(Math.min(...xs)).toBeCloseTo(-45 - 60);
    expect(Math.max(...xs)).toBeCloseTo(45 + 60);
  });

  it("places the sheet's corners on the map's pixels in the wider picture", () => {
    const geo = marginGeometry(s, m);
    const count = geo.positions.length / 3;
    for (let v = 0; v < count; v++) {
      const x = geo.positions[v * 3];
      const z = geo.positions[v * 3 + 2];
      if (Math.abs(x + 45) < 1e-4 && Math.abs(z + 45) < 1e-4) {
        // The map starts `margin` pixels into a picture `across` wide.
        expect(geo.uvs[v * 2]).toBeCloseTo(margin / across);
        expect(geo.uvs[v * 2 + 1]).toBeCloseTo(margin / across);
      }
    }
  });
});

describe("terrain camera limits", () => {
  const s = createTerrainSurface(
    { width: 2000, height: 1000, heightScale: 400 },
    100,
    peak,
  );

  it("allows a straight down view and stops short of the horizon", () => {
    const limits = terrainCameraLimits(s, 50);
    expect(limits.minPolarAngle).toBe(0);
    expect(limits.maxPolarAngle).toBeLessThan(Math.PI / 2);
  });

  it("zooms out far enough to fit the sheet, never less than the galaxy", () => {
    expect(terrainCameraLimits(s, 50).maxDistance).toBe(220);
    const wide = createTerrainSurface({ width: 10, height: 10 }, 400);
    const fit = 400 / (2 * Math.tan((25 * Math.PI) / 180));
    expect(terrainCameraLimits(wide, 50).maxDistance).toBeCloseTo(fit * 1.25);
    expect(terrainCameraLimits(wide, 50).minDistance).toBe(12);
  });

  it("clamps a pan to the sheet", () => {
    expect(clampPanToSheet(s, 0, 0)).toEqual([0, 0]);
    expect(clampPanToSheet(s, 500, -500)).toEqual([50, -25]);
    expect(clampPanToSheet(s, -500, 500)).toEqual([-50, 25]);
  });

  it("keeps the camera a clearance above the ground beneath it", () => {
    expect(cameraFloorAt(s, 0, 0)).toBeCloseTo(20 + CAMERA_CLEARANCE);
    expect(cameraFloorAt(s, -50, -25)).toBe(CAMERA_CLEARANCE);
    // Off the sheet the floor follows the nearest edge.
    expect(cameraFloorAt(s, 900, 0)).toBe(CAMERA_CLEARANCE);
  });
});

describe("globe camera limits", () => {
  const radius = 200;
  const vertical = (25 * Math.PI) / 180;

  it("zooms out until the planet fits a wide window's height", () => {
    const limits = globeCameraLimits(radius, 50, 16 / 9);
    expect(limits.maxDistance).toBeCloseTo(
      radius * (1.25 / Math.sin(vertical) - 1),
    );
    // From there the planet, with its margin, just fills the view's height.
    expect((radius + limits.maxDistance) * Math.sin(vertical)).toBeCloseTo(
      radius * 1.25,
    );
  });

  it("fits a tall narrow window's width instead, from further out", () => {
    const aspect = 0.5;
    const horizontal = Math.atan(aspect * Math.tan(vertical));
    const narrow = globeCameraLimits(radius, 50, aspect);
    expect(narrow.maxDistance).toBeCloseTo(
      radius * (1.25 / Math.sin(horizontal) - 1),
    );
    expect(narrow.maxDistance).toBeGreaterThan(
      globeCameraLimits(radius, 50, 16 / 9).maxDistance,
    );
  });

  it("keeps the terrain map's nearest zoom and straight down view", () => {
    const limits = globeCameraLimits(radius, 50, 1.5);
    expect(limits.minDistance).toBe(12);
    expect(limits.minPolarAngle).toBe(0);
  });

  it("levels the tilt out in a straight line as the camera rises", () => {
    const limits = globeCameraLimits(radius, 50, 1.5);
    const flat = terrainCameraLimits(
      createTerrainSurface({ width: 10, height: 10 }, 100),
      50,
    );
    const { minDistance, maxDistance } = limits;
    expect(globeMaxPolarAt(limits, minDistance)).toBe(flat.maxPolarAngle);
    expect(
      globeMaxPolarAt(limits, (minDistance + maxDistance) / 2),
    ).toBeCloseTo(flat.maxPolarAngle / 2);
    expect(globeMaxPolarAt(limits, maxDistance)).toBe(0);
    // Past the furthest zoom, as the intro and the framed overview may be.
    expect(globeMaxPolarAt(limits, maxDistance * 2)).toBe(0);
    expect(globeMaxPolarAt(limits, 1)).toBe(flat.maxPolarAngle);
  });
});

describe("terrainSpecOf", () => {
  it("is undefined without a terrain or with an unusable size", () => {
    expect(terrainSpecOf({})).toBeUndefined();
    expect(
      terrainSpecOf({ terrain: { image: "a.png", width: 0, height: 10 } }),
    ).toBeUndefined();
    expect(
      terrainSpecOf({
        terrain: { image: "a.png", width: 10, height: Number.NaN },
      }),
    ).toBeUndefined();
  });

  it("returns a usable terrain", () => {
    const terrain = { image: "a.png", width: 10, height: 20 };
    expect(terrainSpecOf({ terrain })).toBe(terrain);
  });
});

describe("layoutStrategicMap", () => {
  const nodes = [
    { id: "a", pos: [0, 0] as [number, number] },
    { id: "b", pos: [10, 0] as [number, number] },
    { id: "c", pos: [5, 4] as [number, number] },
  ];

  it("lays a galaxy out exactly as layoutNodes does", () => {
    const extent = playExtentFor(nodes.length);
    const expected = layoutNodes(nodes, extent);
    const laid = layoutStrategicMap({ nodes });
    expect(laid.surface).toBeUndefined();
    expect(laid.skin).toBe("galaxy");
    expect(laid.extent).toBe(extent);
    expect(laid.positions).toEqual(expected);
    expect(laid.bounds).toEqual(playBounds(expected.values()));
  });

  it("draws a land style that has no terrain as the flat chart", () => {
    for (const skin of ["cities", "territories"] as const) {
      const laid = layoutStrategicMap({ nodes, theme: { skin } });
      expect(laid.surface).toBeUndefined();
      expect(laid.skin).toBe("theatre");
    }
  });

  it("lays a theatre map out as before, flattened", () => {
    const extent = playExtentFor(nodes.length);
    const expected = layoutNodes(nodes, extent);
    for (const p of expected.values()) p[1] = 0;
    const laid = layoutStrategicMap({ nodes, theme: { skin: "theatre" } });
    expect(laid.surface).toBeUndefined();
    expect(laid.skin).toBe("theatre");
    expect(laid.positions).toEqual(expected);
    expect(laid.bounds).toEqual(playBounds(expected.values()));
  });

  it("takes the old path when the terrain is unusable", () => {
    const laid = layoutStrategicMap({
      nodes,
      terrain: { image: "a.png", width: 0, height: 0 },
    });
    expect(laid.surface).toBeUndefined();
    expect(laid.positions).toEqual(
      layoutNodes(nodes, playExtentFor(nodes.length)),
    );
  });

  it("places nodes on a terrain by map units, at ground height", () => {
    const terrain = {
      image: "a.png",
      width: 1000,
      height: 1000,
      heightScale: 100,
    };
    const laid = layoutStrategicMap(
      {
        nodes: [
          { id: "corner", pos: [0, 0] },
          { id: "summit", pos: [500, 500] },
        ],
        terrain,
        theme: { skin: "galaxy" },
      },
      peak,
    );
    const extent = playExtentFor(2);
    expect(laid.surface).toBeDefined();
    expect(laid.skin).toBe("theatre");
    expect(laid.bounds).toEqual(laid.surface?.bounds);
    const corner = laid.positions.get("corner");
    const summit = laid.positions.get("summit");
    expect(corner?.[0]).toBeCloseTo(-extent / 2);
    expect(corner?.[1]).toBeCloseTo(MARKER_LIFT);
    expect(corner?.[2]).toBeCloseTo(-extent / 2);
    expect(summit?.[0]).toBeCloseTo(0);
    expect(summit?.[1]).toBeCloseTo((100 * extent) / 1000 + MARKER_LIFT);
    expect(summit?.[2]).toBeCloseTo(0);
  });

  it("returns the centre and scale of a map with no terrain, and none for land", () => {
    const extent = playExtentFor(nodes.length);
    expect(layoutStrategicMap({ nodes }).fit).toEqual(fitNodes(nodes, extent));
    expect(
      layoutStrategicMap({ nodes, theme: { skin: "theatre" } }).fit,
    ).toEqual(fitNodes(nodes, extent));
    expect(
      layoutStrategicMap({
        nodes,
        terrain: { image: "a.png", width: 1000, height: 1000 },
      }).fit,
    ).toBeUndefined();
  });

  it("is flat on a terrain with no heights", () => {
    const laid = layoutStrategicMap({
      nodes: [{ id: "n", pos: [250, 750] }],
      terrain: { image: "a.png", width: 1000, height: 1000 },
    });
    expect(laid.surface?.maxHeight).toBe(0);
    expect(laid.positions.get("n")?.[1]).toBe(MARKER_LIFT);
  });
});
