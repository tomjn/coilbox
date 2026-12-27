// @vitest-environment happy-dom

import * as THREE from "three";
import { describe, expect, it } from "vitest";

import type { LegoProject } from "../../model";
import type { SceneState } from "./sceneState";
import { applyHoverVisual, showSelection } from "./selectionAndHoverOutlines";

const project = {
  pieces: [
    { id: "leg", name: "leg", parentId: null },
    { id: "foot", name: "foot", parentId: "leg" },
  ],
} as unknown as LegoProject;

/** A leg and the foot under it, each a cube 2 wide, the foot 5 below. */
function scene() {
  const cube = () => new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
  const leg = new THREE.Group();
  const foot = new THREE.Group();
  const legMesh = cube();
  leg.add(legMesh, foot);
  foot.add(cube());
  foot.position.set(0, -5, 0);
  const root = new THREE.Group();
  root.add(leg);
  const overlay = () => new THREE.Mesh(new THREE.BufferGeometry());
  const state = {
    root,
    scene: new THREE.Scene(),
    groups: new Map([
      ["leg", leg],
      ["foot", foot],
    ]),
    selectOutlines: [],
    selectOverlays: [],
    selectedGroups: [],
    selectedIdsRef: { current: [] },
    hoveredId: null,
    hoverOutline: new THREE.BoxHelper(root),
    hoverOverlay: overlay(),
    hoverMark: new THREE.Points(),
  } as unknown as SceneState;

  const select = (ids: string[]) => {
    state.selectedIdsRef.current = ids;
    showSelection(state, project, ids);
    applyHoverVisual(state);
  };
  const hover = (id: string | null) => {
    state.hoveredId = id;
    applyHoverVisual(state);
  };
  /** What a move of the leg's turning point does to the scene: the origin goes
   *  one way and everything in the piece goes back the other. */
  const movePoint = (x: number) => {
    leg.position.x += x;
    legMesh.position.x -= x;
    foot.position.x -= x;
  };
  return { state, select, hover, movePoint };
}

function bounds(helper: THREE.BoxHelper) {
  const { min, max } = new THREE.Box3().setFromBufferAttribute(
    helper.geometry.attributes.position as THREE.BufferAttribute,
  );
  return [min.toArray(), max.toArray()];
}
const LEG_AND_FOOT = [
  [-1, -6, -1],
  [1, 1, 1],
];

describe("the box round a piece whose turning point moves", () => {
  it("still fits the selected piece", () => {
    const { state, select, movePoint } = scene();
    select(["leg"]);
    expect(bounds(state.selectOutlines[0])).toEqual(LEG_AND_FOOT);
    movePoint(3);
    select(["leg"]);
    expect(bounds(state.selectOutlines[0])).toEqual(LEG_AND_FOOT);
  });

  it("still fits a piece that was hovered before it was selected", () => {
    const { state, select, hover, movePoint } = scene();
    hover("leg");
    select(["leg"]);
    movePoint(3);
    select(["leg"]);
    expect(bounds(state.selectOutlines[0])).toEqual(LEG_AND_FOOT);
  });

  it("still fits a piece that was one of several selected", () => {
    const { state, select, movePoint } = scene();
    select(["foot", "leg"]);
    select(["foot"]);
    movePoint(3);
    select(["leg"]);
    expect(bounds(state.selectOutlines[0])).toEqual(LEG_AND_FOOT);
  });

  it("still fits the hovered piece", () => {
    const { state, hover, movePoint } = scene();
    hover("leg");
    movePoint(3);
    hover("leg");
    expect(bounds(state.hoverOutline)).toEqual(LEG_AND_FOOT);
  });
});
