// @vitest-environment happy-dom

import { cleanup, fireEvent, renderHook } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type MeshGroups, meshGroups } from "../../meshGroups";
import { getMeshGeometry } from "../../rawGeometry";
import { boxesMesh, geometryOf, meshPiece, unitOf } from "../../splitFixtures";
import { createHoverStore } from "./hoverStore";
import { FACE_COLOUR, ORIGIN_COLOUR } from "./ModelViewport";
import type { SceneState } from "./sceneState";
import { type SplitTool, useSplitTool } from "./useSplitTool";

afterEach(cleanup);

const IDLE = {
  measuring: false,
  stopMeasuring: () => {},
  pickingGuide: false,
  stopPickingGuide: () => {},
};

/** A hull of a small box and a large one, moved, with the tool on it. */
function setUp() {
  const raw = geometryOf([
    boxesMesh("m", [
      { at: [9, 0, 0], half: 1 },
      { at: [0, 0, 0], half: 2 },
      { at: [3, 3, 3], half: 1 },
    ]),
  ]);
  const project = unitOf([meshPiece(raw, "hull", "m")]);
  const mesh = new THREE.Mesh(
    getMeshGeometry(raw, "m") as THREE.BufferGeometry,
    new THREE.MeshBasicMaterial(),
  );
  const group = new THREE.Group();
  group.position.set(0, 3, 0);
  group.add(mesh);
  const attach = vi.fn();
  const detach = vi.fn();
  const state = {
    scene: new THREE.Scene(),
    root: new THREE.Group(),
    groups: new Map([["hull", group]]),
    selectOutlines: [],
    selectOverlays: [],
    selectedGroups: [],
    selectOverlayMaterial: new THREE.MeshBasicMaterial(),
    projectRef: { current: project },
    selectedIdsRef: { current: ["hull"] },
    placingAnchorRef: { current: false },
    onAimChangeRef: { current: undefined },
    gizmo: {
      attach,
      detach,
      getMode: () => "translate",
      setSpace: () => {},
    },
    packHandles: { visible: false, children: [] },
    packPreview: { visible: false },
    slideFrame: new THREE.Object3D(),
    splitTool: null,
    render: vi.fn(),
  } as unknown as SceneState;
  const hover = createHoverStore();
  const tool: SplitTool = {
    pieceId: "hull",
    groups: meshGroups(raw, "m") as MeshGroups,
    picked: new Set(),
    hover,
    onToggle: vi.fn(),
    onStop: vi.fn(),
  };
  const selectedIds = ["hull"];
  const sceneRef = { current: state };
  const view = renderHook(
    ({ now }: { now: SplitTool | null }) =>
      useSplitTool(sceneRef, false, now, project, selectedIds, IDLE),
    { initialProps: { now: tool as SplitTool | null } },
  );
  const layer = () =>
    state.scene.children.find(
      (child) => child instanceof THREE.Mesh,
    ) as THREE.Mesh;
  /** The colour of the wash at the first corner of each group's run. */
  const colours = () => {
    const at = layer().geometry.getAttribute("color");
    return [0, 24 * 3].map(
      (corner) =>
        new THREE.Color(at.getX(corner), at.getY(corner), at.getZ(corner)),
    );
  };
  return { state, tool, view, layer, colours, hover, detach };
}

/** Near enough: the wash keeps a colour in 8 bits. */
function isColour(colour: THREE.Color, hex: number): boolean {
  const want = new THREE.Color(hex);
  return (["r", "g", "b"] as const).every(
    (part) => Math.abs(colour[part] - want[part]) < 0.01,
  );
}

describe("the split tool in the view", () => {
  it("washes each group on the piece, with no handles and no other wash", () => {
    const { state, layer, colours, detach } = setUp();
    expect(layer().matrix.elements[13]).toBe(3);
    const [first, second] = colours();
    expect(first.equals(second)).toBe(false);
    expect(detach).toHaveBeenCalled();
    expect(state.selectOverlays[0].visible).toBe(false);
  });

  it("shows a picked group as selected and the hovered one as hovered", () => {
    const { tool, view, colours, hover, layer } = setUp();
    view.rerender({ now: { ...tool, picked: new Set([0]) } });
    hover.set("1");
    const [first, second] = colours();
    expect(isColour(first, ORIGIN_COLOUR)).toBe(true);
    expect(isColour(second, FACE_COLOUR)).toBe(true);
    const box = layer().children[0] as THREE.Box3Helper;
    expect(box.visible).toBe(true);
    expect(box.box.min.toArray()).toEqual([8, -1, -1]);

    hover.set(null);
    expect(isColour(colours()[1], FACE_COLOUR)).toBe(false);
    expect(box.visible).toBe(false);
  });

  it("colours triangles that face away, as the model draws them", () => {
    const { layer } = setUp();
    expect((layer().material as THREE.Material).side).toBe(THREE.DoubleSide);
  });

  it("takes it all away again when it ends", () => {
    const { state, view, layer } = setUp();
    view.rerender({ now: null });
    expect(layer()).toBeUndefined();
    expect(state.splitTool).toBeNull();
    expect(state.selectOverlays[0].visible).toBe(true);
  });

  it("ends on Escape", () => {
    const { tool } = setUp();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(tool.onStop).toHaveBeenCalledTimes(1);
  });
});
