import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { GuideLine, GuidePlane } from "../../guides";
import { type LegoPiece, type LegoProject, newProject } from "../../model";
import type { LegoPartInfo, LoadedPack } from "../../pack";
import { lookupOf } from "../../vertexLookup";
import {
  applySnap,
  placeConnectorHint,
  vertexSnapHint,
} from "./anchorsAndSnapping";
import type { SceneState } from "./sceneState";

vi.mock("../../vertexLookup", { spy: true });

type Vec3 = [number, number, number];

function part(id: string, min: Vec3, max: Vec3): LegoPartInfo {
  return {
    id,
    packId: "lego",
    shapeId: id,
    name: id,
    category: "grey",
    colourway: "grey",
    shape: "block",
    material: "metal",
    tags: [],
    vFirst: 0,
    vCount: 0,
    iFirst: 0,
    iCount: 0,
    bbox: { min, max },
    uvBox: { min: [0, 0], max: [1, 1] },
    pivot: [0, 0, 0],
    sourceNames: [],
    aliasCount: 0,
  };
}

const parts = [
  part("hull", [-1, -0.5, -2], [1, 0.5, 2]),
  part("leg", [-0.25, -1, -0.25], [0.25, 1, 0.25]),
];
const pack = {
  manifest: {},
  parts,
  byId: new Map(parts.map((p) => [p.id, p])),
} as unknown as LoadedPack;

function piece(id: string, partId: string | null, extra: Partial<LegoPiece>) {
  return {
    id,
    name: id,
    parentId: "root",
    partId,
    position: [0, 0, 0] as Vec3,
    rotation: [0, 0, 0] as Vec3,
    scale: [1, 1, 1] as Vec3,
    ...extra,
  };
}

/** A hull at the origin and a leg being dragged, as the scene would hold them. */
function drag(
  leg: Partial<LegoPiece>,
  customHull?: LegoPiece["customAnchors"],
  guidePlanes: GuidePlane[] = [],
  guideLines: GuideLine[] = [],
) {
  const base = newProject({
    id: "p",
    rootPieceId: "root",
    name: "walker",
    packId: "lego",
    packVersion: "1",
    now: "2026-10-17T00:00:00Z",
  });
  const project: LegoProject = {
    ...base,
    pieces: [
      ...base.pieces,
      piece("hull", "hull", customHull ? { customAnchors: customHull } : {}),
      piece("leg", "leg", leg),
    ],
  };
  const groups = new Map<string, THREE.Group>();
  for (const p of project.pieces) {
    const group = new THREE.Group();
    group.userData.pieceId = p.id;
    group.position.set(...p.position);
    group.rotation.set(...p.rotation);
    group.scale.set(...p.scale);
    group.updateMatrixWorld(true);
    groups.set(p.id, group);
  }
  const dragged = groups.get("leg") as THREE.Group;
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.set(0, 0, 10);
  const changes: unknown[][] = [];
  const state = {
    gizmo: { object: dragged, getMode: () => "translate" },
    groups,
    camera,
    renderer: { getSize: (v: THREE.Vector2) => v.set(800, 600) },
    projectRef: { current: project },
    packRef: { current: pack },
    rawRef: { current: null },
    snapping: true,
    vertexSnap: false,
    measure: {},
    guidePlanes,
    guideLines,
    seat: null,
    slide: null,
    targetAnchors: null,
    onSnapChange: (...args: unknown[]) => changes.push(args),
    seatMark: new THREE.Object3D(),
    seatOutline: { visible: false, setFromObject: () => {} },
  } as unknown as SceneState;
  return { state, dragged, changes };
}

describe("applySnap", () => {
  it("saves a join when the faces point at each other", () => {
    const { state, dragged } = drag({ position: [0, 1.52, 0] });

    applySnap(state);

    expect(dragged.position.y).toBeCloseTo(1.5);
    expect(state.seat).toEqual({
      parentId: "hull",
      connector: "-y",
      to: "+y",
    });
  });

  it("moves the piece and saves nothing when the faces point the same way", () => {
    // The leg's top is against the hull's top, and both face up.
    const { state, dragged } = drag({ position: [0, -0.48, 0] });

    applySnap(state);

    expect(dragged.position.y).toBeCloseTo(-0.5);
    expect(state.seat).toBeNull();
  });

  it("clears the seat when the drag moves away again", () => {
    const { state, dragged } = drag({ position: [0, 1.52, 0] });
    applySnap(state);
    expect(state.seat).not.toBeNull();

    dragged.position.set(0, 6, 0);
    applySnap(state);

    expect(state.seat).toBeNull();
  });

  it("steps a free piece by the part unit when no anchor is in reach", () => {
    const { state, dragged } = drag({ position: [0, 6.3, 0] });

    applySnap(state);

    expect(state.seat).toBeNull();
    expect(dragged.position.y).toBeCloseTo(6.25);
  });

  it("saves nothing with snapping off", () => {
    const { state } = drag({ position: [0, 1.52, 0] });
    state.snapping = false;

    applySnap(state);

    expect(state.seat).toBeNull();
  });

  it("joins through a custom connector on the part it seats against", () => {
    const nose = {
      id: "nose",
      name: "nose",
      position: [0, 0, 2] as Vec3,
      facing: [0, 0, 1] as Vec3,
    };
    // The leg lies along z with its -y face turned to -z, against the nose.
    const { state } = drag(
      { position: [0, 0, 3.02], rotation: [Math.PI / 2, 0, 0] },
      [nose],
    );

    applySnap(state);

    expect(state.seat?.to).toBe("nose");
    expect(state.seat?.parentId).toBe("hull");
  });
});

function plane(axis: "x" | "y" | "z", at: number, name = "guide"): GuidePlane {
  const normal: Vec3 = [
    axis === "x" ? 1 : 0,
    axis === "y" ? 1 : 0,
    axis === "z" ? 1 : 0,
  ];
  return {
    id: name,
    name,
    axis,
    normal,
    point: [normal[0] * at, normal[1] * at, normal[2] * at],
  };
}

describe("applySnap against guide planes", () => {
  it("lands an anchor exactly on the plane, over the move step", () => {
    const { state, dragged, changes } = drag(
      { position: [0.3, 6.3, 0] },
      undefined,
      [plane("y", 6, "deck")],
    );

    applySnap(state);

    expect(dragged.position.y).toBeCloseTo(6);
    // Across the plane it is the guide, along it the step: 0.3 steps to 0.25.
    expect(dragged.position.x).toBeCloseTo(0.25);
    expect(state.seat).toBeNull();
    expect(changes.at(-1)?.slice(0, 2)).toEqual([true, "deck"]);
  });

  it("leaves the step alone when the plane is out of reach", () => {
    const { state, dragged, changes } = drag(
      { position: [0, 6.3, 0] },
      undefined,
      [plane("y", 9)],
    );

    applySnap(state);

    expect(dragged.position.y).toBeCloseTo(6.25);
    expect(changes.at(-1)?.[0]).toBe(false);
  });

  it("gives way to an anchor in reach", () => {
    // The leg is 0.02 off seating on the hull's top at y = 1.5, and a plane at
    // 1.7 is within reach of the leg's middle too.
    const { state, dragged } = drag({ position: [0, 1.52, 0] }, undefined, [
      plane("y", 1.7),
    ]);

    applySnap(state);

    expect(dragged.position.y).toBeCloseTo(1.5);
  });

  it("is off while Alt is held", () => {
    const { state, dragged } = drag({ position: [0, 6.3, 0] }, undefined, [
      plane("y", 6),
    ]);
    state.snapping = false;

    applySnap(state);

    expect(dragged.position.y).toBe(6.3);
  });
});

describe("applySnap against guide lines", () => {
  const rail: GuideLine = {
    id: "rail",
    name: "rail",
    axis: "z",
    direction: [0, 0, 1],
    point: [0, 6, 0],
  };

  it("fixes the two coordinates across the line and steps the third", () => {
    const { state, dragged, changes } = drag(
      { position: [0.1, 6.3, 3.1] },
      undefined,
      [],
      [rail],
    );

    applySnap(state);

    expect(dragged.position.x).toBeCloseTo(0);
    expect(dragged.position.y).toBeCloseTo(6);
    expect(dragged.position.z).toBeCloseTo(3);
    expect(changes.at(-1)?.slice(0, 2)).toEqual([true, "rail"]);
  });

  it("gives way to an anchor in reach", () => {
    const { state, dragged } = drag(
      { position: [0, 1.52, 0] },
      undefined,
      [],
      [{ ...rail, point: [0, 1.7, 0] }],
    );

    applySnap(state);

    expect(dragged.position.y).toBeCloseTo(1.5);
  });

  it("is off while Alt is held", () => {
    const { state, dragged } = drag(
      { position: [0.2, 6.3, 3.1] },
      undefined,
      [],
      [rail],
    );
    state.snapping = false;

    applySnap(state);

    expect(dragged.position.x).toBe(0.2);
  });
});

describe("applySnap on a joined piece", () => {
  const joined = (position: Vec3) =>
    drag({
      parentId: "hull",
      position,
      connection: { connector: "-y", to: "+y" },
    });

  it("slides along the face in steps of the part unit", () => {
    const { state, dragged, changes } = joined([0.6, 3, 0.3]);

    applySnap(state);

    // The face is the hull's top, so the drag up off it is dropped.
    expect(dragged.position.toArray().map((n) => Number(n.toFixed(6)))).toEqual(
      [0.5, 1.5, 0.25],
    );
    expect(state.slide).toEqual([0.5, 0.25]);
    expect(state.seat).toBeNull();
    expect(changes.at(-1)).toEqual([false, undefined, 0.25, [0.5, 0.25]]);
  });

  it("does not seat against a neighbour's anchor", () => {
    // Within reach of the hull's own top anchor, which would seat a free piece.
    const { state } = joined([0.01, 1.52, 0.01]);

    applySnap(state);

    expect(state.seat).toBeNull();
    expect(state.slide).toEqual([0, 0]);
  });

  it("places freely with no step and no slide while Alt is held", () => {
    const { state, dragged } = joined([0.6, 3, 0.3]);
    state.snapping = false;

    applySnap(state);

    expect(dragged.position.toArray()).toEqual([0.6, 3, 0.3]);
    expect(state.slide).toBeNull();
  });

  it("leaves a free piece to the move step", () => {
    const { state } = drag({ position: [0.6, 3, 0.3] });

    applySnap(state);

    expect(state.slide).toBeNull();
  });

  it("clears the slide when the drag turns to Alt", () => {
    const { state } = joined([0.6, 3, 0.3]);
    applySnap(state);
    state.snapping = false;

    applySnap(state);

    expect(state.slide).toBeNull();
  });
});

/** The scene of `drag`, with each part's box drawn as its mesh and V held. */
function vertexDrag(
  leg: Partial<LegoPiece>,
  extra: LegoPiece[] = [],
  meshes: Record<string, THREE.BufferGeometry> = {},
) {
  const made = drag(leg);
  const { state } = made;
  state.projectRef.current.pieces.push(...extra);
  for (const p of state.projectRef.current.pieces) {
    let group = state.groups.get(p.id);
    if (!group) {
      group = new THREE.Group();
      group.position.set(...p.position);
      state.groups.set(p.id, group);
    }
    const box = pack.byId.get(p.partId ?? "")?.bbox;
    const geometry =
      meshes[p.id] ??
      (box &&
        new THREE.BoxGeometry(
          box.max[0] - box.min[0],
          box.max[1] - box.min[1],
          box.max[2] - box.min[2],
        ));
    if (!geometry) continue;
    const mesh = new THREE.Mesh(geometry);
    mesh.userData.pieceId = p.id;
    group.add(mesh);
  }
  state.vertexSnap = true;
  return made;
}

const at = (object: THREE.Object3D) =>
  object.position.toArray().map((n) => Number(n.toFixed(5)));

describe("applySnap with the vertex key held", () => {
  it("goes to a real edge of a sloped shape and joins nothing", () => {
    // A triangle whose tip is nowhere on its box's corners or face middles.
    const slope = new THREE.BufferGeometry().setAttribute(
      "position",
      new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 0.6, 0.8, 0], 3),
    );
    const { state, dragged, changes } = vertexDrag(
      { position: [0.9, 1.82, 0.27] },
      [],
      { hull: slope },
    );

    applySnap(state);

    // The leg's bottom corner, (-0.25, -1, -0.25), is on the tip.
    expect(at(dragged)).toEqual([0.85, 1.8, 0.25]);
    expect(state.seat).toBeNull();
    expect(changes.at(-1)?.[4]).toBe("hull");
  });

  it("saves no join where the faces would have made one", () => {
    const { state } = vertexDrag({ position: [0, 1.52, 0] });

    applySnap(state);

    expect(state.seat).toBeNull();
  });

  it("leaves a piece with nothing in reach where the drag put it", () => {
    const { state, dragged, changes } = vertexDrag({ position: [0, 6.3, 0] });

    applySnap(state);

    expect(dragged.position.y).toBe(6.3);
    expect(changes.at(-1)).toEqual([false]);
  });

  it("gives way to snapping being off", () => {
    const { state, dragged } = vertexDrag({ position: [0.8, 1.52, 1.8] });
    state.snapping = false;

    applySnap(state);

    expect(at(dragged)).toEqual([0.8, 1.52, 1.8]);
  });

  it("does nothing for a joined piece, which goes on sliding", () => {
    const { state } = vertexDrag({
      parentId: "hull",
      position: [0.6, 3, 0.3],
      connection: { connector: "-y", to: "+y" },
    });

    applySnap(state);

    expect(state.slide).toEqual([0.5, 0.25]);
  });

  it("takes no vertex of a hidden piece or of a child of the dragged one", () => {
    const { state, dragged } = vertexDrag({ position: [0, 6, 0] }, [
      piece("hidden", "leg", { position: [0.55, 6, 0], hidden: true }),
      piece("child", "leg", { parentId: "leg", position: [-0.55, 6, 0] }),
    ]);

    applySnap(state);

    expect(at(dragged)).toEqual([0, 6, 0]);
  });

  it("puts an empty piece on a vertex by its origin", () => {
    const { state, dragged } = vertexDrag({
      partId: null,
      position: [1.05, 0.55, 2.02],
    });

    applySnap(state);

    expect(at(dragged)).toEqual([1, 0.5, 2]);
  });

  it("builds no lookup without the key", () => {
    const { state } = vertexDrag({ position: [0, 1.52, 0] });
    state.vertexSnap = false;
    vi.mocked(lookupOf).mockClear();

    applySnap(state);

    expect(lookupOf).not.toHaveBeenCalled();
  });
});

describe("applySnap on the turning point", () => {
  function marker(position: Vec3, held: boolean) {
    const made = vertexDrag({ position: [0, 6, 0] });
    const mark = new THREE.Object3D();
    mark.position.set(...position);
    Object.assign(made.state, {
      pivotMark: mark,
      gizmo: { object: mark, getMode: () => "translate" },
      vertexSnap: held,
    });
    applySnap(made.state);
    return at(mark);
  }

  it("goes to a vertex of its own piece or of another", () => {
    expect(marker([0.3, 5.05, 0.3], true)).toEqual([0.25, 5, 0.25]);
    expect(marker([1.05, 0.55, 2.02], true)).toEqual([1, 0.5, 2]);
  });

  it("goes nowhere without the key", () => {
    expect(marker([1.05, 0.55, 2.02], false)).toEqual([1.05, 0.55, 2.02]);
  });
});

describe("vertexSnapHint", () => {
  it("names the piece", () => {
    expect(vertexSnapHint("hull")).toBe(
      "Snapped to a vertex of hull. Hold Alt to place freely",
    );
  });
});

describe("placeConnectorHint", () => {
  afterEach(() => i18n.loadAndActivate({ locale: "en", messages: {} }));

  it("calls what is being put on the model a connector", () => {
    expect(placeConnectorHint()).toBe(
      "Click the model to put a connector there. Escape to stop",
    );
  });

  it("follows the chosen language", () => {
    i18n.loadAndActivate({
      locale: "de",
      messages: {
        [msg`Click the model to put a connector there. Escape to stop`.id]:
          "Verbinder setzen",
      },
    });
    expect(placeConnectorHint()).toBe("Verbinder setzen");
  });
});
