import { describe, expect, it } from "vitest";
import type { ReplayDrawing } from "../bindings";
import { drawnAt, paintDrawings, SPECTATOR_INK } from "./drawings";
import { type MapViewport, paintScene, type TeamStyle } from "./paint";
import { createMapScene } from "./scene";
import { recordingContext } from "./testTrack";

const VIEW: MapViewport = {
  width: 1000,
  height: 1000,
  scale: 0.5,
  pixelRatio: 2,
  originX: 100,
  originZ: 0,
  zoom: 1,
};

const TEAMS: ReadonlyMap<number, TeamStyle> = new Map([
  [1, { fill: "rgb(200, 30, 30)", edge: "black" }],
]);

/** A point drawn at frame 30 and erased at frame 90, as the replay's walk
 *  hands it over when an erase near it came then. */
const ERASED: ReplayDrawing = {
  frame: 30,
  until: 90,
  player: 3,
  playerName: "Carol",
  team: 1,
  kind: "point",
  x: 500,
  z: 400,
  label: "NUKE",
};

const LINE: ReplayDrawing = {
  frame: 0,
  player: 4,
  kind: "line",
  x1: 100,
  z1: 0,
  x2: 300,
  z2: 200,
};

function arcsAt(frame: number) {
  const ctx = recordingContext();
  const count = paintDrawings(ctx, [ERASED], frame, VIEW, TEAMS);
  return { count, arcs: ctx.calls.filter((c) => c.op === "arc"), ctx };
}

describe("paintDrawings", () => {
  it("draws a point from its frame and not after the erase near it", () => {
    expect(arcsAt(29).count).toBe(0);
    const at = arcsAt(30);
    expect(at.count).toBe(1);
    expect(at.arcs.map((c) => c.args.slice(0, 2))).toEqual([
      [(500 - 100) * 0.5, 400 * 0.5],
    ]);
    expect(arcsAt(89).count).toBe(1);
    expect(arcsAt(90).count).toBe(0);
    expect(arcsAt(90).arcs).toEqual([]);
  });

  it("draws a point and its label in its team's colour", () => {
    const { ctx } = arcsAt(30);
    const fill = ctx.calls.find((c) => c.op === "fill");
    expect(fill?.fillStyle).toBe("rgb(200, 30, 30)");
    const text = ctx.calls.find((c) => c.op === "fillText");
    expect(text?.text).toBe("NUKE");
    expect(text?.fillStyle).toBe("rgb(200, 30, 30)");
  });

  it("draws a label with markup in it as plain text", () => {
    const ctx = recordingContext();
    const label = '<img src=x onerror="alert(1)"><b>here</b>';
    paintDrawings(ctx, [{ ...ERASED, label }], 30, VIEW, TEAMS);
    const texts = ctx.calls
      .filter((c) => c.op === "fillText" || c.op === "strokeText")
      .map((c) => c.text);
    expect(texts).toEqual([label, label]);
  });

  it("draws a spectator's line pale, over a dark edge", () => {
    const ctx = recordingContext();
    expect(paintDrawings(ctx, [LINE], 0, VIEW, TEAMS)).toBe(1);
    const strokes = ctx.calls.filter((c) => c.op === "stroke");
    expect(strokes.map((c) => c.strokeStyle)).toEqual([
      "rgba(9, 13, 22, 0.9)",
      SPECTATOR_INK,
    ]);
    expect(ctx.calls.filter((c) => c.op === "lineTo")[0]?.args).toEqual([
      (300 - 100) * 0.5,
      200 * 0.5,
    ]);
  });

  it("draws nothing with the switch off", () => {
    const ctx = recordingContext();
    expect(paintDrawings(ctx, null, 30, VIEW, TEAMS)).toBe(0);
    expect(ctx.calls).toEqual([]);
  });
});

describe("drawnAt", () => {
  it("keeps a drawing nothing erased to the end", () => {
    expect(drawnAt(LINE, 1_000_000)).toBe(true);
    expect(drawnAt({ ...LINE, frame: -1 }, 0)).toBe(true);
  });
});

describe("paintScene", () => {
  it("draws the drawings at the scene's frame, last", () => {
    const scene = createMapScene();
    scene.frame = 30;
    const ctx = recordingContext();
    paintScene(ctx, scene, VIEW, TEAMS, null, null, null, false, null, null, [
      ERASED,
    ]);
    expect(ctx.calls.at(-1)?.op).toBe("fillText");
    scene.frame = 90;
    const later = recordingContext();
    paintScene(later, scene, VIEW, TEAMS, null, null, null, false, null, null, [
      ERASED,
    ]);
    expect(later.count("fillText")).toBe(0);
  });
});
