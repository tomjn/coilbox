import { describe, expect, it } from "vitest";
import type { ReplayTrackUnitType } from "../bindings";
import { STATUS_FLAG } from "../replayTrack/trackWindow";
import {
  DECLOAK,
  paintCircles,
  paintCirclesOnGround,
  SHIELD_BANDS,
  shieldBand,
  type UnitCircles,
} from "./circles";
import { type MapViewport, paintScene, type TeamStyle } from "./paint";
import { createMapScene, type MapScene } from "./scene";
import { fixtureHeader, recordingContext } from "./testTrack";

const BASE = fixtureHeader.unitTypes[0];

/** A shield generator, a cloaker, and a tank with neither. */
const TYPES: ReplayTrackUnitType[] = [
  { ...BASE, shieldRadius: 400, shieldPower: 3000, decloakDistance: 0 },
  { ...BASE, shieldRadius: 0, shieldPower: 0, decloakDistance: 160 },
  { ...BASE, shieldRadius: 0, shieldPower: 0, decloakDistance: 0 },
];

const BOTH: UnitCircles = { types: TYPES, shields: true, cloak: true };

/** One unit of definition `def` at elmo 500, 400. */
function oneUnit(def: number, build = 1, shield = 0, flags = 0): MapScene {
  const scene = createMapScene();
  scene.units = 1;
  scene.unitX[0] = 500;
  scene.unitZ[0] = 400;
  scene.unitFz[0] = 1;
  scene.unitAcross[0] = 8;
  scene.unitAlong[0] = 8;
  scene.unitDef[0] = def;
  scene.unitBuild[0] = build;
  scene.unitShield[0] = shield;
  scene.unitFlags[0] = flags;
  return scene;
}

const VIEW: MapViewport = {
  width: 1000,
  height: 1000,
  scale: 0.5,
  pixelRatio: 2,
  originX: 100,
  originZ: 0,
  zoom: 1,
};

/** The colours of the circles stroked. */
function stroked(ctx: ReturnType<typeof recordingContext>): unknown[] {
  return ctx.calls.filter((c) => c.op === "stroke").map((c) => c.strokeStyle);
}

describe("shieldBand", () => {
  it("runs from nearly empty to full", () => {
    expect(shieldBand(0)).toBe(0);
    expect(shieldBand(0.2)).toBe(0);
    expect(shieldBand(0.5)).toBe(2);
    expect(shieldBand(1)).toBe(SHIELD_BANDS.length - 1);
  });
});

describe("paintCircles on the flat map", () => {
  it("draws a shield at half charge in the half charge colour, at its radius", () => {
    const ctx = recordingContext();
    const counts = paintCircles(ctx, oneUnit(0, 1, 0.5), BOTH, VIEW);
    expect(counts).toEqual({ shields: 1, decloaks: 0 });
    expect(stroked(ctx)).toEqual(["rgba(125, 211, 252, 0.8)"]);
    const arcs = ctx.calls.filter((c) => c.op === "arc");
    expect(arcs.map((c) => c.args.slice(0, 3))).toEqual([
      [(500 - 100) * 0.5, 400 * 0.5, 400 * 0.5],
    ]);
  });

  it("draws a full shield blue and a drained one red", () => {
    const full = recordingContext();
    paintCircles(full, oneUnit(0, 1, 1), BOTH, VIEW);
    expect(stroked(full)).toEqual([SHIELD_BANDS[3]]);
    const drained = recordingContext();
    paintCircles(drained, oneUnit(0, 1, 0), BOTH, VIEW);
    expect(stroked(drained)).toEqual([SHIELD_BANDS[0]]);
  });

  it("draws nothing for a shield still under construction", () => {
    const ctx = recordingContext();
    const counts = paintCircles(ctx, oneUnit(0, 0.6, 1), BOTH, VIEW);
    expect(counts).toEqual({ shields: 0, decloaks: 0 });
    expect(ctx.count("stroke")).toBe(0);
  });

  it("draws a cloaked unit's decloak radius dashed, and none when it is not cloaked", () => {
    const ctx = recordingContext();
    const counts = paintCircles(
      ctx,
      oneUnit(1, 1, 0, STATUS_FLAG.cloaked),
      BOTH,
      VIEW,
    );
    expect(counts).toEqual({ shields: 0, decloaks: 1 });
    expect(stroked(ctx)).toEqual([DECLOAK]);
    expect(ctx.calls.find((c) => c.op === "arc")?.args[2]).toBe(160 * 0.5);
    const dashes = ctx.calls
      .filter((c) => c.op === "setLineDash")
      .map((c) => c.args[0]);
    expect(dashes).toContainEqual([8, 8]);

    const visible = recordingContext();
    paintCircles(visible, oneUnit(1), BOTH, VIEW);
    expect(visible.count("stroke")).toBe(0);
  });

  it("draws none for a carried unit", () => {
    const ctx = recordingContext();
    paintCircles(
      ctx,
      oneUnit(1, 1, 0, STATUS_FLAG.cloaked | STATUS_FLAG.carried),
      BOTH,
      VIEW,
    );
    expect(ctx.count("stroke")).toBe(0);
  });

  it("draws only the kind switched on", () => {
    const scene = oneUnit(0, 1, 1, STATUS_FLAG.cloaked);
    scene.units = 2;
    scene.unitDef[1] = 1;
    scene.unitBuild[1] = 1;
    scene.unitFlags[1] = STATUS_FLAG.cloaked;
    const shields = recordingContext();
    paintCircles(shields, scene, { ...BOTH, cloak: false }, VIEW);
    expect(stroked(shields)).toEqual([SHIELD_BANDS[3]]);
    const cloak = recordingContext();
    paintCircles(cloak, scene, { ...BOTH, shields: false }, VIEW);
    expect(stroked(cloak)).toEqual([DECLOAK]);
  });

  it("draws nothing without the unit type's facts, or for a type with no shield", () => {
    const ctx = recordingContext();
    paintCircles(ctx, oneUnit(0, 1, 1), { ...BOTH, types: [] }, VIEW);
    paintCircles(ctx, oneUnit(2, 1, 1, STATUS_FLAG.cloaked), BOTH, VIEW);
    paintCircles(ctx, oneUnit(0, 1, 1), null, VIEW);
    expect(ctx.count("stroke")).toBe(0);
  });

  it("leaves out a circle too small on screen to see", () => {
    const ctx = recordingContext();
    // 400 elmos at 0.02 is 8 canvas pixels, under the 6 CSS pixels at 2x.
    paintCircles(ctx, oneUnit(0, 1, 1), BOTH, { ...VIEW, scale: 0.02 });
    expect(ctx.count("stroke")).toBe(0);
  });

  it("is drawn by paintScene before the units, so a unit inside shows", () => {
    const teams = new Map<number, TeamStyle>([
      [0, { fill: "rgb(255, 0, 0)", edge: "#000" }],
    ]);
    const ctx = recordingContext();
    const counts = paintScene(
      ctx,
      oneUnit(0, 1, 1),
      VIEW,
      teams,
      null,
      null,
      null,
      false,
      null,
      BOTH,
    );
    expect(counts.circles.shields).toBe(1);
    const circle = ctx.calls.findIndex(
      (c) => c.op === "stroke" && c.strokeStyle === SHIELD_BANDS[3],
    );
    const unit = ctx.calls.findIndex(
      (c) => c.op === "fill" && c.fillStyle === "rgb(255, 0, 0)",
    );
    expect(circle).toBeGreaterThanOrEqual(0);
    expect(unit).toBeGreaterThan(circle);
  });
});

describe("paintCirclesOnGround", () => {
  it("puts each point of a shield its radius from the unit on the ground", () => {
    const ctx = recordingContext();
    const asked: [number, number][] = [];
    const counts = paintCirclesOnGround(
      ctx,
      oneUnit(0, 1, 0.5),
      BOTH,
      (x, z, out) => {
        asked.push([x, z]);
        out.x = x;
        out.y = z;
        return true;
      },
      (_i, elmos) => elmos,
      1,
    );
    expect(counts.shields).toBe(1);
    expect(asked.length).toBeGreaterThan(8);
    for (const [x, z] of asked) {
      expect(Math.hypot(x - 500, z - 400)).toBeCloseTo(400);
    }
    expect(stroked(ctx)).toEqual([SHIELD_BANDS[2]]);
  });

  it("draws nothing for a shield under construction, or one too far away to see", () => {
    const ctx = recordingContext();
    const at = () => true;
    paintCirclesOnGround(ctx, oneUnit(0, 0.5, 1), BOTH, at, () => 100, 1);
    paintCirclesOnGround(ctx, oneUnit(0, 1, 1), BOTH, at, () => 2, 1);
    expect(ctx.count("stroke")).toBe(0);
  });
});
