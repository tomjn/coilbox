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
  const cube = (pieceId: string) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
    mesh.userData.pieceId = pieceId;
    return mesh;
  };
  const leg = new THREE.Group();
  const foot = new THREE.Group();
  const legMesh = cube("leg");
  leg.add(legMesh, foot);
  foot.add(cube("foot"));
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
  return { state, leg, select, hover, movePoint };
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

  it("leaves out a mark that has not been drawn again yet", () => {
    const { state, leg, select, movePoint } = scene();
    // A join face or a snap point stands on the piece's own surface.
    leg.add(
      new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(1, 1, 1),
          new THREE.Vector3(1, -1, 1),
        ]),
      ),
    );
    select(["leg"]);
    movePoint(3);
    select(["leg"]);
    expect(bounds(state.selectOutlines[0])).toEqual(LEG_AND_FOOT);
  });

  it("is a point on an empty piece", () => {
    const { state, leg, select } = scene();
    leg.clear();
    leg.position.set(4, 5, 6);
    select(["leg"]);
    expect(bounds(state.selectOutlines[0])).toEqual([
      [4, 5, 6],
      [4, 5, 6],
    ]);
  });

  it("still fits the hovered piece", () => {
    const { state, hover, movePoint } = scene();
    hover("leg");
    movePoint(3);
    hover("leg");
    expect(bounds(state.hoverOutline)).toEqual(LEG_AND_FOOT);
  });
});
