/** The marks on the replay's 3D ground (#5741). */
import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { worldToScene } from "@/placement/scene";
import { fieldFromGrid, groundHeight } from "@/placement/terrain";
import type {
  ReplayDrawing,
  ReplayTrackHeader,
  ReplayTrackUnitType,
} from "../bindings";
import { battleSpans } from "../replayBattles";
import { battlesFile } from "../replayBattles.testhelper";
import { boxFromCorners, countInBox } from "../replayBoxCount";
import type { UnitMark } from "../replayTrack";
import {
  type GroundAt,
  type GroundMarksContext,
  groundPoint,
  lookAtBox,
  paintBattleOnGround,
  paintBoxOnGround,
  paintDrawingsOnGround,
} from "./groundMarks3d";
import type { TeamStyle } from "./paint";
import type { MarkPlace } from "./states";
import { recordingContext } from "./testTrack";
import { type DotGround, projectToCanvas } from "./unitDots3d";

/** A context that records its calls and measures text at 6 pixels a letter. */
function context() {
  const ctx = recordingContext();
  return Object.assign(ctx, {
    measureText: (text: string) => ({ width: text.length * 6 }),
  }) as unknown as GroundMarksContext & typeof ctx;
}

/** Puts elmo `x, z` at canvas `x, z`, and records each point asked for. */
function flatAt(asked: [number, number][] = []): GroundAt {
  return (x, z, out) => {
    asked.push([x, z]);
    out.x = x;
    out.y = z;
    return true;
  };
}

const SPANS = battleSpans(battlesFile());
const label = (n: number) => `Battle ${n}`;

describe("paintBattleOnGround", () => {
  it("outlines the battle going on at its area, with its label at the first corner", () => {
    const span = SPANS[0];
    const ctx = context();
    const asked: [number, number][] = [];
    const drawn = paintBattleOnGround(
      ctx,
      SPANS,
      span.start + 10,
      flatAt(asked),
      1,
      label,
    );
    expect(drawn).toBe(span.index);
    const { box } = span;
    // Every point of the outline is on an edge of the battle's box.
    for (const [x, z] of asked) {
      const onEdge =
        x === box.minX || x === box.maxX || z === box.minZ || z === box.maxZ;
      expect(onEdge).toBe(true);
      expect(x).toBeGreaterThanOrEqual(box.minX);
      expect(x).toBeLessThanOrEqual(box.maxX);
      expect(z).toBeGreaterThanOrEqual(box.minZ);
      expect(z).toBeLessThanOrEqual(box.maxZ);
    }
    for (const corner of [
      [box.minX, box.minZ],
      [box.maxX, box.minZ],
      [box.maxX, box.maxZ],
      [box.minX, box.maxZ],
    ]) {
      expect(asked).toContainEqual(corner);
    }
    const text = ctx.calls.find((c) => c.op === "fillText");
    expect(text?.text).toBe(`Battle ${span.index + 1}`);
    // Inside the label, which starts at the box's first corner.
    const background = ctx.calls.find((c) => c.op === "rect");
    expect(background?.args.slice(0, 2)).toEqual([box.minX, box.minZ]);
    expect(ctx.count("stroke")).toBe(2);
  });

  it("draws nothing while the clock is outside every battle", () => {
    const ctx = context();
    const drawn = paintBattleOnGround(
      ctx,
      SPANS,
      SPANS[0].start - 1,
      flatAt(),
      1,
      label,
    );
    expect(drawn).toBeNull();
    expect(ctx.calls).toEqual([]);
  });

  it("draws nothing for a battle wholly out of view", () => {
    const ctx = context();
    const drawn = paintBattleOnGround(
      ctx,
      SPANS,
      SPANS[0].start,
      () => false,
      1,
      label,
    );
    expect(drawn).toBeNull();
    expect(ctx.count("stroke")).toBe(0);
  });
});

describe("paintBoxOnGround", () => {
  it("draws the box's edges on the ground, filled when all of it shows", () => {
    const ctx = context();
    const asked: [number, number][] = [];
    const box = { minX: 100, minZ: 200, maxX: 300, maxZ: 500 };
    expect(paintBoxOnGround(ctx, box, flatAt(asked), 1)).toBe(true);
    expect(asked).toContainEqual([300, 500]);
    expect(ctx.count("fill")).toBe(1);
    expect(paintBoxOnGround(context(), null, flatAt(), 1)).toBe(false);
  });
});

describe("paintDrawingsOnGround", () => {
  const teams = new Map<number, TeamStyle>([
    [1, { fill: "#ff0000", edge: "#000" }],
  ]);
  const point: ReplayDrawing = {
    kind: "point",
    frame: 10,
    player: 0,
    team: 1,
    x: 640,
    z: 900,
    label: "attack here",
  };

  it("places a point on the ground at its position, with its label beside it facing the camera", () => {
    const ctx = context();
    const asked: [number, number][] = [];
    // The ground at a point is put on the canvas at a place of its own.
    const at: GroundAt = (x, z, out: MarkPlace) => {
      asked.push([x, z]);
      out.x = x / 2;
      out.y = z / 3;
      return true;
    };
    expect(paintDrawingsOnGround(ctx, [point], 20, at, 1, teams)).toBe(1);
    expect(asked).toEqual([[640, 900]]);
    const dot = ctx.calls.find((c) => c.op === "arc");
    expect(dot?.args.slice(0, 2)).toEqual([320, 300]);
    expect(
      ctx.calls.find((c) => c.op === "fill" && c.fillStyle === "#ff0000"),
    ).toBeDefined();
    const text = ctx.calls.find((c) => c.op === "fillText");
    expect(text?.text).toBe("attack here");
    expect(text?.args[1]).toBe(300);
  });

  it("lays a line on the ground through points between its ends", () => {
    const ctx = context();
    const asked: [number, number][] = [];
    const line: ReplayDrawing = {
      kind: "line",
      frame: 10,
      player: 0,
      x1: 0,
      z1: 0,
      x2: 240,
      z2: 480,
    };
    paintDrawingsOnGround(ctx, [line], 20, flatAt(asked), 1, teams);
    expect(asked).toContainEqual([0, 0]);
    expect(asked).toContainEqual([240, 480]);
    expect(asked).toContainEqual([120, 240]);
  });

  it("draws nothing before a drawing was made, after it was erased, or with the switch off", () => {
    const erased = { ...point, until: 30 };
    expect(
      paintDrawingsOnGround(context(), [erased], 5, flatAt(), 1, teams),
    ).toBe(0);
    expect(
      paintDrawingsOnGround(context(), [erased], 30, flatAt(), 1, teams),
    ).toBe(0);
    expect(paintDrawingsOnGround(context(), null, 20, flatAt(), 1, teams)).toBe(
      0,
    );
  });
});

/** A 4,096 by 3,072 elmo map at 0.01 scene units an elmo, raised in one half. */
const GROUND: DotGround = {
  field: fieldFromGrid({
    width: 2,
    height: 2,
    words: new Uint16Array([0, 40000, 0, 40000]),
  }),
  worldWidth: 4096,
  worldHeight: 3072,
  minHeight: 0,
  maxHeight: 600,
};
const SCALE = 0.01;
const WIDTH = 800;
const HEIGHT = 500;

function camera(): THREE.PerspectiveCamera {
  const c = new THREE.PerspectiveCamera(45, WIDTH / HEIGHT, 0.1, 1000);
  c.position.set(0, 70, 100);
  c.lookAt(0, 0, 0);
  c.updateMatrixWorld();
  c.updateProjectionMatrix();
  return c;
}

/** Where elmo `x, z` on the ground is on the canvas. */
function onScreen(cam: THREE.Camera, x: number, z: number) {
  const at = worldToScene({ x, z }, 4096, 3072, SCALE);
  const y = groundHeight(GROUND.field, x, z, 4096, 3072, 0, 600) * SCALE;
  const out: MarkPlace = { x: 0, y: 0, reach: 0 };
  expect(projectToCanvas(cam, at.x, y, at.z, WIDTH, HEIGHT, out)).toBe(true);
  return out;
}

const unit = (team: number, x: number, z: number): UnitMark => ({
  serial: 0,
  def: 0,
  team,
  x,
  z,
  fx: 0,
  fz: 1,
  health: 1,
  build: 1,
  flags: 0,
  stockpile: 0,
  shield: 0,
  params: 0,
  sight: 3,
});

describe("groundPoint", () => {
  it("finds the ground under a point of the canvas, on the hills too", () => {
    const cam = camera();
    for (const [x, z] of [
      [600, 700],
      [3500, 2500],
      [2048, 1536],
    ]) {
      const at = onScreen(cam, x, z);
      const found = groundPoint(cam, at.x, at.y, WIDTH, HEIGHT, SCALE, GROUND);
      expect(found?.x).toBeCloseTo(x, -1);
      expect(found?.z).toBeCloseTo(z, -1);
    }
  });

  it("holds a point past the edge on the map, and finds nothing in the sky", () => {
    const cam = camera();
    const off = groundPoint(cam, 0, HEIGHT, WIDTH, HEIGHT, SCALE, GROUND);
    expect(off?.x).toBeGreaterThanOrEqual(0);
    expect(off?.z).toBeLessThanOrEqual(3072);
    cam.position.set(0, 1, 100);
    cam.lookAt(0, 5, 0);
    cam.updateMatrixWorld();
    expect(groundPoint(cam, 400, 0, WIDTH, HEIGHT, SCALE, GROUND)).toBeNull();
  });

  it("makes a box from a drag that counts the same units as the same box on the flat map", () => {
    const cam = camera();
    const corners = [
      { x: 900, z: 800 },
      { x: 3000, z: 2200 },
    ];
    const [a, b] = corners.map((c) => {
      const at = onScreen(cam, c.x, c.z);
      return groundPoint(cam, at.x, at.y, WIDTH, HEIGHT, SCALE, GROUND);
    });
    if (!a || !b) throw new Error("the drag missed the ground");
    const header = {
      firstFrame: 0,
      unitDefs: ["tank"],
      unitTypes: [{ metalCost: 100 } as ReplayTrackUnitType],
      teams: [
        { id: 0, allyTeam: 0 },
        { id: 1, allyTeam: 1 },
      ],
      features: {
        def: [],
        team: [],
        x: [],
        z: [],
        first: [],
        last: [],
        metal: [],
      },
    } as unknown as ReplayTrackHeader;
    const units = [
      unit(0, 1000, 900),
      unit(0, 2900, 2100),
      unit(1, 2000, 1500),
      unit(1, 800, 800),
      unit(0, 3100, 2000),
    ];
    const track = {
      header,
      forEachUnit(_frame: number, visit: (u: UnitMark) => void) {
        for (const u of units) visit(u);
        return true;
      },
    };
    const in3d = countInBox(track, 0, boxFromCorners(a, b), [100]);
    const flat = countInBox(
      track,
      0,
      boxFromCorners(corners[0], corners[1]),
      [100],
    );
    expect(in3d).toEqual(flat);
    expect(in3d?.sides.map((s) => s.units)).toEqual([2, 1]);
  });
});

describe("lookAtBox", () => {
  it("turns the camera on the box's centre and stands back until it fills most of the view", () => {
    const cam = camera();
    const controls = {
      target: new THREE.Vector3(0, 0, 0),
      minDistance: 12,
      maxDistance: 300,
      update: vi.fn(),
    };
    const box = { minX: 1600, minZ: 1904, maxX: 2288, maxZ: 2400 };
    const before = cam.position.clone().sub(controls.target).normalize();
    lookAtBox(cam, controls, box, GROUND, SCALE);
    const centre = worldToScene({ x: 1944, z: 2152 }, 4096, 3072, SCALE);
    expect(controls.target.x).toBeCloseTo(centre.x);
    expect(controls.target.z).toBeCloseTo(centre.z);
    expect(controls.update).toHaveBeenCalled();
    // From the same side as before.
    const after = cam.position.clone().sub(controls.target).normalize();
    expect(after.dot(before)).toBeCloseTo(1);
    cam.lookAt(controls.target);
    cam.updateMatrixWorld();
    // Each corner is in view, and the box spans most of the view's width.
    const xs: number[] = [];
    for (const [x, z] of [
      [box.minX, box.minZ],
      [box.maxX, box.minZ],
      [box.maxX, box.maxZ],
      [box.minX, box.maxZ],
    ]) {
      const at = onScreen(cam, x, z);
      expect(at.x).toBeGreaterThanOrEqual(0);
      expect(at.x).toBeLessThanOrEqual(WIDTH);
      expect(at.y).toBeGreaterThanOrEqual(0);
      expect(at.y).toBeLessThanOrEqual(HEIGHT);
      xs.push(at.x);
    }
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(WIDTH / 2);
  });

  it("stands no nearer than the controls allow", () => {
    const cam = camera();
    const controls = {
      target: new THREE.Vector3(0, 0, 0),
      minDistance: 12,
      maxDistance: 300,
      update: () => {},
    };
    lookAtBox(
      cam,
      controls,
      { minX: 2000, minZ: 1500, maxX: 2010, maxZ: 1510 },
      GROUND,
      SCALE,
    );
    expect(cam.position.distanceTo(controls.target)).toBeCloseTo(12);
  });
});
