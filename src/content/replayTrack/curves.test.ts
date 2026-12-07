/**
 * The frontend's curves against the Rust reader's (#3806).
 *
 * `fixtures/replay-track-window.json` is written by the Rust test
 * `the_typescript_fixture_is_what_the_reader_gives` in
 * `crates/tauri-plugin-coilbox-content/src/demo/track_view.rs`. It holds three
 * windows exactly as the window command sends them, and the value
 * `coilbox-track` gives for each curve at a list of frames. Every number here
 * is compared with the Rust one, so the two cannot drift: the Rust test fails
 * when the reader changes until the file is written again, and these fail when
 * the file changes until the maths here agrees.
 */
import { describe, expect, it } from "vitest";
import fixture from "../fixtures/replay-track-window.json";
import {
  aliveUnitCount,
  forEachAliveProjectile,
  forEachAliveUnit,
  type ProjectileValue,
  projectileAt,
  type StatusValue,
  shieldAt,
  sightAt,
  statusAt,
  statusFlagsAt,
  stockpileAt,
  type TransformValue,
  targetKeyAt,
  transformAt,
  unitParamAt,
} from "./curves";
import {
  decodeWindowPayload,
  SIGHT_FLAG,
  STATUS_FLAG,
  TARGET_KIND,
  type TrackWindow,
} from "./trackWindow";
import { windowOfFrame } from "./windowStore";

const EPSILON = 1e-9;

function bytes(base64: string): ArrayBuffer {
  const b = Buffer.from(base64, "base64");
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}

const windows: TrackWindow[] = fixture.windows.map((w) =>
  decodeWindowPayload(bytes(w.payload), fixture.rotationBits),
);

function unitIndex(w: TrackWindow, serial: number): number {
  const i = Array.from(w.unitSerial).indexOf(serial);
  expect(i, `unit ${serial} is in window ${w.index}`).toBeGreaterThanOrEqual(0);
  return i;
}

function projectileIndex(w: TrackWindow, serial: number): number {
  const i = Array.from(w.projectileSerial).indexOf(serial);
  expect(
    i,
    `projectile ${serial} is in window ${w.index}`,
  ).toBeGreaterThanOrEqual(0);
  return i;
}

function near(actual: number, expected: number, what: string) {
  expect(
    Math.abs(actual - expected),
    `${what}: ${actual} against ${expected}`,
  ).toBeLessThan(EPSILON);
}

describe("windowOfFrame", () => {
  it("puts every frame in the window the Rust reader puts it in", () => {
    expect(fixture.windowOfFrame.length).toBeGreaterThan(8);
    for (const c of fixture.windowOfFrame) {
      expect(windowOfFrame(fixture.geometry, c.frame), `frame ${c.frame}`).toBe(
        c.window,
      );
    }
  });
});

describe("the fixture", () => {
  it("covers all three windows and every kind of curve", () => {
    expect(windows.map((w) => w.index)).toEqual([0, 1, 2]);
    expect(fixture.transform.length).toBeGreaterThan(20);
    expect(fixture.status.length).toBeGreaterThan(20);
    expect(fixture.projectile.length).toBeGreaterThan(10);
  });
});

describe("transformAt", () => {
  it("gives the position and the blended rotation the Rust reader gives", () => {
    const out: TransformValue = {
      x: 0,
      z: 0,
      qx: 0,
      qy: 0,
      qz: 0,
      qw: 0,
      fx: 0,
      fz: 0,
    };
    for (const c of fixture.transform) {
      const w = windows[c.window];
      const found = transformAt(w, unitIndex(w, c.serial), c.frame, out);
      const where = `unit ${c.serial} frame ${c.frame} window ${c.window}`;
      expect(found, where).toBe(true);
      near(out.x, c.x, `${where} x`);
      near(out.z, c.z, `${where} z`);
      near(out.qx, c.q[0], `${where} qx`);
      near(out.qy, c.q[1], `${where} qy`);
      near(out.qz, c.q[2], `${where} qz`);
      near(out.qw, c.q[3], `${where} qw`);
      // The front direction, from the rotation as the format page gives it.
      const [x, y, z, w4] = c.q;
      near(out.fx, 2 * (x * z + w4 * y), `${where} front x`);
      near(out.fz, 1 - 2 * (x * x + y * y), `${where} front z`);
    }
  });

  it("is exact where the frame is a key or the curve holds", () => {
    const out: TransformValue = {
      x: 0,
      z: 0,
      qx: 0,
      qy: 0,
      qz: 0,
      qw: 0,
      fx: 0,
      fz: 0,
    };
    // Unit 0 has keys at frames 0, 45, 61, 100 and 150, and its first key is
    // x 100, z 200. Frame 0 is on a key, 150 is on the last.
    const w = windows[0];
    transformAt(w, unitIndex(w, 0), 0, out);
    expect([out.x, out.z]).toEqual([100, 200]);
  });

  it("goes the same way on a rotation across the blend's sign flip", () => {
    // Unit 1's keys at 30 and 70 have a negative dot product. Half way, at
    // frame 50, the blend must go the short way round, which the Rust reader's
    // value in the fixture shows by agreeing with the test above. Here check
    // the result is a unit quaternion.
    const out: TransformValue = {
      x: 0,
      z: 0,
      qx: 0,
      qy: 0,
      qz: 0,
      qw: 0,
      fx: 0,
      fz: 0,
    };
    const w = windows[0];
    transformAt(w, unitIndex(w, 1), 50, out);
    near(
      Math.hypot(out.qx, out.qy, out.qz, out.qw),
      1,
      "length of the blended rotation",
    );
  });

  it("says no when the unit has no keys", () => {
    const out: TransformValue = {
      x: 9,
      z: 9,
      qx: 0,
      qy: 0,
      qz: 0,
      qw: 1,
      fx: 0,
      fz: 1,
    };
    const empty = {
      ...windows[0],
      unitTransformStart: new Uint32Array([0, 0]),
    };
    expect(transformAt(empty, 0, 10, out)).toBe(false);
    expect(out.x).toBe(9);
  });
});

describe("statusAt", () => {
  it("gives health and build progress as the Rust reader gives them", () => {
    const out: StatusValue = { health: 0, build: 0 };
    for (const c of fixture.status) {
      const w = windows[c.window];
      const where = `unit ${c.serial} frame ${c.frame} window ${c.window}`;
      expect(statusAt(w, unitIndex(w, c.serial), c.frame, out), where).toBe(
        true,
      );
      near(out.health, c.health, `${where} health`);
      near(out.build, c.build, `${where} build`);
    }
  });
});

describe("a unit's state", () => {
  it("reads the cloak back off before frame 75 and on from it", () => {
    // Unit 0 cloaks at frame 75, part way through window 1 (frames 60 to
    // 120), and uncloaks at frame 130 in window 2.
    const w = windows[1];
    const unit = unitIndex(w, 0);
    const cloaked = (frame: number) =>
      (statusFlagsAt(w, unit, frame) & STATUS_FLAG.cloaked) !== 0;
    expect(cloaked(60)).toBe(false);
    expect(cloaked(74)).toBe(false);
    expect(cloaked(75)).toBe(true);
    expect(cloaked(119)).toBe(true);
    expect(statusFlagsAt(w, unit, 74) & STATUS_FLAG.on).toBe(STATUS_FLAG.on);
    const later = windows[2];
    expect(
      statusFlagsAt(later, unitIndex(later, 0), 130) & STATUS_FLAG.cloaked,
    ).toBe(0);
  });

  it("gives flags, shield, stockpile and parameters as the Rust reader gives them", () => {
    expect(fixture.status.some((c) => c.flags & STATUS_FLAG.cloaked)).toBe(
      true,
    );
    for (const c of fixture.status) {
      const w = windows[c.window];
      const unit = unitIndex(w, c.serial);
      const where = `unit ${c.serial} frame ${c.frame} window ${c.window}`;
      expect(statusFlagsAt(w, unit, c.frame), `${where} flags`).toBe(c.flags);
      expect(stockpileAt(w, unit, c.frame), `${where} stockpile`).toBe(
        c.stockpile,
      );
      near(shieldAt(w, unit, c.frame), c.shield, `${where} shield`);
      const names = fixture.header.unitParams;
      for (let p = 0; p < names.length; p++) {
        const set = c.params.find(([index]) => index === p);
        expect(unitParamAt(w, unit, p, c.frame), `${where} ${names[p]}`).toBe(
          set?.[1],
        );
      }
    }
  });

  it("gives each ally team's sight as the Rust reader gives it", () => {
    expect(
      fixture.status.some((c) =>
        c.sight.some(([, flags]) => flags === SIGHT_FLAG.radar),
      ),
    ).toBe(true);
    for (const c of fixture.status) {
      const w = windows[c.window];
      const unit = unitIndex(w, c.serial);
      const where = `unit ${c.serial} frame ${c.frame} window ${c.window}`;
      for (const ally of [0, 1]) {
        const held = c.sight.find(([a]) => a === ally);
        expect(sightAt(w, unit, ally, c.frame), `${where} ally ${ally}`).toBe(
          held?.[1] ?? 0,
        );
      }
    }
  });
});

describe("targetKeyAt", () => {
  it("gives each weapon's target as the Rust reader gives it", () => {
    const kinds = new Set(fixture.target.map((c) => c.kind));
    for (const kind of [
      TARGET_KIND.unit,
      TARGET_KIND.position,
      TARGET_KIND.buildUnit,
      TARGET_KIND.reclaimFeature,
    ]) {
      expect(kinds.has(kind), `the fixture has kind ${kind}`).toBe(true);
    }
    for (const c of fixture.target) {
      const w = windows[c.window];
      const where = `unit ${c.serial} weapon ${c.weapon} frame ${c.frame} window ${c.window}`;
      const k = targetKeyAt(w, unitIndex(w, c.serial), c.weapon, c.frame);
      expect(k, where).toBeGreaterThanOrEqual(0);
      expect(w.targetKind[k], `${where} kind`).toBe(c.kind);
      if (c.targetSerial !== null) {
        expect(w.unitSerial[w.targetReference[k]], `${where} unit`).toBe(
          c.targetSerial,
        );
      } else {
        expect(w.targetReference[k], `${where} reference`).toBe(c.reference);
      }
      expect(w.targetX[k], `${where} x`).toBe(c.x);
      expect(w.targetZ[k], `${where} z`).toBe(c.z);
      expect(w.targetBuildPower[k], `${where} power`).toBe(c.buildPower);
    }
  });

  it("gives -1 for a weapon with no target in the window", () => {
    const w = windows[1];
    expect(targetKeyAt(w, unitIndex(w, 1), 1, 70)).toBe(-1);
    expect(targetKeyAt(w, unitIndex(w, 0), 2, 70)).toBe(-1);
  });
});

describe("a track from recorder version 5", () => {
  it("loads, with no unit types and no state", () => {
    const old = fixture.recorder5;
    expect(old.header.recorderVersion).toBe(5);
    expect(old.header.unitTypes).toEqual([]);
    expect(old.header.unitParams).toEqual([]);
    expect(old.header.features.metal).toEqual([null, null]);
    const w = decodeWindowPayload(bytes(old.payload), fixture.rotationBits);
    expect(w.unitCount).toBe(3);
    expect(w.paramValue.length).toBe(0);
    for (let unit = 0; unit < w.unitCount; unit++) {
      for (const frame of [w.startFrame, 90, w.endFrame]) {
        expect(statusFlagsAt(w, unit, frame)).toBe(0);
        expect(shieldAt(w, unit, frame)).toBe(0);
        expect(stockpileAt(w, unit, frame)).toBe(0);
        expect(unitParamAt(w, unit, 0, frame)).toBeUndefined();
        expect(sightAt(w, unit, 0, frame)).toBe(0);
      }
    }
  });
});

describe("projectileAt", () => {
  it("gives the cubic's position and velocity as the Rust reader gives them", () => {
    const out: ProjectileValue = { x: 0, z: 0, vx: 0, vz: 0 };
    for (const c of fixture.projectile) {
      const w = windows[c.window];
      const where = `projectile ${c.serial} frame ${c.frame} window ${c.window}`;
      expect(
        projectileAt(w, projectileIndex(w, c.serial), c.frame, out),
        where,
      ).toBe(true);
      near(out.x, c.x, `${where} x`);
      near(out.z, c.z, `${where} z`);
      near(out.vx, c.vx, `${where} vx`);
      near(out.vz, c.vz, `${where} vz`);
    }
  });
});

describe("a window boundary", () => {
  // Frame 60 is the last frame of window 0 and the first of window 1.
  it("gives a unit the same value from either window", () => {
    const a: TransformValue = {
      x: 0,
      z: 0,
      qx: 0,
      qy: 0,
      qz: 0,
      qw: 0,
      fx: 0,
      fz: 0,
    };
    const b = { ...a };
    const [first, second] = windows;
    for (const serial of [0, 1]) {
      transformAt(first, unitIndex(first, serial), 60, a);
      transformAt(second, unitIndex(second, serial), 60, b);
      expect(b, `unit ${serial}`).toEqual(a);
    }
  });

  it("gives a status curve the same value from either window", () => {
    const a: StatusValue = { health: 0, build: 0 };
    const b: StatusValue = { health: 0, build: 0 };
    const [first, second] = windows;
    for (const serial of [0, 1]) {
      statusAt(first, unitIndex(first, serial), 60, a);
      statusAt(second, unitIndex(second, serial), 60, b);
      expect(b, `unit ${serial}`).toEqual(a);
    }
  });

  it("gives a projectile that crosses it the same value from either window", () => {
    const a: ProjectileValue = { x: 0, z: 0, vx: 0, vz: 0 };
    const b: ProjectileValue = { x: 0, z: 0, vx: 0, vz: 0 };
    const [first, second] = windows;
    projectileAt(first, projectileIndex(first, 1), 60, a);
    projectileAt(second, projectileIndex(second, 1), 60, b);
    expect(b).toEqual(a);
  });
});

describe("which units are alive", () => {
  const frames = Array.from(new Set(fixture.transform.map((c) => c.frame)));

  it("counts the units the Rust reader has alive at each frame", () => {
    for (const frame of frames) {
      for (const w of windows) {
        const expected = fixture.transform.filter(
          (c) => c.window === w.index && c.frame === frame,
        ).length;
        expect(
          aliveUnitCount(w, frame),
          `frame ${frame} window ${w.index}`,
        ).toBe(expected);
      }
    }
  });

  it("visits exactly those units, and no other", () => {
    const w = windows[1];
    const seen: number[] = [];
    forEachAliveUnit(w, 75, (i) => seen.push(w.unitSerial[i]));
    expect(seen.sort()).toEqual([0, 1]);
    const later: number[] = [];
    forEachAliveUnit(w, 100, (i) => later.push(w.unitSerial[i]));
    expect(later.sort()).toEqual([0, 2]);
  });

  it("has its units in order of first frame, so the search stops early", () => {
    for (const w of windows) {
      const first = Array.from(w.unitFirst);
      expect(first).toEqual([...first].sort((a, b) => a - b));
    }
  });

  it("visits the projectiles alive at a frame", () => {
    const w = windows[0];
    const seen: number[] = [];
    forEachAliveProjectile(w, 55, (i) => seen.push(w.projectileSerial[i]));
    // Projectile 0 ended at 50. Projectile 1 runs from 50.
    expect(seen).toEqual([1]);
  });
});
