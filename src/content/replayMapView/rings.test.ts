import { describe, expect, it } from "vitest";
import type { ReplayTrackUnitType } from "../bindings";
import { type MapViewport, paintScene, type TeamStyle } from "./paint";
import {
  paintRings,
  paintRingsOnGround,
  RING_STYLES,
  rangeRings,
} from "./rings";
import { createMapScene, type MapScene } from "./scene";
import { fixtureHeader, recordingContext } from "./testTrack";

const BASE = fixtureHeader.unitTypes[0];

function type(
  maxWeaponRange: number,
  sightDistance: number,
  radarDistance: number,
): ReplayTrackUnitType {
  return { ...BASE, maxWeaponRange, sightDistance, radarDistance };
}

/** A tank, a scout with no weapon and no radar, and a radar tower. */
const TYPES = [type(430, 660, 0), type(0, 500, 0), type(0, 720, 2100)];

/** One unit of serial 7 at elmo 500, 400. */
function oneUnit(): MapScene {
  const scene = createMapScene();
  scene.units = 1;
  scene.unitX[0] = 500;
  scene.unitZ[0] = 400;
  scene.unitFz[0] = 1;
  scene.unitAcross[0] = 8;
  scene.unitAlong[0] = 8;
  scene.unitBuild[0] = 1;
  scene.unitSerial[0] = 7;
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

describe("rangeRings", () => {
  it("takes each ring's radius from the unit type's facts", () => {
    expect(rangeRings(TYPES, 7, 0)).toEqual({
      serial: 7,
      rings: [
        { kind: "weapon", radius: 430 },
        { kind: "sight", radius: 660 },
      ],
    });
    expect(rangeRings(TYPES, 7, 2)?.rings).toEqual([
      { kind: "sight", radius: 720 },
      { kind: "radar", radius: 2100 },
    ]);
  });

  it("gives a unit with no weapon and no radar its sight ring only", () => {
    expect(rangeRings(TYPES, 3, 1)?.rings).toEqual([
      { kind: "sight", radius: 500 },
    ]);
  });

  it("gives none for a track with no unit types, or a type with no ranges", () => {
    expect(rangeRings([], 7, 0)).toBeNull();
    expect(rangeRings([type(0, 0, 0)], 7, 0)).toBeNull();
  });
});

describe("paintRings on the flat map", () => {
  it("draws each ring round the unit, its radius in elmos times the scale", () => {
    const ctx = recordingContext();
    const drawn = paintRings(ctx, oneUnit(), rangeRings(TYPES, 7, 2), VIEW);
    expect(drawn).toEqual([720 * 0.5, 2100 * 0.5]);
    const arcs = ctx.calls.filter((c) => c.op === "arc");
    expect(arcs.map((c) => c.args.slice(0, 3))).toEqual([
      [(500 - 100) * 0.5, 400 * 0.5, 360],
      [(500 - 100) * 0.5, 400 * 0.5, 1050],
    ]);
    // Each in its own style: the sight ring dashed, the radar ring dotted,
    // the dashes in canvas pixels.
    const coloured = ctx.calls.filter(
      (c) =>
        c.op === "stroke" &&
        (c.strokeStyle === RING_STYLES.sight.colour ||
          c.strokeStyle === RING_STYLES.radar.colour),
    );
    expect(coloured.map((c) => c.strokeStyle)).toEqual([
      RING_STYLES.sight.colour,
      RING_STYLES.radar.colour,
    ]);
    const dashes = ctx.calls
      .filter((c) => c.op === "setLineDash")
      .map((c) => c.args[0]);
    expect(dashes).toContainEqual(RING_STYLES.sight.dash.map((d) => d * 2));
    expect(dashes).toContainEqual(RING_STYLES.radar.dash.map((d) => d * 2));
  });

  it("draws nothing when the unit is not in the picture, as after it dies", () => {
    const ctx = recordingContext();
    expect(paintRings(ctx, oneUnit(), rangeRings(TYPES, 99, 0), VIEW)).toEqual(
      [],
    );
    expect(paintRings(ctx, oneUnit(), null, VIEW)).toEqual([]);
    expect(ctx.count("stroke")).toBe(0);
  });

  it("is drawn by paintScene when it is given rings", () => {
    const teams = new Map<number, TeamStyle>([
      [0, { fill: "rgb(255, 0, 0)", edge: "#000" }],
    ]);
    const ctx = recordingContext();
    paintScene(
      ctx,
      oneUnit(),
      VIEW,
      teams,
      null,
      null,
      null,
      false,
      rangeRings(TYPES, 7, 1),
    );
    expect(
      ctx.calls.some(
        (c) => c.op === "stroke" && c.strokeStyle === RING_STYLES.sight.colour,
      ),
    ).toBe(true);
  });
});

describe("paintRingsOnGround", () => {
  it("puts each point of a ring its radius from the unit on the ground", () => {
    const ctx = recordingContext();
    const asked: [number, number][] = [];
    const count = paintRingsOnGround(
      ctx,
      oneUnit(),
      { serial: 7, rings: [{ kind: "sight", radius: 500 }] },
      (x, z, out) => {
        asked.push([x, z]);
        out.x = x;
        out.y = z;
        return true;
      },
      1,
    );
    expect(count).toBe(1);
    expect(asked.length).toBeGreaterThan(8);
    for (const [x, z] of asked) {
      expect(Math.hypot(x - 500, z - 400)).toBeCloseTo(500);
    }
    expect(ctx.count("moveTo")).toBe(1);
  });

  it("breaks the line where a point cannot be shown", () => {
    const ctx = recordingContext();
    paintRingsOnGround(
      ctx,
      oneUnit(),
      { serial: 7, rings: [{ kind: "sight", radius: 500 }] },
      (x, z, out) => {
        out.x = x;
        out.y = z;
        // The west half is behind the camera.
        return x >= 500;
      },
      1,
    );
    // It starts east, breaks for the west half and starts again.
    expect(ctx.count("moveTo")).toBe(2);
  });
});
