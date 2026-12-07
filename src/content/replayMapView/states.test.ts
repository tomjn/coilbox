import { describe, expect, it } from "vitest";
import type { ReplayTrackHandle, UnitMark } from "../replayTrack";
import { STATUS_FLAG } from "../replayTrack/trackWindow";
import { type MapViewport, paintScene, type TeamStyle } from "./paint";
import { collectScene, createMapScene, type MapScene, unitAt } from "./scene";
import { CLOAKED_ALPHA, KNOWN_PARAM_COLOURS, paramColours } from "./states";
import { fixtureHeader, recordingContext, testTrack } from "./testTrack";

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
const COLOURS = ["rgb(1, 2, 3)", "rgb(4, 5, 6)"];

/** One unit in the middle of the map, `half` elmos each way. */
function oneUnit(half: number, flags = 0): MapScene {
  const scene = createMapScene();
  scene.units = 1;
  scene.unitX[0] = 500;
  scene.unitZ[0] = 500;
  scene.unitFz[0] = 1;
  scene.unitAcross[0] = half;
  scene.unitAlong[0] = half;
  scene.unitBuild[0] = 1;
  scene.unitFlags[0] = flags;
  scene.unitSerial[0] = 1;
  return scene;
}

function paint(scene: MapScene, states: readonly string[] | null = COLOURS) {
  const ctx = recordingContext();
  const counts = paintScene(ctx, scene, VIEW, TEAMS, null, null, states);
  return { ctx, counts };
}

describe("paramColours", () => {
  it("gives Zero-K's states their own colours and any other a colour from the list", () => {
    const colours = paramColours(["on_fire", "morphing", "slowState", "x"]);
    expect(colours[0]).toBe(KNOWN_PARAM_COLOURS.on_fire);
    expect(colours[2]).toBe(KNOWN_PARAM_COLOURS.slowState);
    expect(colours[1]).not.toBe(colours[3]);
    expect(Object.values(KNOWN_PARAM_COLOURS)).not.toContain(colours[1]);
  });
});

describe("state marks on a hand-made scene", () => {
  it("draws a cloaked unit part see-through with a dashed ring, and solid when it is not", () => {
    const cloaked = paint(oneUnit(10, STATUS_FLAG.cloaked));
    expect(cloaked.counts.states.cloaked).toBe(1);
    expect(
      cloaked.ctx.calls.some(
        (c) => c.op === "fill" && c.globalAlpha === CLOAKED_ALPHA,
      ),
    ).toBe(true);
    expect(
      cloaked.ctx.calls.some(
        (c) => c.op === "setLineDash" && (c.args[0] as unknown as []).length,
      ),
    ).toBe(true);

    const clear = paint(oneUnit(10));
    expect(clear.counts.states.cloaked).toBe(0);
    expect(clear.ctx.calls.some((c) => c.globalAlpha === CLOAKED_ALPHA)).toBe(
      false,
    );
  });

  it("marks a stunned unit only while it is stunned, and only when it is large enough", () => {
    expect(paint(oneUnit(10, STATUS_FLAG.stunned)).counts.states.stunned).toBe(
      1,
    );
    expect(paint(oneUnit(10)).counts.states.stunned).toBe(0);
    // 2 elmos at a pixel an elmo is under the 6 pixels a mark needs.
    expect(paint(oneUnit(2, STATUS_FLAG.stunned)).counts.states.stunned).toBe(
      0,
    );
  });

  it("draws a row of dots for parameters above 0, in each one's colour", () => {
    const scene = oneUnit(10);
    scene.unitParams[0] = 0b11;
    const { ctx, counts } = paint(scene);
    expect(counts.states.dots).toBe(2);
    const fills = ctx.calls
      .filter((c) => c.op === "fill")
      .map((c) => c.fillStyle);
    expect(fills).toContain(COLOURS[0]);
    expect(fills).toContain(COLOURS[1]);

    scene.unitParams[0] = 0;
    expect(paint(scene).counts.states.dots).toBe(0);
  });

  it("writes a silo's stockpile while it holds shots", () => {
    const scene = oneUnit(10);
    scene.unitStockpile[0] = 3;
    const { ctx, counts } = paint(scene);
    expect(counts.states.stockpiles).toBe(1);
    expect(ctx.calls.some((c) => c.op === "fillText" && c.text === "3")).toBe(
      true,
    );
    scene.unitStockpile[0] = 0;
    expect(paint(scene).counts.states.stockpiles).toBe(0);
  });

  it("draws nothing for any state with the marks off, and the cloaked unit solid", () => {
    const scene = oneUnit(10, STATUS_FLAG.cloaked | STATUS_FLAG.stunned);
    scene.unitStockpile[0] = 2;
    scene.unitParams[0] = 1;
    const { ctx, counts } = paint(scene, null);
    expect(counts.states).toEqual({
      cloaked: 0,
      stunned: 0,
      dots: 0,
      stockpiles: 0,
      transports: 0,
    });
    expect(ctx.calls.some((c) => c.globalAlpha === CLOAKED_ALPHA)).toBe(false);
    expect(ctx.count("fillText")).toBe(0);
  });
});

/** A handle that has the units given at every frame, with a header whose unit
 *  type 1 can carry. */
function fakeHandle(units: Partial<UnitMark>[]): ReplayTrackHandle {
  const unitTypes = [
    { ...fixtureHeader.unitTypes[0], transportCapacity: 0 },
    { ...fixtureHeader.unitTypes[0], transportCapacity: 4 },
  ];
  return {
    header: {
      ...fixtureHeader,
      unitTypes,
      unitFootprints: [
        [20, 20],
        [20, 20],
      ],
      features: { ...fixtureHeader.features, first: [], last: [] },
    },
    isReady: () => true,
    forEachUnit(_frame: number, visit: (unit: UnitMark) => void) {
      for (const u of units) {
        visit({
          serial: 0,
          def: 0,
          team: 0,
          x: 0,
          z: 0,
          fx: 0,
          fz: 1,
          health: 1,
          build: 1,
          flags: 0,
          stockpile: 0,
          shield: 0,
          params: 0,
          sight: 3,
          ...u,
        });
      }
      return true;
    },
    forEachProjectile: () => true,
    forEachExplosion: () => true,
  } as unknown as ReplayTrackHandle;
}

describe("a carried unit", () => {
  const transport = { serial: 1, def: 1, x: 500, z: 500 };
  const other = { serial: 2, def: 1, x: 900, z: 900 };
  const cargo = (flags: number) => ({
    serial: 3,
    def: 0,
    x: 502,
    z: 501,
    flags,
  });

  it("is not drawn or picked, and its nearest transport counts it", () => {
    const scene = createMapScene();
    collectScene(
      fakeHandle([transport, other, cargo(STATUS_FLAG.carried)]),
      0,
      scene,
    );
    expect([...scene.unitCarrying.subarray(0, 3)]).toEqual([1, 0, 0]);
    const { ctx, counts } = paint(scene);
    expect(counts.states.transports).toBe(1);
    expect(ctx.calls.some((c) => c.op === "fillText" && c.text === "1")).toBe(
      true,
    );
    // Two footprints, four corners each: the cargo's is not among them.
    expect(ctx.count("closePath")).toBe(2);
    expect(scene.unitSerial[unitAt(scene, 502, 501, 1, 0)]).toBe(1);
  });

  it("is drawn on its own once it is set down", () => {
    const scene = createMapScene();
    collectScene(fakeHandle([transport, other, cargo(0)]), 0, scene);
    expect([...scene.unitCarrying.subarray(0, 3)]).toEqual([0, 0, 0]);
    const { ctx, counts } = paint(scene);
    expect(counts.states.transports).toBe(0);
    expect(ctx.count("closePath")).toBe(3);
  });
});

describe("state marks from the fixture track", () => {
  /** Every frame of the fixture, with the scene the handle gives at it. */
  async function frames() {
    const track = testTrack();
    const out: MapScene[] = [];
    for (
      let frame = fixtureHeader.firstFrame;
      frame <= fixtureHeader.lastFrame;
      frame++
    ) {
      await track.seek(frame);
      const scene = createMapScene();
      if (collectScene(track.handle, frame, scene)) out.push(scene);
    }
    return out;
  }
  const some = (scene: MapScene, test: (i: number) => boolean) =>
    Array.from({ length: scene.units }, (_, i) => i).some(test);

  it("draws a cloaked ring at a frame where a unit is cloaked and none where none is", async () => {
    const scenes = await frames();
    const cloaked = (s: MapScene) =>
      some(s, (i) => (s.unitFlags[i] & STATUS_FLAG.cloaked) !== 0);
    const on = scenes.find(cloaked);
    const off = scenes.find((s) => s.units > 0 && !cloaked(s));
    if (!on || !off)
      throw new Error("the fixture has no cloaked and clear frames");
    expect(paint(on).counts.states.cloaked).toBeGreaterThan(0);
    expect(paint(off).counts.states.cloaked).toBe(0);
  });

  it("writes a stockpile at a frame where a unit holds shots and none where none does", async () => {
    const scenes = await frames();
    const holds = (s: MapScene) => some(s, (i) => s.unitStockpile[i] > 0);
    const on = scenes.find(holds);
    const off = scenes.find((s) => s.units > 0 && !holds(s));
    if (!on || !off) throw new Error("the fixture has no stockpile change");
    // Large enough to read at any footprint.
    const near = { ...VIEW, scale: 40, pixelRatio: 1 };
    const counts = (s: MapScene) => {
      const ctx = recordingContext();
      return paintScene(ctx, s, near, TEAMS, null, null, COLOURS).states;
    };
    expect(counts(on).stockpiles).toBeGreaterThan(0);
    expect(counts(off).stockpiles).toBe(0);
  });

  it("carries the track's parameters to the scene as one bit each", async () => {
    const scenes = await frames();
    expect(scenes.some((s) => some(s, (i) => s.unitParams[i] !== 0))).toBe(
      fixtureHeader.unitParams.length > 0,
    );
  });
});
