import { describe, expect, it } from "vitest";
import fixture from "../fixtures/replay-track-window.json";
import { forEachTargetIn, type TargetMark } from "../replayTrack/targets";
import { TARGET_KIND, type TrackWindow } from "../replayTrack/trackWindow";
import { storedLines } from "../unitMapTargets";
import { type MapViewport, paintScene, type TeamStyle } from "./paint";
import { collectScene, createMapScene, type MapScene } from "./scene";
import { NO_LINES, paintTargets, type TargetLines } from "./targets";
import { recordingContext, testTrack } from "./testTrack";

const TEAMS = new Map<number, TeamStyle>([
  [0, { fill: "rgb(255, 0, 0)", edge: "#000" }],
  [1, { fill: "rgb(0, 0, 255)", edge: "#000" }],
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

const WEAPONS: TargetLines = { ...NO_LINES, weapons: true };

function indexOfSerial(scene: MapScene, serial: number): number {
  for (let i = 0; i < scene.units; i++) {
    if (scene.unitSerial[i] === serial) return i;
  }
  return -1;
}

/** The segments a picture stroked, as `[x1, y1, x2, y2]`, with the stroke's
 *  colour and whether it was dashed. */
function strokedLines(scene: MapScene, lines: TargetLines, alone = true) {
  const ctx = recordingContext();
  // Alone, only the lines are painted, and not the units' own outlines.
  const counts = alone
    ? {
        targets: paintTargets(ctx, scene, TEAMS, 1, lines, (l, out) => {
          const from = scene.lineFrom[l];
          out.fromX = scene.unitX[from];
          out.fromY = scene.unitZ[from];
          out.toX = scene.lineToX[l];
          out.toY = scene.lineToZ[l];
          return true;
        }),
      }
    : paintScene(
        ctx,
        scene,
        VIEW,
        TEAMS,
        null,
        null,
        null,
        false,
        null,
        null,
        null,
        lines,
      );
  const segments: { at: number[]; colour: string; dashed: boolean }[] = [];
  let from: number[] | null = null;
  let dashed = false;
  let pending: number[][] = [];
  for (const c of ctx.calls) {
    if (c.op === "setLineDash") {
      dashed = ((c.args as unknown as number[][])[0]?.length ?? 0) > 0;
    } else if (c.op === "beginPath") {
      pending = [];
    } else if (c.op === "moveTo") {
      from = c.args;
    } else if (c.op === "lineTo" && from) {
      pending.push([...from, ...c.args]);
      from = c.args;
    } else if (c.op === "stroke") {
      for (const at of pending) {
        segments.push({ at, colour: c.strokeStyle, dashed });
      }
      pending = [];
    }
  }
  return { counts, segments };
}

/** Three units in a row: 0 shoots 1, 1 builds a place, 2 shoots 0. */
function threeUnits(): MapScene {
  const scene = createMapScene();
  scene.units = 3;
  for (let i = 0; i < 3; i++) {
    scene.unitX[i] = 100 + i * 100;
    scene.unitZ[i] = 500;
    scene.unitFz[i] = 1;
    scene.unitBuild[i] = 1;
    scene.unitHealth[i] = 1;
    scene.unitSerial[i] = 10 + i;
    scene.unitTeam[i] = i === 2 ? 1 : 0;
  }
  scene.lines = 3;
  scene.lineFrom.set([0, 1, 2]);
  scene.lineTo.set([1, -1, 0]);
  scene.lineToX.set([200, 250, 100]);
  scene.lineToZ.set([500, 700, 500]);
  scene.lineBuilder.set([0, 1, 0]);
  return scene;
}

describe("lines to targets", () => {
  it("draws a line from a unit to its unit target's position at the frame shown", async () => {
    const shot = fixture.target.find((t) => t.kind === TARGET_KIND.unit);
    if (!shot?.targetSerial && shot?.targetSerial !== 0) {
      throw new Error("the fixture has no unit target");
    }
    const track = testTrack();
    await track.seek(shot.frame);
    const scene = createMapScene();
    expect(collectScene(track.handle, shot.frame, scene, false, true)).toBe(
      true,
    );
    const from = indexOfSerial(scene, shot.serial);
    const to = indexOfSerial(scene, shot.targetSerial);
    expect(from).toBeGreaterThanOrEqual(0);
    expect(to).toBeGreaterThanOrEqual(0);

    const { counts, segments } = strokedLines(scene, WEAPONS, false);
    expect(counts.targets.weapons).toBeGreaterThan(0);
    const line = segments.find(
      (s) =>
        s.at[0] === scene.unitX[from] &&
        s.at[1] === scene.unitZ[from] &&
        s.at[2] === scene.unitX[to] &&
        s.at[3] === scene.unitZ[to],
    );
    expect(line).toBeDefined();
    expect(line?.dashed).toBe(false);
    // With the switch off the line is gone.
    const off = strokedLines(scene, NO_LINES, false);
    expect(off.counts.targets.weapons).toBe(0);
  });

  it("collects no lines with every switch off", async () => {
    const shot = fixture.target[0];
    const track = testTrack();
    await track.seek(shot.frame);
    const scene = createMapScene();
    collectScene(track.handle, shot.frame, scene, false, false);
    expect(scene.lines).toBe(0);
  });

  it("draws weapon lines solid and builder lines dashed, each in the doer's team colour", () => {
    const both = strokedLines(threeUnits(), {
      weapons: true,
      builders: true,
      selected: null,
    });
    expect(both.counts.targets).toEqual({ weapons: 2, builders: 1 });
    const builder = both.segments.find((s) => s.dashed);
    expect(builder?.at).toEqual([200, 500, 250, 700]);
    expect(builder?.colour).toBe("rgb(255, 0, 0)");
    const fromBlue = both.segments.find((s) => s.at[0] === 300);
    expect(fromBlue?.colour).toBe("rgb(0, 0, 255)");
    expect(fromBlue?.dashed).toBe(false);

    const weapons = strokedLines(threeUnits(), WEAPONS);
    expect(weapons.counts.targets).toEqual({ weapons: 2, builders: 0 });
    expect(strokedLines(threeUnits(), NO_LINES).segments).toHaveLength(0);
  });

  it("draws only a selected unit's lines and the lines aimed at it, whatever the switches say", () => {
    // Unit 10 shoots 11 and is shot by 12. 11's builder line is neither.
    const { counts, segments } = strokedLines(threeUnits(), {
      ...NO_LINES,
      selected: 10,
    });
    expect(counts.targets).toEqual({ weapons: 2, builders: 0 });
    expect(segments.map((s) => s.at[0]).sort()).toEqual([100, 300]);
  });
});

describe("forEachTargetIn", () => {
  /** One unit with three weapons and builder work, all on one place. */
  function oneUnitWindow(): TrackWindow {
    const n = 4;
    return {
      unitCount: 1,
      unitSerial: new Uint32Array([7]),
      unitFirst: new Uint32Array([0]),
      unitLast: new Uint32Array([100]),
      unitTargetStart: new Uint32Array([0, n]),
      targetWeapon: new Uint8Array([1, 2, 3, 0]),
      targetKeyStart: new Uint32Array([0, 1, 2, 3, 4]),
      // Weapon 3 takes aim only at frame 60.
      targetFrame: new Uint32Array([10, 10, 60, 10]),
      targetKind: new Uint8Array(n).fill(TARGET_KIND.position),
      targetReference: new Uint32Array(n),
      targetX: new Float32Array([300, 300, 300, 300]),
      targetZ: new Float32Array([400, 400, 400, 400]),
      targetBuildPower: new Uint8Array(n),
    } as unknown as TrackWindow;
  }

  const visits = (frame: number) => {
    const seen: TargetMark[] = [];
    forEachTargetIn(oneUnitWindow(), fixture.header.features, frame, (t) =>
      seen.push({ ...t }),
    );
    return seen;
  };

  it("visits several weapons on one target once, and builder work as well", () => {
    expect(visits(20)).toEqual([
      { from: 7, to: -1, builder: false, x: 300, z: 400 },
      { from: 7, to: -1, builder: true, x: 300, z: 400 },
    ]);
  });

  it("has no target before a weapon's first key", () => {
    expect(visits(5)).toEqual([]);
  });
});

describe("the Targets and Builder work switches", () => {
  it("start off when nothing is stored, and stay as chosen after", () => {
    expect(storedLines(null)).toBe(false);
    expect(storedLines("off")).toBe(false);
    expect(storedLines("on")).toBe(true);
  });
});
