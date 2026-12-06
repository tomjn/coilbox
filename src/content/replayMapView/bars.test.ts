import { describe, expect, it } from "vitest";
import { BUILD_BAR, HEALTH_BARS, healthBand, LEAST_BAR_WIDTH } from "./bars";
import { type MapViewport, paintScene, type TeamStyle } from "./paint";
import { createMapScene, type MapScene } from "./scene";
import { recordingContext } from "./testTrack";

const TEAMS = new Map<number, TeamStyle>([
  [0, { fill: "rgb(255, 0, 0)", edge: "#000" }],
]);

/** The whole of a 1,000 elmo map on a 1,000 pixel canvas: a pixel an elmo. */
const VIEW: MapViewport = {
  width: 1000,
  height: 1000,
  scale: 1,
  pixelRatio: 1,
  originX: 0,
  originZ: 0,
  zoom: 1,
};

/** One unit in the middle of the map, `half` elmos each way. */
function oneUnit(half: number, health: number, build = 1): MapScene {
  const scene = createMapScene();
  scene.units = 1;
  scene.unitX[0] = 500;
  scene.unitZ[0] = 500;
  scene.unitFz[0] = 1;
  scene.unitAcross[0] = half;
  scene.unitAlong[0] = half;
  scene.unitHealth[0] = health;
  scene.unitBuild[0] = build;
  scene.unitSerial[0] = 1;
  return scene;
}

function paint(scene: MapScene, bars = true) {
  const ctx = recordingContext();
  const counts = paintScene(ctx, scene, VIEW, TEAMS, null, null, null, bars);
  // The units are outlines, so every rect is a bar or its back.
  const rects = ctx.calls.filter((c) => c.op === "rect");
  const fills = ctx.calls
    .filter((c) => c.op === "fill")
    .map((c) => c.fillStyle);
  return { counts, rects, fills };
}

describe("health and build bars", () => {
  it("draws a half length bar for a unit at half health, and none at full health", () => {
    // 20 elmos across at a pixel an elmo, so the bar is 20 pixels long.
    const half = paint(oneUnit(10, 0.5));
    expect(half.counts.bars).toEqual({ health: 1, build: 0 });
    const widths = half.rects.map((c) => c.args[2]);
    expect(widths).toContain(10);
    // Its back is the whole length, and a pixel more for its edge.
    expect(widths).toContain(21);

    const full = paint(oneUnit(10, 1));
    expect(full.counts.bars).toEqual({ health: 0, build: 0 });
    expect(full.rects).toHaveLength(0);
  });

  it("gives a unit under construction a build bar below its health bar", () => {
    const { counts, rects, fills } = paint(oneUnit(10, 0.3, 0.6));
    expect(counts.bars).toEqual({ health: 1, build: 1 });
    const filled = rects.filter((c) => c.args[2] !== 21);
    const [health, build] = [...filled].sort((a, b) => a.args[1] - b.args[1]);
    expect(health.args[2]).toBeCloseTo(6);
    expect(build.args[2]).toBeCloseTo(12);
    expect(fills).toContain(BUILD_BAR);
    expect(fills).toContain(HEALTH_BARS[1]);
  });

  it("colours health green, then amber, then red as it falls", () => {
    expect(HEALTH_BARS[healthBand(0.9)]).toBe(HEALTH_BARS[2]);
    expect(healthBand(0.4)).toBe(1);
    expect(healthBand(0.1)).toBe(0);
  });

  it("keeps a small unit's bar long enough to read", () => {
    // 4 elmos each way is 8 pixels across, under the least a bar is.
    const { rects } = paint(oneUnit(4, 0.5));
    expect(rects.map((c) => c.args[2])).toContain(LEAST_BAR_WIDTH / 2);
  });

  it("draws no bars for a unit too small on screen, or with the switch off", () => {
    expect(paint(oneUnit(1, 0.5)).counts.bars.health).toBe(0);
    expect(paint(oneUnit(10, 0.5), false).counts.bars.health).toBe(0);
    expect(paint(oneUnit(10, 0.5), false).rects).toHaveLength(0);
  });
});
