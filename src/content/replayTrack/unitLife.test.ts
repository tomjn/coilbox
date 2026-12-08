import { describe, expect, it } from "vitest";
import fixture from "../fixtures/replay-track-window.json";
import { teamChangeWindow } from "../replayMapView/testTrack";
import { decodeWindowPayload, type TrackWindow } from "./trackWindow";
import { findUnitLife, unitDetailIn } from "./unitLife";

const windows: TrackWindow[] = fixture.windows.map((w) => {
  const b = Buffer.from(w.payload, "base64");
  return decodeWindowPayload(
    b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength),
    fixture.rotationBits,
  );
});

/** The first and last frame of a serial across every window, read directly. */
function span(serial: number) {
  let first = Number.POSITIVE_INFINITY;
  let last = Number.NEGATIVE_INFINITY;
  for (const w of windows) {
    const i = w.unitSerial.indexOf(serial);
    if (i < 0) continue;
    first = Math.min(first, w.unitFirst[i]);
    last = Math.max(last, w.unitLast[i]);
  }
  return { first, last };
}

describe("findUnitLife", () => {
  const load = (k: number) => Promise.resolve(windows[k]);

  it("finds a unit's whole life and engine id from any frame it was alive", async () => {
    for (const serial of [0, 1, 2]) {
      const { first, last } = span(serial);
      for (const frame of [first, last]) {
        const life = await findUnitLife(fixture.geometry, load, serial, frame);
        expect(life).toMatchObject({
          serial,
          first,
          last,
          // The Rust test track gives unit `n` the engine id 7000 + n.
          engineId: 7000 + serial,
        });
        expect(Number.isFinite(life?.lastX)).toBe(true);
      }
    }
  });

  it("is null for a unit the frame's window does not hold", async () => {
    expect(await findUnitLife(fixture.geometry, load, 99, 10)).toBeNull();
  });
});

describe("unitDetailIn", () => {
  it("reads a unit alive in the window and nothing for one that is not", () => {
    const w = windows[1];
    const detail = unitDetailIn(w, 0, 70);
    expect(detail).not.toBeNull();
    expect(detail?.health).toBeGreaterThan(0);
    expect(
      unitDetailIn(w, 1, w.unitLast[w.unitSerial.indexOf(1)] + 1),
    ).toBeNull();
  });
});

describe("a unit that changed team in a window (#5038)", () => {
  const changed = teamChangeWindow();

  it("names a target's team at the frame read", () => {
    // Unit 0 shoots unit 1, which goes from team 1 to team 0 at frame 75.
    const teamAt = (frame: number) =>
      unitDetailIn(changed, 0, frame)?.targets[0]?.unit?.team;
    expect(teamAt(74)).toBe(1);
    expect(teamAt(75)).toBe(0);
  });

  it("names the unit's own team at the frame read, either way", () => {
    const teamAt = (frame: number) => unitDetailIn(changed, 1, frame)?.team;
    expect([74, 75, 74].map(teamAt)).toEqual([1, 0, 1]);
  });

  it("gives its whole life the team it ended on", async () => {
    const load = (k: number) => Promise.resolve(k === 1 ? changed : windows[k]);
    const life = await findUnitLife(fixture.geometry, load, 1, 70);
    expect(life?.team).toBe(0);
  });
});
