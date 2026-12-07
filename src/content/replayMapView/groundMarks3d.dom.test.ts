// @vitest-environment happy-dom
/** The battle outline and the drawings on the 3D view's overlay (#5741). */
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import { fieldFromGrid, groundHeight } from "@/placement/terrain";
import type { ReplayDrawing } from "../bindings";
import type { BattleSpan } from "../replayBattles";
import { createReplayClock } from "./clock";
import { type GroundMarks, NO_MARKS } from "./groundMarks3d";
import type { TeamStyle } from "./paint";
import type { MarkPlace } from "./states";
import { recordingContext, testTrack } from "./testTrack";
import {
  createUnitDotsLayer,
  type DotGround,
  projectToCanvas,
} from "./unitDots3d";

/** A 1,000 by 1,000 elmo map that rises to the east. */
const ground: DotGround = {
  field: fieldFromGrid({
    width: 2,
    height: 2,
    words: Uint16Array.of(0, 32768, 0, 32768),
  }),
  worldWidth: 1000,
  worldHeight: 1000,
  minHeight: 0,
  maxHeight: 100,
};
const WIDTH = 400;
const HEIGHT = 300;

const TEAMS = new Map<number, TeamStyle>([
  [0, { fill: "#ff0000", edge: "#000" }],
]);

const BATTLE: BattleSpan = {
  index: 0,
  start: 0,
  end: 20,
  box: { minX: 100, minZ: 150, maxX: 400, maxZ: 300 },
  area: { minX: 50, minZ: 100, maxX: 450, maxZ: 350 },
};

const POINT: ReplayDrawing = {
  kind: "point",
  frame: 0,
  player: 0,
  team: 0,
  x: 700,
  z: 600,
  label: "here",
};

afterEach(() => vi.restoreAllMocks());

/** A view with a real camera over the map and a canvas of its own. */
function view(): MapScene3D {
  const camera = new THREE.PerspectiveCamera(45, WIDTH / HEIGHT, 0.1, 1000);
  camera.position.set(0, 12, 12);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const canvas = document.createElement("canvas");
  Object.defineProperty(canvas, "clientWidth", { value: WIDTH });
  Object.defineProperty(canvas, "clientHeight", { value: HEIGHT });
  document.createElement("div").append(canvas);
  return {
    scene: new THREE.Scene(),
    camera,
    renderer: { domElement: canvas },
    render: () => {},
    scale: 0.01,
  } as unknown as MapScene3D;
}

/** Where elmo `x, z` on the ground is on the overlay. */
function onScreen(v: MapScene3D, x: number, z: number): MarkPlace {
  const at = worldToScene({ x, z }, 1000, 1000, v.scale);
  const y = groundHeight(ground.field, x, z, 1000, 1000, 0, 100) * v.scale;
  const out: MarkPlace = { x: 0, y: 0, reach: 0 };
  projectToCanvas(v.camera, at.x, y, at.z, WIDTH, HEIGHT, out);
  return out;
}

async function setup(marks: GroundMarks) {
  const ctx = Object.assign(recordingContext(), {
    measureText: (text: string) => ({ width: text.length * 6 }),
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  );
  const track = testTrack();
  await track.seek(0);
  const clock = createReplayClock(0);
  const v = view();
  const layer = createUnitDotsLayer({
    view: v,
    track: track.handle,
    clock,
    teams: TEAMS,
    ground,
    marks,
    env: { requestFrame: () => 0, cancelFrame: () => {} },
  });
  return { ctx, track, clock, v, layer };
}

describe("the 3D view's ground marks", () => {
  it("outlines the battle going on at its area, with its label, while the clock is inside it", async () => {
    const { ctx, track, clock, v, layer } = await setup({
      ...NO_MARKS,
      battles: [BATTLE],
      battleLabel: (n) => `Battle ${n}`,
    });
    layer.drawNow();
    expect(layer.lastMarks()?.battle).toBe(0);
    const label = ctx.calls.find((c) => c.op === "fillText");
    expect(label?.text).toBe("Battle 1");
    // The label's box starts at the battle box's first corner on the ground.
    const corner = onScreen(v, BATTLE.box.minX, BATTLE.box.minZ);
    const rect = ctx.calls.find((c) => c.op === "rect");
    expect(rect?.args[0]).toBeCloseTo(corner.x);
    expect(rect?.args[1]).toBeCloseTo(corner.y);
    // The outline passes through the far corner on the ground too.
    const far = onScreen(v, BATTLE.box.maxX, BATTLE.box.maxZ);
    const through = ctx.calls.some(
      (c) =>
        (c.op === "lineTo" || c.op === "moveTo") &&
        Math.abs(c.args[0] - far.x) < 1e-6 &&
        Math.abs(c.args[1] - far.y) < 1e-6,
    );
    expect(through).toBe(true);

    ctx.calls.length = 0;
    clock.set(30);
    await track.seek(30);
    layer.drawNow();
    expect(layer.lastMarks()?.battle).toBeNull();
    expect(ctx.calls.some((c) => c.op === "fillText")).toBe(false);
    layer.dispose();
  });

  it("puts a drawn point on the ground at its position", async () => {
    const { ctx, v, layer } = await setup({
      ...NO_MARKS,
      drawings: [POINT],
    });
    layer.drawNow();
    expect(layer.lastMarks()?.drawings).toBe(1);
    const at = onScreen(v, POINT.x, POINT.z);
    const dot = ctx.calls.find((c) => c.op === "arc" && c.args[2] === 4);
    expect(dot?.args[0]).toBeCloseTo(at.x);
    expect(dot?.args[1]).toBeCloseTo(at.y);
    const text = ctx.calls.find((c) => c.op === "fillText");
    expect(text?.text).toBe("here");
    expect(text?.args[1]).toBeCloseTo(at.y);

    // With the switch off there are none.
    layer.setMarks(NO_MARKS);
    expect(layer.lastMarks()?.drawings).toBe(0);
    layer.dispose();
  });
});
