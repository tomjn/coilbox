// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type LegoProject, newProject } from "../../model";
import type { LoadedPack } from "../../pack";
import type { ScriptTimeline } from "../../scriptPlayback";
import type { SceneState } from "./sceneState";
import type { StandInPlacement } from "./standInPlayback";
import { useGizmoMode } from "./useGizmoMode";
import { useModelSelection } from "./useModelSelection";
import { useScriptFrameStepping } from "./useScriptFrameStepping";

// The clock, run by hand. Only one frame is ever asked for at a time.
let now = 0;
let next: ((at: number) => void) | null = null;
vi.mock("@/lib/viewHold", () => ({
  viewNow: () => now,
  requestViewFrame: (callback: (at: number) => void) => {
    next = callback;
    return 1;
  },
  cancelViewFrame: () => {
    next = null;
  },
}));
// What the particles and the outlines draw is not what is asked about here.
vi.mock("./effectsPlayback", () => ({
  bakedVertices: () => new Map(),
  placeEffects: () => {},
}));
vi.mock("./selectionAndHoverOutlines", () => ({
  showSelection: () => {},
  applyHoverVisual: () => {},
}));

const FPS = 30;

/** Let `frames` of the script's clock go by in one drawn frame. */
function step(frames: number) {
  now += (frames * 1000) / FPS;
  const run = next;
  next = null;
  act(() => run?.(now));
}

function unit(): LegoProject {
  const base = newProject({
    id: "p",
    rootPieceId: "base",
    name: "walker",
    packId: "lego",
    packVersion: "1",
    now: "2026-08-21T00:00:00Z",
  });
  const piece = (id: string) => ({
    id,
    name: id,
    parentId: "base",
    partId: null,
    position: [0, 0, 0] as [number, number, number],
    rotation: [0, 0, 0] as [number, number, number],
    scale: [1, 1, 1] as [number, number, number],
  });
  return { ...base, pieces: [...base.pieces, piece("arm"), piece("leg")] };
}

/** A run of a hundred frames in which the arm turns a hundredth more each. */
const TIMELINE: ScriptTimeline = {
  fps: FPS,
  pieces: ["arm"],
  frames: Array.from({ length: 100 }, (_, i) => [0, 0, 0, 0, i / 100, 0]),
  hidden: [],
  error: null,
  warnings: [],
  asked: [],
  functions: [],
  linesRun: [],
  offsetsRun: [],
  events: [],
};

const PACK: LoadedPack = {
  manifest: {} as LoadedPack["manifest"],
  library: {
    packs: [],
    atlases: [
      {
        tex1: "atlas.png",
        packId: "lego",
        file: { name: "atlas.png", folder: null },
      },
    ],
    dir: "",
    problems: [],
  },
  parts: [],
  byId: new Map(),
  vertices: new Float32Array(),
  indices: new Uint16Array(),
};
const NO_STAND_IN: StandInPlacement = {
  track: null,
  attachPieces: new Map(),
  show: true,
};

function scene(project: LegoProject) {
  const root = new THREE.Group();
  const groups = new Map<string, THREE.Group>();
  for (const { id } of project.pieces) {
    const group = new THREE.Group();
    group.userData.pieceId = id;
    root.add(group);
    groups.set(id, group);
  }
  let mode = "translate";
  const gizmo = {
    object: undefined as THREE.Object3D | undefined,
    attach: (object: THREE.Object3D) => {
      gizmo.object = object;
    },
    detach: () => {
      gizmo.object = undefined;
    },
    getMode: () => mode,
    setMode: (to: string) => {
      mode = to;
    },
  };
  return {
    root,
    scene: new THREE.Scene(),
    overlay: new THREE.Group(),
    groups,
    rest: new Map(),
    baked: [],
    lifted: new Map(),
    imported: null,
    drive: null,
    restTilt: new THREE.Quaternion(),
    selectedGroups: [],
    selectOutlines: [],
    selectOverlays: [],
    hoveredId: null,
    hoverOutline: { visible: false },
    pieceCollisionBoxes: new Map(),
    collision: null,
    collisionHandles: new THREE.Group(),
    packHandles: new THREE.Group(),
    packPreview: new THREE.Group(),
    slideFrame: new THREE.Group(),
    groupPivot: new THREE.Group(),
    aimMark: new THREE.Group(),
    standIn: new THREE.Group(),
    effects: { object: new THREE.Group() },
    planted: null,
    skeleton: null,
    posing: false,
    playing: false,
    gizmo,
    selectedIdsRef: { current: [] as string[] },
    placingAnchorRef: { current: false },
    projectRef: { current: project },
    onAimChangeRef: { current: undefined },
    render: () => {},
  } as unknown as SceneState;
}

/** The hooks that point the handles, in the viewport's own order. */
function show() {
  const project = unit();
  const state = scene(project);
  const sceneRef = { current: state };
  const onFrame = vi.fn<(frame: number) => void>();
  const refs = {
    packRef: { current: PACK },
    rawRef: { current: null },
    projectRef: { current: project },
    scriptTimelineRef: { current: TIMELINE },
    scriptPausedRef: { current: false },
    scriptFrameRef: { current: 0 },
    onScriptFrameRef: { current: onFrame },
    placingAnchorRef: { current: false },
  };
  const initialProps = {
    selectedIds: ["arm"],
    playing: true,
    mode: "translate" as "translate" | "rotate",
  };
  let props = initialProps;
  const { rerender } = renderHook(
    ({ selectedIds, playing, mode }) => {
      state.selectedIdsRef.current = selectedIds;
      useModelSelection(sceneRef, selectedIds, project, false);
      useGizmoMode(sceneRef, mode, false, false, false);
      useScriptFrameStepping(sceneRef, {
        playing,
        reduceMotion: false,
        scriptPaused: false,
        scriptTimeline: TIMELINE,
        scriptFrame: 0,
        standIn: NO_STAND_IN,
        showEffects: false,
        follow: false,
        ...refs,
      });
    },
    { initialProps },
  );
  return {
    state,
    onFrame,
    change: (over: Partial<typeof initialProps>) => {
      props = { ...props, ...over };
      rerender(props);
    },
  };
}

beforeEach(() => {
  now = 0;
  next = null;
});
afterEach(cleanup);

describe("picking a piece while a script run plays (#6755)", () => {
  it("goes on from the frame it was on", () => {
    const { state, onFrame, change } = show();
    // The half keeps rounding from dropping a frame.
    step(30.5);
    expect(onFrame).toHaveBeenLastCalledWith(30);

    change({ selectedIds: ["leg"] });
    step(1);
    expect(onFrame).toHaveBeenLastCalledWith(31);
    expect(state.groups.get("arm")?.rotation.y).toBeCloseTo(0.31);

    change({ selectedIds: [] });
    step(1);
    expect(onFrame).toHaveBeenLastCalledWith(32);
  });

  it("keeps the move handles off until it stops, then puts them on the pick", () => {
    const { state, change } = show();
    expect(state.gizmo.object).toBeUndefined();
    step(10);

    change({ selectedIds: ["leg"] });
    expect(state.gizmo.object).toBeUndefined();
    change({ mode: "rotate" });
    expect(state.gizmo.object).toBeUndefined();

    change({ playing: false });
    expect(state.gizmo.object).toBe(state.groups.get("leg"));
  });
});
