/**
 * What the map view collects from a track at a frame (#3807), against the
 * fixture the Rust reader wrote.
 */
import { describe, expect, it } from "vitest";
import { STATUS_FLAG } from "../replayTrack/trackWindow";
import {
  collectScene,
  createMapScene,
  isRadarOnly,
  type MapScene,
  unitAt,
  unitToward,
  wreckAt,
} from "./scene";
import { fixtureAlive, fixtureHeader, testTrack } from "./testTrack";

async function sceneAt(frame: number) {
  const track = testTrack();
  await track.seek(frame);
  const scene = createMapScene();
  expect(collectScene(track.handle, frame, scene)).toBe(true);
  return { scene, handle: track.handle };
}

describe("collectScene", () => {
  describe("viewed as one side (#5748)", () => {
    // Team 0 is ally team 0 and team 1 ally team 1. Ally team 0 never sees
    // unit 2, and has unit 1 on radar only from frame 30 to 88.
    async function seen(frame: number, viewAs: number | null) {
      const track = testTrack();
      await track.seek(frame);
      const scene = createMapScene();
      expect(
        collectScene(track.handle, frame, scene, false, false, viewAs),
      ).toBe(true);
      return Array.from({ length: scene.units }, (_, i) => [
        scene.unitSerial[i],
        isRadarOnly(scene, i),
      ]);
    }

    it("leaves out a unit the side could not see, and draws it for everyone", async () => {
      expect(await seen(100, 0)).toEqual([[0, false]]);
      expect(await seen(100, null)).toEqual([
        [0, false],
        [2, false],
      ]);
    });

    it("keeps a unit the side had on radar as a radar dot, with its state cleared", async () => {
      const track = testTrack();
      await track.seek(45);
      const scene = createMapScene();
      collectScene(track.handle, 45, scene, false, false, 0);
      expect(await seen(45, 0)).toEqual([
        [0, false],
        [1, true],
      ]);
      expect([scene.unitHealth[1], scene.unitBuild[1]]).toEqual([1, 1]);
    });

    it("always shows the side its own units", async () => {
      expect(await seen(45, 1)).toEqual([[1, false]]);
    });

    it("does not find a radar dot under the pointer", async () => {
      const track = testTrack();
      await track.seek(45);
      const scene = createMapScene();
      collectScene(track.handle, 45, scene, false, false, 0);
      expect(unitAt(scene, scene.unitX[1], scene.unitZ[1], 1, 0)).toBe(-1);
    });
  });

  it("has as many units as the track has alive, at every frame the Rust reader counted", async () => {
    expect(fixtureAlive.length).toBeGreaterThanOrEqual(3);
    for (const { frame, units, projectiles } of fixtureAlive) {
      const { scene, handle } = await sceneAt(frame);
      expect([frame, scene.units]).toEqual([frame, handle.unitCountAt(frame)]);
      expect([frame, scene.units]).toEqual([frame, units]);
      expect([frame, scene.projectiles]).toEqual([frame, projectiles]);
    }
  });

  it("gives each unit half its definition's footprint", async () => {
    const { scene } = await sceneAt(45);
    // Unit 0 is an armcom, 32 by 48 elmos. Unit 1 is an armpw, 16 by 16.
    expect(fixtureHeader.unitFootprints).toEqual([
      [32, 48],
      [16, 16],
    ]);
    const sizes = Array.from({ length: scene.units }, (_, i) => [
      scene.unitSerial[i],
      scene.unitAcross[i],
      scene.unitAlong[i],
    ]);
    expect(sizes).toEqual([
      [0, 16, 24],
      [1, 8, 8],
    ]);
  });

  it("leaves the scene as it was while the frame's window is loading", async () => {
    const track = testTrack();
    await track.seek(45);
    const scene = createMapScene();
    collectScene(track.handle, 45, scene);
    track.handle.follow(149, 1);
    expect(collectScene(track.handle, 149, scene)).toBe(false);
    expect([scene.frame, scene.units]).toEqual([45, 2]);
  });

  it("has a projectile from its first frame to its last and not either side", async () => {
    // Projectile 0 lives from frame 10 to 50.
    for (const [frame, count] of [
      [9, 0],
      [10, 1],
      [50, 2],
      [51, 1],
    ]) {
      expect([frame, (await sceneAt(frame)).scene.projectiles]).toEqual([
        frame,
        count,
      ]);
    }
  });

  it("has a wreck from the frame it appears to the frame it goes", async () => {
    // The fixture's first feature appears at frame 40 and stays.
    expect((await sceneAt(39)).scene.wrecks).toBe(0);
    const { scene } = await sceneAt(40);
    expect(scene.wrecks).toBe(1);
    expect([scene.wreckX[0], scene.wreckZ[0]]).toEqual([1200.5, 300.25]);

    const gone = testTrack({
      ...fixtureHeader,
      features: { ...fixtureHeader.features, last: [100, 150] },
    });
    await gone.seek(100);
    const at = createMapScene();
    collectScene(gone.handle, 100, at);
    expect(at.wrecks).toBe(1);
    await gone.seek(101);
    collectScene(gone.handle, 101, at);
    expect(at.wrecks).toBe(0);
  });

  it("leaves out a feature that was on the map before the match began", async () => {
    // The fixture's second feature is there from the first frame: scenery,
    // which the map's picture already shows.
    expect(fixtureHeader.features.first).toEqual([40, 0]);
    expect((await sceneAt(0)).scene.wrecks).toBe(0);
  });

  it("leaves out a feature made during the match that is not a wreck", async () => {
    // Issue #3967: a tree that grows back on Gaia at frame 40 is scenery.
    const tree = testTrack({
      ...fixtureHeader,
      features: { ...fixtureHeader.features, wreck: [false, false] },
    });
    await tree.seek(45);
    const scene = createMapScene();
    collectScene(tree.handle, 45, scene);
    expect(scene.wrecks).toBe(0);
  });
});

describe("wreckAt", () => {
  it("finds the wreck a point is on, with its feature for its name", async () => {
    const { scene } = await sceneAt(40);
    // The wreck is at 1200.5, 300.25.
    const hit = wreckAt(scene, 1201, 300, 1, 0);
    expect(hit).toBe(0);
    expect(scene.wreckFeature[hit]).toBe(0);
    expect(fixtureHeader.featureDefs[fixtureHeader.features.def[0]]).toBe(
      "armmex_dead",
    );
    expect(wreckAt(scene, 1203, 300, 1, 0)).toBe(-1);
    expect(wreckAt(scene, 1203, 300, 1, 2)).toBe(0);
  });
});

describe("unitAt", () => {
  it("finds the unit a point is on and none where there is no unit", async () => {
    const { scene } = await sceneAt(30);
    // Unit 1 is at 3000, 2000 at frame 30 and unit 0 is far from it.
    const hit = unitAt(scene, 3003, 1998, 0, 0);
    expect(hit).toBeGreaterThanOrEqual(0);
    expect(scene.unitSerial[hit]).toBe(1);
    expect(unitAt(scene, 5000, 5000, 0, 0)).toBe(-1);
  });

  it("reaches a small unit through the least size a mark is drawn at", async () => {
    const { scene } = await sceneAt(30);
    // 40 elmos off a unit whose half footprint is 8.
    expect(unitAt(scene, 3040, 2000, 0, 0)).toBe(-1);
    expect(scene.unitSerial[unitAt(scene, 3040, 2000, 45, 0)]).toBe(1);
  });

  it("takes the nearer of two units that both cover the point", () => {
    const scene = createMapScene();
    scene.units = 2;
    scene.unitX.set([100, 110]);
    scene.unitZ.set([100, 100]);
    scene.unitFx.set([0, 0]);
    scene.unitFz.set([1, 1]);
    scene.unitAcross.set([20, 20]);
    scene.unitAlong.set([20, 20]);
    scene.unitSerial.set([7, 8]);
    expect(scene.unitSerial[unitAt(scene, 108, 100, 0, 0)]).toBe(8);
  });

  it("finds a unit by its icon's bounds, which do not turn, when it has an icon", () => {
    const scene = createMapScene();
    scene.units = 2;
    scene.unitX.set([100, 300]);
    scene.unitZ.set([100, 100]);
    // The first faces along x and is 2 elmos across. The second has no icon.
    scene.unitFx.set([1, 1]);
    scene.unitFz.set([0, 0]);
    scene.unitAcross.set([1, 1]);
    scene.unitAlong.set([1, 1]);
    scene.unitDef.set([0, 1]);
    const half = (def: number) => (def === 0 ? 10 : 0);
    // Ten elmos either way on both axes, with no turning to the facing.
    expect(unitAt(scene, 109, 91, 0, 0, half)).toBe(0);
    expect(unitAt(scene, 111, 100, 0, 0, half)).toBe(-1);
    expect(unitAt(scene, 100, 111, 0, 0, half)).toBe(-1);
    // Without icons the same point is nowhere near the unit.
    expect(unitAt(scene, 109, 91, 0, 0)).toBe(-1);
    // The unit with no icon is still found by its footprint.
    expect(unitAt(scene, 300.5, 100, 0, 0, half)).toBe(1);
    expect(unitAt(scene, 309, 100, 0, 0, half)).toBe(-1);
  });

  it("widens an icon by the slop and takes the nearer of two icons", () => {
    const scene = createMapScene();
    scene.units = 2;
    scene.unitX.set([100, 112]);
    scene.unitZ.set([100, 100]);
    scene.unitSerial.set([7, 8]);
    scene.unitDef.set([0, 0]);
    expect(unitAt(scene, 111, 100, 0, 3, () => 10)).toBe(1);
    expect(unitAt(scene, 123, 100, 0, 3, () => 10)).toBe(1);
    expect(unitAt(scene, 126, 100, 0, 3, () => 10)).toBe(-1);
  });

  it("measures along the way a unit faces", () => {
    const scene = createMapScene();
    scene.units = 1;
    scene.unitX.set([100]);
    scene.unitZ.set([100]);
    // Facing along x, 4 across and 40 along.
    scene.unitFx.set([1]);
    scene.unitFz.set([0]);
    scene.unitAcross.set([2]);
    scene.unitAlong.set([20]);
    expect(unitAt(scene, 118, 100, 0, 0)).toBe(0);
    expect(unitAt(scene, 100, 118, 0, 0)).toBe(-1);
  });
});

/** How a frame was reached, for the tests that it does not matter. */
async function reached(
  how: "forwards" | "backwards" | "seeking",
  target: number,
) {
  const track = testTrack();
  const letArrive = async () => {
    for (const k of track.waiting()) await track.arrive(k);
  };
  if (how === "seeking") {
    await track.seek(target);
  } else if (how === "forwards") {
    for (let f = 0; f <= target; f++) {
      track.handle.follow(f, 1);
      await letArrive();
    }
  } else {
    for (let f = 150; f >= target; f--) {
      track.handle.follow(f, -1);
      await letArrive();
    }
  }
  const scene = createMapScene();
  expect(collectScene(track.handle, target, scene, true)).toBe(true);
  return Array.from({ length: scene.blasts }, (_, i) => [
    scene.blastX[i],
    scene.blastZ[i],
    scene.blastProgress[i],
    scene.blastDeath[i],
  ]).sort();
}

describe("the explosions in a scene", () => {
  it("are collected only when asked for", async () => {
    const track = testTrack();
    await track.seek(52);
    const scene = createMapScene();
    collectScene(track.handle, 52, scene);
    expect(scene.blasts).toBe(0);
    collectScene(track.handle, 52, scene, true);
    expect(scene.blasts).toBe(1);
  });

  it("have a progress from how many frames ago it ended, out of the fade and one more", async () => {
    // 0.4 s at the fixture's 30 frames a second is 12 frames. Shot 0 landed at
    // frame 50, so frame 56 is 6 frames in and frame 62 is the last that shows.
    expect(fixtureHeader.framesPerSecond).toBe(30);
    const six = await reached("seeking", 56);
    expect(six).toEqual([[500, 400, Math.fround(6 / 13), 0]]);
    const last = await reached("seeking", 62);
    expect(last).toEqual([[500, 400, Math.fround(12 / 13), 0]]);
    expect(await reached("seeking", 63)).toEqual([]);
  });

  it("mark a unit's death apart from a shot landing", async () => {
    expect(await reached("seeking", 95)).toEqual([
      [3300, 2200, Math.fround(6 / 13), 1],
    ]);
  });

  it("are the same at a frame however time got there", async () => {
    // Inside a window, just after the edge between two, and where a shot's
    // circle spans the edge.
    for (const frame of [51, 56, 61, 62, 76, 90, 101]) {
      const seeked = await reached("seeking", frame);
      expect(seeked.length, `frame ${frame} has something to compare`).toBe(1);
      expect(await reached("forwards", frame), `forwards to ${frame}`).toEqual(
        seeked,
      );
      expect(
        await reached("backwards", frame),
        `backwards to ${frame}`,
      ).toEqual(seeked);
    }
  });
});

describe("unitToward (#3966)", () => {
  /** A scene of units at these places, each with its index as its serial. */
  function sceneOf(...places: [number, number][]): MapScene {
    const scene = createMapScene();
    scene.frame = 0;
    scene.units = places.length;
    places.forEach(([x, z], i) => {
      scene.unitX[i] = x;
      scene.unitZ[i] = z;
      scene.unitSerial[i] = i;
    });
    return scene;
  }

  it("takes the nearest unit that way, and up is towards smaller z", () => {
    const scene = sceneOf([300, 0], [100, 0], [-50, 0], [0, -80], [0, 90]);
    expect(unitToward(scene, 0, 0, null, "right")).toBe(1);
    expect(unitToward(scene, 0, 0, null, "left")).toBe(2);
    expect(unitToward(scene, 0, 0, null, "up")).toBe(3);
    expect(unitToward(scene, 0, 0, null, "down")).toBe(4);
  });

  it("leaves a nearer unit more than 45 degrees off to another arrow", () => {
    const scene = sceneOf([10, 40], [200, 30]);
    expect(unitToward(scene, 0, 0, null, "right")).toBe(1);
    expect(unitToward(scene, 0, 0, null, "down")).toBe(0);
  });

  it("answers -1 with nothing that way", () => {
    expect(unitToward(sceneOf([100, 0]), 0, 0, null, "left")).toBe(-1);
  });

  it("does not stay on the unit it starts from", () => {
    const scene = sceneOf([0, 0], [100, 0]);
    expect(unitToward(scene, 0, 0, 0, "right")).toBe(1);
    expect(unitToward(scene, 0, 0, 0, "left")).toBe(-1);
  });

  it("steps through units standing on one spot, then moves on", () => {
    const scene = sceneOf([0, 0], [0, 0], [0, 0], [100, 0]);
    expect(unitToward(scene, 0, 0, 0, "right")).toBe(1);
    expect(unitToward(scene, 0, 0, 1, "right")).toBe(2);
    expect(unitToward(scene, 0, 0, 2, "right")).toBe(3);
    expect(unitToward(scene, 0, 0, 2, "left")).toBe(1);
  });

  it("skips a carried unit and a radar dot, as the pointer does", () => {
    const scene = sceneOf([50, 0], [60, 0], [100, 0]);
    scene.unitFlags[0] = STATUS_FLAG.carried;
    scene.unitRadar[1] = 1;
    expect(unitToward(scene, 0, 0, null, "right")).toBe(2);
  });
});
