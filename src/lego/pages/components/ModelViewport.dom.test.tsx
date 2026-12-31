// @vitest-environment happy-dom

/**
 * The scene graph the viewport builds from a document (issue #586).
 *
 * `syncScene` is the seam between the piece hierarchy and three.js: a `Group`
 * per piece, carrying a `Mesh` when the piece has a part, hung off the group of
 * whatever piece carries it. None of that is drawing, so it is checked here
 * without a WebGL context. The rest of the viewport is: the camera, the gizmo,
 * the snapping and the highlights all need a real canvas and are not covered.
 *
 * The bug this is really about: the document does not promise a parent comes
 * before its children, so a piece whose parent came later in the array once got
 * hung off the scene root. On screen that is a piece sitting in the wrong place
 * with no error anywhere, until some later edit happened to sync again.
 */

import * as THREE from "three";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { unitObject } from "../../candidatePictures";
import { twoLibraries } from "../../fixtures/secondLibrary";
import { type LegoPiece, type LegoProject, newProject } from "../../model";
import type { LegoPartInfo, LoadedPack } from "../../pack";
import { setShapeLists } from "../../pack";
import type { RawGeometry } from "../../rawGeometry";
import type { ScriptOutput, ScriptTimeline } from "../../scriptPlayback";
import {
  getShapeGeometry,
  setShapeRoundPanels,
  setShapeSwatches,
} from "../../shapes";
import { applyTimelineFrame } from "./animationPlayback";
import { buildEffectsLayer, type EffectsLayer } from "./effectsLayer";
import {
  bakedVertices,
  type PieceVertices,
  placeEffects,
} from "./effectsPlayback";
import { type SceneGraph, type SceneState, syncScene } from "./sceneState";
import { buildModule } from "./TileGrid";

// The textures a lifted piece's material was made from, and how many were
// freed. Made without loading anything, since there is no store to load from.
let madeFor: unknown[] = [];
let freed = 0;
vi.mock("../../geometry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../geometry")>()),
  importedMaterial: (textures: { texture?: unknown }) => {
    madeFor.push(textures.texture);
    return {
      material: new THREE.MeshStandardMaterial(),
      dispose: () => {
        freed += 1;
      },
    };
  },
}));

import {
  placeStandIn,
  type StandInPlacement,
  standInFor,
} from "./standInPlayback";

/** A pack holding one part: a triangle a metre out along x and z. */
function pack(): LoadedPack {
  const part: LegoPartInfo = {
    id: "tri",
    packId: "lego",
    shapeId: "tri",
    name: "tri",
    category: "grey",
    colourway: "grey",
    shape: "tri",
    material: "metal",
    tags: [],
    vFirst: 0,
    vCount: 3,
    iFirst: 0,
    iCount: 3,
    bbox: { min: [0, 0, 0], max: [1, 0, 1] },
    uvBox: { min: [0, 0], max: [1, 1] },
    pivot: [0, 0, 0],
    sourceNames: [],
    aliasCount: 0,
  };
  return {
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
    parts: [part],
    byId: new Map([["tri", part]]),
    // x, y, z, nx, ny, nz, u, v
    vertices: new Float32Array([
      0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 1,
    ]),
    indices: new Uint16Array([0, 1, 2]),
  };
}

const loaded = pack();

function piece(id: string, parentId: string | null): LegoPiece {
  return {
    id,
    name: id,
    parentId,
    partId: null,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  };
}

/** A document whose root is `base`, carrying exactly the pieces given. */
function project(...pieces: LegoPiece[]): LegoProject {
  const base = newProject({
    id: "p",
    rootPieceId: "base",
    name: "walker",
    packId: "lego",
    packVersion: "1",
    now: "2026-08-21T00:00:00Z",
  });
  return { ...base, pieces: [...base.pieces, ...pieces] };
}

/**
 * Everything `syncScene` reaches for. The gizmo is a stand-in: all that is
 * asked of it is whether it is holding a group that is about to leave.
 */
function graph(): SceneGraph & { detached: number } {
  const state = {
    root: new THREE.Group(),
    groups: new Map<string, THREE.Group>(),
    imported: null,
    lifted: new Map(),
    detached: 0,
    gizmo: {
      object: undefined as THREE.Object3D | undefined,
      detach() {
        state.detached += 1;
        state.gizmo.object = undefined;
      },
    },
  };
  return state as unknown as SceneGraph & { detached: number };
}

let scene: ReturnType<typeof graph>;

beforeEach(() => {
  scene = graph();
  madeFor = [];
  freed = 0;
});

/** The group standing for a piece, or a failure saying which piece is missing. */
function groupOf(pieceId: string): THREE.Group {
  const group = scene.groups.get(pieceId);
  if (!group) throw new Error(`no group for ${pieceId}`);
  return group;
}

/** What carries a piece's group in the scene, by piece id, or "root". */
function carrierOf(pieceId: string): string {
  const group = groupOf(pieceId);
  if (group.parent === scene.root) return "root";
  const id = group.parent?.userData.pieceId;
  return typeof id === "string" ? id : "nowhere";
}

describe("mirroring the piece hierarchy", () => {
  it("gives every piece a group of its own, tagged with the piece it is", () => {
    syncScene(
      scene,
      loaded,
      null,
      project(piece("hull", "base"), piece("turret", "hull")),
    );

    expect([...scene.groups.keys()].sort()).toEqual(["base", "hull", "turret"]);
    expect(scene.groups.get("turret")?.userData.pieceId).toBe("turret");
  });

  it("hangs each piece off the group of the piece that carries it", () => {
    syncScene(
      scene,
      loaded,
      null,
      project(piece("hull", "base"), piece("turret", "hull")),
    );

    expect(carrierOf("base")).toBe("root");
    expect(carrierOf("hull")).toBe("base");
    expect(carrierOf("turret")).toBe("hull");
  });

  /**
   * The one this file exists for. Nothing orders the array, and reparenting a
   * piece leaves it where it already was, so a child can and does come first.
   */
  it("hangs a piece off its parent even when the parent comes later in the array", () => {
    syncScene(
      scene,
      loaded,
      null,
      project(piece("turret", "hull"), piece("hull", "base")),
    );

    expect(carrierOf("turret")).toBe("hull");
    expect(carrierOf("hull")).toBe("base");
  });

  /** The same in reverse: the whole unit written child-first. */
  it("builds a chain written entirely backwards", () => {
    syncScene(
      scene,
      loaded,
      null,
      project(
        piece("barrel", "turret"),
        piece("turret", "hull"),
        piece("hull", "base"),
      ),
    );

    expect(carrierOf("barrel")).toBe("turret");
    expect(carrierOf("turret")).toBe("hull");
    expect(carrierOf("hull")).toBe("base");
  });

  /** A piece whose parent is gone would otherwise be nowhere at all. */
  it("puts a piece with no parent on the scene root", () => {
    syncScene(scene, loaded, null, project(piece("stray", null)));
    expect(carrierOf("stray")).toBe("root");
  });
});

describe("drawing a generated shape (#3325)", () => {
  const meshOf = (pieceId: string) =>
    groupOf(pieceId).children.find(
      (child): child is THREE.Mesh => child instanceof THREE.Mesh,
    );

  it("draws a shape's own mesh, seated by its pivot", () => {
    const shape = {
      kind: "cylinder",
      size: [2, 1, 2] as [number, number, number],
      swatch: "tan",
    };
    syncScene(
      scene,
      loaded,
      null,
      project({ ...piece("wheel", "base"), shape, pivot: [0, -0.5, 0] }),
    );
    const mesh = meshOf("wheel");
    expect(mesh?.geometry).toBe(getShapeGeometry(shape));
    // `+ 0` turns the negative zeros of the other two axes into plain ones.
    expect(mesh?.position.toArray().map((v) => v + 0)).toEqual([0, 0.5, 0]);
  });

  it("draws nothing for a kind this build does not know", () => {
    const shape = {
      kind: "torus",
      size: [1, 1, 1] as [number, number, number],
      swatch: "tan",
    };
    syncScene(scene, loaded, null, project({ ...piece("odd", "base"), shape }));
    expect(meshOf("odd")).toBeUndefined();
  });
});

describe("following an edit", () => {
  it("keeps a piece's own group across edits, so its buffers are not rebuilt", () => {
    const before = project(piece("hull", "base"));
    syncScene(scene, loaded, null, before);
    const hull = scene.groups.get("hull");

    syncScene(scene, loaded, null, {
      ...before,
      pieces: before.pieces.map((p) =>
        p.id === "hull" ? { ...p, position: [1, 2, 3] } : p,
      ),
    });

    expect(scene.groups.get("hull")).toBe(hull);
    expect(hull?.position.toArray()).toEqual([1, 2, 3]);
  });

  it("moves a piece to its new parent when it is reparented", () => {
    const before = project(
      piece("hull", "base"),
      piece("turret", "hull"),
      piece("skirt", "base"),
    );
    syncScene(scene, loaded, null, before);
    expect(carrierOf("turret")).toBe("hull");

    syncScene(scene, loaded, null, {
      ...before,
      pieces: before.pieces.map((p) =>
        p.id === "turret" ? { ...p, parentId: "skirt" } : p,
      ),
    });

    expect(carrierOf("turret")).toBe("skirt");
    expect(scene.groups.get("hull")?.children).toHaveLength(0);
  });

  it("takes a deleted piece's group out of the scene and off the register", () => {
    const before = project(piece("hull", "base"), piece("turret", "hull"));
    syncScene(scene, loaded, null, before);
    const turret = scene.groups.get("turret");

    syncScene(scene, loaded, null, {
      ...before,
      pieces: before.pieces.filter((p) => p.id !== "turret"),
    });

    expect(scene.groups.has("turret")).toBe(false);
    expect(turret?.parent).toBeNull();
  });

  /**
   * The gizmo warns on its next render if the object it is holding has left the
   * scene graph, so it has to let go first. This is the only place a group's
   * removal is decided, so it is the only place that can know.
   */
  it("takes the gizmo off a piece before deleting it", () => {
    const before = project(piece("hull", "base"));
    syncScene(scene, loaded, null, before);
    scene.gizmo.object = groupOf("hull");

    syncScene(scene, loaded, null, {
      ...before,
      pieces: before.pieces.filter((p) => p.id !== "hull"),
    });

    expect(scene.detached).toBe(1);
    expect(scene.gizmo.object).toBeUndefined();
  });

  it("leaves the gizmo alone when it is holding a piece that is staying", () => {
    const before = project(piece("hull", "base"), piece("turret", "hull"));
    syncScene(scene, loaded, null, before);
    scene.gizmo.object = groupOf("hull");

    syncScene(scene, loaded, null, {
      ...before,
      pieces: before.pieces.filter((p) => p.id !== "turret"),
    });

    expect(scene.detached).toBe(0);
  });
});

describe("what a group carries", () => {
  it("puts a mesh on a piece that has a part, and none on one that has not", () => {
    syncScene(
      scene,
      loaded,
      null,
      project(
        { ...piece("hull", "base"), partId: "tri" },
        piece("flare", "base"),
      ),
    );

    expect(
      scene.groups
        .get("hull")
        ?.children.some((child) => child instanceof THREE.Mesh),
    ).toBe(true);
    expect(scene.groups.get("flare")?.children).toHaveLength(0);
  });

  /** A part can be swapped for none, and the mesh has to go with it. */
  it("takes the mesh away when a piece loses its part", () => {
    const before = project({ ...piece("hull", "base"), partId: "tri" });
    syncScene(scene, loaded, null, before);

    syncScene(scene, loaded, null, {
      ...before,
      pieces: before.pieces.map((p) =>
        p.id === "hull" ? { ...p, partId: null } : p,
      ),
    });

    expect(scene.groups.get("hull")?.children).toHaveLength(0);
  });

  it("carries the piece's own placement on its group", () => {
    syncScene(scene, loaded, null, {
      ...project(),
      pieces: [
        {
          ...piece("hull", "base"),
          position: [1, 2, 3],
          rotation: [0.5, 0, 0],
          scale: [2, 2, 2],
        },
        ...project().pieces,
      ],
    });

    const hull = scene.groups.get("hull");
    expect(hull?.position.toArray()).toEqual([1, 2, 3]);
    expect(hull?.rotation.x).toBeCloseTo(0.5);
    expect(hull?.scale.toArray()).toEqual([2, 2, 2]);
  });

  /** Hiding is editor-only and never reaches the export, so it is the group's
   *  visibility rather than anything in the document's geometry. */
  it("hides a piece the builder has switched off", () => {
    syncScene(
      scene,
      loaded,
      null,
      project(
        { ...piece("hull", "base"), hidden: true },
        piece("skirt", "base"),
      ),
    );

    expect(scene.groups.get("hull")?.visible).toBe(false);
    expect(scene.groups.get("skirt")?.visible).toBe(true);
  });
});

describe("a unit of parts holding pieces lifted from a game (#3259)", () => {
  /** One mesh, `mod/m0`, as a unit's sidecar holds it after a lift. */
  const raw: RawGeometry = {
    byId: new Map([
      [
        "mod/m0",
        {
          id: "mod/m0",
          vFirst: 0,
          vCount: 3,
          iFirst: 0,
          iCount: 3,
          bbox: { min: [0, 0, 0], max: [1, 0, 1] },
        },
      ],
    ]),
    vertices: loaded.vertices,
    indices: new Uint32Array([0, 1, 2]),
  };
  const lifted = (id: string, key = "aa.dds"): LegoPiece => ({
    ...piece(id, "base"),
    meshId: "mod/m0",
    lifted: {
      game: { name: "SF", archive: "sf.sdz" },
      member: "objects3d/armcom.s3o",
      texture: { key, name: "arm_1.dds" },
    },
  });
  const material = (pieceId: string) =>
    (
      scene.groups
        .get(pieceId)
        ?.children.find((child) => child instanceof THREE.Mesh) as
        | THREE.Mesh
        | undefined
    )?.material;

  it("draws a part from the atlas and a lifted piece with its game's texture", () => {
    syncScene(
      scene,
      loaded,
      raw,
      project({ ...piece("hull", "base"), partId: "tri" }, lifted("turret")),
    );

    expect(material("hull")).toBeDefined();
    expect(material("turret")).toBeDefined();
    expect(material("turret")).not.toBe(material("hull"));
    expect(madeFor).toEqual([{ key: "aa.dds", name: "arm_1.dds" }]);
  });

  it("shares one material between lifted pieces with the same textures", () => {
    syncScene(
      scene,
      loaded,
      raw,
      project(lifted("turret"), lifted("barrel"), lifted("dish", "bb.dds")),
    );

    expect(material("barrel")).toBe(material("turret"));
    expect(material("dish")).not.toBe(material("turret"));
    expect(scene.lifted.size).toBe(2);
  });

  it("frees a lifted material once no piece draws with it", () => {
    const before = project(lifted("turret"));
    syncScene(scene, loaded, raw, before);

    syncScene(scene, loaded, raw, project());

    expect(scene.lifted.size).toBe(0);
    expect(freed).toBe(1);
  });
});

describe("placeStandIn", () => {
  /** Enough of a scene for `placeStandIn`: a group per piece, a stand-in, and
   *  a radius. Nothing here draws. */
  function standInScene(): SceneState {
    const base = new THREE.Group();
    const arm = new THREE.Group();
    base.add(arm);
    return {
      root: new THREE.Group(),
      selectedGroups: [],
      selectOutlines: [],
      selectOverlays: [],
      hoveredId: null,
      pieceCollisionBoxes: new Map(),
      standIn: new THREE.Group(),
      standInRadius: 10,
      rest: new Map([
        ["base", [0, 0, 0]],
        ["arm", [0, 4, 0]],
      ]),
      groups: new Map([
        ["base", base],
        ["arm", arm],
      ]),
    } as unknown as SceneState;
  }

  const doc = project(piece("arm", "base"));

  it("shows nothing at all for a scenario with no track", () => {
    const state = standInScene();
    placeStandIn(
      state,
      doc,
      { track: null, attachPieces: new Map(), show: true },
      null,
      0,
    );

    expect(state.standIn.visible).toBe(false);
  });

  it("shows it where a track's keys put it", () => {
    const state = standInScene();
    placeStandIn(
      state,
      doc,
      {
        track: { keys: [{ frame: 0, pos: [1, 0, 2] }] },
        attachPieces: new Map(),
        show: true,
      },
      null,
      0,
    );

    expect(state.standIn.visible).toBe(true);
    expect(state.standIn.position.toArray()).toEqual([10, 0, 20]);
  });

  it("stays hidden while the toggle is off, track or no track", () => {
    const state = standInScene();
    placeStandIn(
      state,
      doc,
      {
        track: { keys: [{ frame: 0, pos: [1, 0, 2] }] },
        attachPieces: new Map(),
        show: false,
      },
      null,
      0,
    );

    expect(state.standIn.visible).toBe(false);
  });

  /** A build with no timeline at all never asked the run whether building
   *  started, so there is nothing to say it did. */
  it("hides a factory's buildee with no timeline to say building started", () => {
    const state = standInScene();
    placeStandIn(
      state,
      doc,
      {
        track: {
          keys: [{ frame: 0, pos: [0, 0, 0] }],
          attach: { from: "QueryBuildInfo", until: null },
        },
        attachPieces: new Map([["QueryBuildInfo", "arm"]]),
        show: true,
      },
      null,
      0,
    );

    expect(state.standIn.visible).toBe(false);
  });

  /** Before the run's own `build-start` frame, the script may still be
   *  opening the factory's doors, so there is nothing to show yet. */
  it("hides a factory's buildee before the run says building started", () => {
    const state = standInScene();
    const timeline = run(10, () => 0, [{ frame: 5, kind: "build-start" }]);
    placeStandIn(
      state,
      doc,
      {
        track: {
          keys: [{ frame: 0, pos: [0, 0, 0] }],
          attach: { from: "QueryBuildInfo", until: null },
        },
        attachPieces: new Map([["QueryBuildInfo", "arm"]]),
        show: true,
      },
      timeline,
      4,
    );

    expect(state.standIn.visible).toBe(false);
  });

  /** From `build-start` on, the buildee rides the piece's own posed world
   *  position, the way `UpdateBuild` carries it, rather than sitting at its
   *  rest position. */
  it("rides the build piece's posed position from build-start", () => {
    const state = standInScene();
    state.groups.get("arm")?.position.set(0, 99, 0);
    const timeline = run(10, () => 0, [{ frame: 5, kind: "build-start" }]);
    placeStandIn(
      state,
      doc,
      {
        track: {
          keys: [{ frame: 0, pos: [0, 0, 0] }],
          attach: { from: "QueryBuildInfo", until: null },
        },
        attachPieces: new Map([["QueryBuildInfo", "arm"]]),
        show: true,
      },
      timeline,
      5,
    );

    expect(state.standIn.visible).toBe(true);
    expect(state.standIn.position.toArray()).toEqual([0, 99, 0]);
  });

  /** A build pad turned by +0.5 radians about y turns the stand-in the same
   *  way, per `Factory.cpp`'s `GetHeadingFromVector`. */
  it("turns with the build piece", () => {
    const state = standInScene();
    state.groups.get("arm")?.rotation.set(0, 0.5, 0);
    const timeline = run(10, () => 0, [{ frame: 5, kind: "build-start" }]);
    placeStandIn(
      state,
      doc,
      {
        track: {
          keys: [{ frame: 0, pos: [0, 0, 0] }],
          attach: { from: "QueryBuildInfo", until: null },
        },
        attachPieces: new Map([["QueryBuildInfo", "arm"]]),
        show: true,
      },
      timeline,
      5,
    );

    expect(state.standIn.rotation.y).toBeCloseTo(0.5);
  });

  /**
   * A probe that named no piece leaves the stand-in on its keyed position
   * rather than dropping it to the origin. Saying so is the panel's job. Not
   * lying about where it is, is this function's.
   */
  it("holds the keyed position when the probe named no piece", () => {
    const state = standInScene();
    const timeline = run(10, () => 0, [{ frame: 5, kind: "build-start" }]);
    placeStandIn(
      state,
      doc,
      {
        track: {
          keys: [{ frame: 0, pos: [0, 1, 4] }],
          attach: { from: "QueryBuildInfo", until: null },
        },
        attachPieces: new Map(),
        show: true,
      },
      timeline,
      5,
    );

    expect(state.standIn.visible).toBe(true);
    expect(state.standIn.position.toArray()).toEqual([0, 10, 40]);
  });

  /** Before anything has let it go, a `fromRelease` key is measured from the
   *  unit's origin, the same as any other key. */
  it("measures a fromRelease key from the origin before anything is let go", () => {
    const state = standInScene();
    state.groups.get("arm")?.position.set(0, 7, 0);
    placeStandIn(
      state,
      doc,
      {
        track: {
          keys: [{ frame: 0, pos: [0, -0.5, 0], fromRelease: true }],
        },
        attachPieces: new Map(),
        show: true,
      },
      null,
      0,
    );

    expect(state.standIn.position.toArray()).toEqual([0, -5, 0]);
  });

  /** A run of `frames` frames over `base` and `arm`, with the arm moved along x
   *  by `armX(frame)` and nothing else moving. */
  function run(
    frames: number,
    armX: (frame: number) => number,
    events: ScriptOutput[],
  ): ScriptTimeline {
    return {
      fps: 30,
      pieces: ["base", "arm"],
      frames: Array.from({ length: frames }, (_, f) => [
        0,
        0,
        0,
        0,
        0,
        0,
        armX(f),
        0,
        0,
        0,
        0,
        0,
      ]),
      hidden: [],
      error: null,
      warnings: [],
      asked: [],
      functions: [],
      linesRun: [],
      offsetsRun: [],
      events,
    };
  }

  const held = {
    track: { keys: [{ frame: 0, pos: [9, 0, 9] as [number, number, number] }] },
    attachPieces: new Map(),
    show: true,
  };

  /** The track says one place and the script says another. The script wins. */
  it("rides the piece its script attached it to, from the attach's own frame", () => {
    const state = standInScene();
    state.groups.get("base")?.position.set(3, 0, 0);
    state.groups.get("arm")?.position.set(0, 7, 0);
    const timeline = run(4, () => 0, [
      { frame: 2, kind: "attach", unit: 2, piece: "arm" },
    ]);

    placeStandIn(state, doc, held, timeline, 2);

    expect(state.standIn.visible).toBe(true);
    expect(state.standIn.position.toArray()).toEqual([3, 7, 0]);
    expect(state.standIn.rotation.y).toBe(0);
  });

  /** `rts/Rendering/Units/UnitDrawer.cpp:418` draws nothing in the void. */
  it("hides it in the void", () => {
    const state = standInScene();
    const timeline = run(4, () => 0, [
      { frame: 1, kind: "attach", unit: 2, piece: null },
    ]);

    placeStandIn(state, doc, held, timeline, 2);

    expect(state.standIn.visible).toBe(false);
  });

  /** Let go where the piece was on the frame before the drop, which is the
   *  last place the engine put it (`rts/Sim/Units/Unit.cpp:718-757`). */
  it("leaves it where the piece was the frame before the drop", () => {
    const state = standInScene();
    const timeline = run(6, (f) => (f === 0 ? 0 : f === 1 ? 5 : 9), [
      { frame: 0, kind: "attach", unit: 2, piece: "arm" },
      { frame: 2, kind: "drop", unit: 2 },
    ]);
    applyTimelineFrame(state, doc, timeline, 4);

    placeStandIn(state, doc, held, timeline, 4);

    // The arm rests at y 4 and was 5 along x on frame 1.
    expect(state.standIn.position.toArray()).toEqual([5, 4, 0]);
    // Posed back to the frame being drawn.
    expect(state.groups.get("arm")?.position.toArray()).toEqual([9, 4, 0]);
  });

  /** Scrubbing back and forth gives the same picture each time. */
  it("gives the same release point however it is reached", () => {
    const state = standInScene();
    const timeline = run(6, (f) => f, [
      { frame: 0, kind: "attach", unit: 2, piece: "arm" },
      { frame: 3, kind: "drop", unit: 2 },
    ]);
    applyTimelineFrame(state, doc, timeline, 5);
    placeStandIn(state, doc, held, timeline, 5);
    const first = state.standIn.position.toArray();
    applyTimelineFrame(state, doc, timeline, 1);
    placeStandIn(state, doc, held, timeline, 1);
    applyTimelineFrame(state, doc, timeline, 5);
    placeStandIn(state, doc, held, timeline, 5);

    expect(state.standIn.position.toArray()).toEqual(first);
    expect(first).toEqual([2, 4, 0]);
  });

  it("follows the track from the release point once it is let go", () => {
    const state = standInScene();
    const timeline = run(20, () => 0, [
      { frame: 0, kind: "attach", unit: 2, piece: "arm" },
      { frame: 2, kind: "drop", unit: 2 },
    ]);
    const track = {
      keys: [
        { frame: 0, pos: [9, 9, 9] as [number, number, number] },
        {
          frame: 12,
          pos: [0, 1, 0] as [number, number, number],
          fromRelease: true,
        },
      ],
    };

    placeStandIn(
      state,
      doc,
      { track, attachPieces: new Map(), show: true },
      timeline,
      7,
    );

    // Halfway from (0, 4, 0) to ten elmos above it.
    expect(state.standIn.position.toArray()).toEqual([0, 9, 0]);
  });

  describe("placeEffects", () => {
    const beside: StandInPlacement = {
      track: { keys: [{ frame: 0, pos: [1, 0, 2] }] },
      attachPieces: new Map(),
      show: true,
      nano: "builder",
    };

    const noVertices: PieceVertices = () => [];

    function sprayScene(): SceneState {
      const state = standInScene();
      (state as { effects: EffectsLayer }).effects = buildEffectsLayer();
      return state;
    }

    function geometry(state: SceneState) {
      return state.effects.object.geometry as THREE.InstancedBufferGeometry;
    }

    /** No dot has left the nozzle on the birth frame itself (`effects.test.ts`
     *  covers that in the pure function), so these tests read the frame after,
     *  and check closeness rather than exact equality: by then every dot has
     *  its own bit of travel and jitter behind it. A builder's pace is three
     *  elmos a frame, and its jitter here is small, so this is a generous
     *  upper bound on one frame's travel, not a tight one. */
    const NOZZLE_TRAVEL_BOUND = 6;

    function expectNear(actual: number, expected: number, bound: number) {
      expect(Math.abs(actual - expected)).toBeLessThanOrEqual(bound);
    }

    function sprites(state: SceneState) {
      return state.effects.sprites.geometry as THREE.InstancedBufferGeometry;
    }

    const aiming: StandInPlacement = {
      ...beside,
      nano: null,
      aims: [{ frame: 0, dir: [0, 0, 1] }],
    };

    it("sprays from the nano piece on the frame it was emitted", () => {
      const state = sprayScene();
      const timeline = run(40, () => 0, [
        { frame: 5, kind: "nano", piece: "arm" },
      ]);
      // Nothing has left the nozzle yet on the birth frame itself.
      placeEffects(state, doc, beside, true, timeline, 5, noVertices);
      expect(geometry(state).instanceCount).toBe(0);

      placeEffects(state, doc, beside, true, timeline, 6, noVertices);
      expect(state.effects.object.visible).toBe(true);
      expect(geometry(state).instanceCount).toBeGreaterThan(0);
      const center = geometry(state).getAttribute("center").array;
      for (let i = 0; i < geometry(state).instanceCount; i++) {
        expectNear(center[i * 3], 0, NOZZLE_TRAVEL_BOUND);
        expectNear(center[i * 3 + 1], 4, NOZZLE_TRAVEL_BOUND);
        expectNear(center[i * 3 + 2], 0, NOZZLE_TRAVEL_BOUND);
      }
    });

    /** The engine places a frame-N emission where the pieces were at the end
     *  of frame N - 1's animation. The arm moves 100 elmos a frame here, so
     *  a frame's worth of jitter and travel is nowhere near enough to confuse
     *  frame 4's pose (400) with frame 5's (500). */
    it("uses the pose of the frame before", () => {
      const state = sprayScene();
      const timeline = run(40, (frame) => frame * 100, [
        { frame: 5, kind: "nano", piece: "arm" },
      ]);
      placeEffects(state, doc, beside, true, timeline, 6, noVertices);

      const center = geometry(state).getAttribute("center").array;
      expect(geometry(state).instanceCount).toBeGreaterThan(0);
      for (let i = 0; i < geometry(state).instanceCount; i++) {
        expectNear(center[i * 3], 400, NOZZLE_TRAVEL_BOUND);
      }
    });

    /** The engine reads the buildee's own `midPos` on the emitting frame,
     *  never the frame before (`Builder.cpp:353`). Only the nozzle comes from
     *  the frame before. */
    it("aims at the stand-in's position on the emitting frame, not the frame before", () => {
      const state = sprayScene();
      const timeline = run(40, () => 0, [
        { frame: 5, kind: "nano", piece: "arm" },
      ]);
      const swinging: StandInPlacement = {
        track: {
          keys: [
            { frame: 4, pos: [-1000, 0, 0] },
            { frame: 5, pos: [1000, 0, 0] },
          ],
        },
        attachPieces: new Map(),
        show: true,
        nano: "factory",
      };
      placeEffects(state, doc, swinging, true, timeline, 6, noVertices);

      // The nozzle stayed at x = 0, so a particle drifting to positive x one
      // frame after it fired means the target read the emitting frame's
      // position rather than the frame before's.
      const center = geometry(state).getAttribute("center").array;
      expect(center[0]).toBeGreaterThan(0);
    });

    /** Shaped like Corack's left nano gun (#4185): an empty piece at the end
     *  of a chain, under a parent that has turned a quarter turn about y. */
    it("sprays from an empty piece several levels deep, through its turned parent", () => {
      const state = sprayScene();
      const chain = ["lnanocase", "lnanogun", "lnanospray"];
      let carrier = state.groups.get("base") as THREE.Group;
      for (const name of chain) {
        const group = new THREE.Group();
        carrier.add(group);
        state.groups.set(name, group);
        carrier = group;
      }
      state.rest.set("lnanocase", [0, 4, 0]);
      state.rest.set("lnanogun", [3, 0, 0]);
      state.rest.set("lnanospray", [9.25, 0, 0]);
      const nested = project(
        piece("lnanocase", "base"),
        piece("lnanogun", "lnanocase"),
        piece("lnanospray", "lnanogun"),
      );
      const timeline: ScriptTimeline = {
        ...run(40, () => 0, [{ frame: 5, kind: "nano", piece: "lnanospray" }]),
        pieces: ["base", ...chain],
        // lnanocase turned a quarter turn about y on every frame, nothing else.
        frames: Array.from({ length: 40 }, () => [
          ...[0, 0, 0, 0, 0, 0],
          ...[0, 0, 0, 0, Math.PI / 2, 0],
          ...[0, 0, 0, 0, 0, 0],
          ...[0, 0, 0, 0, 0, 0],
        ]),
      };
      placeEffects(state, nested, beside, true, timeline, 6, noVertices);

      // A quarter turn about y takes the 12.25 elmos along x to -z.
      expect(geometry(state).instanceCount).toBeGreaterThan(0);
      const center = geometry(state).getAttribute("center").array;
      for (let i = 0; i < geometry(state).instanceCount; i++) {
        expectNear(center[i * 3], 0, NOZZLE_TRAVEL_BOUND);
        expectNear(center[i * 3 + 1], 4, NOZZLE_TRAVEL_BOUND);
        expectNear(center[i * 3 + 2], -12.25, NOZZLE_TRAVEL_BOUND);
      }
    });

    it("leaves the scene posed on the frame it was asked for", () => {
      const state = sprayScene();
      const timeline = run(40, (frame) => frame, [
        { frame: 5, kind: "nano", piece: "arm" },
      ]);
      applyTimelineFrame(state, doc, timeline, 12);
      placeEffects(state, doc, beside, true, timeline, 12, noVertices);

      expect(state.groups.get("arm")?.position.x).toBe(12);
    });

    it("draws nothing for a scenario that does not spray, or with the toggle off", () => {
      const timeline = run(40, () => 0, [
        { frame: 5, kind: "nano", piece: "arm" },
      ]);
      const quiet = sprayScene();
      placeEffects(
        quiet,
        doc,
        { ...beside, nano: null },
        true,
        timeline,
        5,
        noVertices,
      );
      expect(geometry(quiet).instanceCount).toBe(0);

      const hidden = sprayScene();
      placeEffects(hidden, doc, beside, false, timeline, 5, noVertices);
      expect(hidden.effects.object.visible).toBe(false);
    });

    it("sprays at the stand-in even while the stand-in is hidden, using the placement the viewport builds", () => {
      const state = sprayScene();
      const timeline = run(40, () => 0, [
        { frame: 5, kind: "nano", piece: "arm" },
      ]);
      placeEffects(
        state,
        doc,
        standInFor(beside, false),
        true,
        timeline,
        6,
        noVertices,
      );
      expect(geometry(state).instanceCount).toBeGreaterThan(0);
      expect(state.standIn.visible).toBe(false);
    });

    /** A piece whose gap to its own next firing is bridged by other nozzles'
     *  firings keeps spraying across that gap, because its span reaches to
     *  when it next fires rather than defaulting to one frame. */
    it("keeps a nozzle spraying through the run's other events, since its span reaches to when it next fires", () => {
      const state = sprayScene();
      state.standInRadius = 1;
      // Arm is a child of base's group, so its world position is base's plus
      // its own: this puts base's world position at 50, far from the target,
      // and the arm's back at the origin, near it.
      state.rest.set("base", [50, 0, 0]);
      state.rest.set("arm", [-50, 0, 0]);
      const staggered: StandInPlacement = {
        track: { keys: [{ frame: 0, pos: [6, 0, 0] }] },
        attachPieces: new Map(),
        show: true,
        nano: "builder",
      };
      const timeline = run(10, () => 0, [
        { frame: 0, kind: "nano", piece: "arm" },
        { frame: 1, kind: "nano", piece: "base" },
        { frame: 2, kind: "nano", piece: "base" },
        { frame: 3, kind: "nano", piece: "arm" },
      ]);

      placeEffects(state, doc, staggered, true, timeline, 3, noVertices);

      const center = geometry(state).getAttribute("center").array;
      const nearArm = Array.from(
        { length: geometry(state).instanceCount },
        (_, i) => center[i * 3],
      ).some((x) => x < 25);
      expect(nearArm).toBe(true);
    });

    /** Without another nozzle's firing to bridge the gap, the same nozzle's
     *  spray dies out at its own pace: the control for the test above. */
    it("lets a lone nozzle's spray die out at its own pace when nothing bridges the gap", () => {
      const state = sprayScene();
      state.standInRadius = 1;
      state.rest.set("arm", [0, 0, 0]);
      const lone: StandInPlacement = {
        track: { keys: [{ frame: 0, pos: [6, 0, 0] }] },
        attachPieces: new Map(),
        show: true,
        nano: "builder",
      };
      const timeline = run(10, () => 0, [
        { frame: 0, kind: "nano", piece: "arm" },
      ]);

      placeEffects(state, doc, lone, true, timeline, 3, noVertices);

      expect(geometry(state).instanceCount).toBe(0);
    });

    it("draws a muzzle flame at the flare piece on its frame, and gone a few frames later", () => {
      const state = sprayScene();
      const timeline = run(40, () => 0, [
        { frame: 5, kind: "flare", piece: "arm" },
      ]);
      placeEffects(state, doc, aiming, true, timeline, 5, noVertices);
      expect(sprites(state).instanceCount).toBeGreaterThan(0);
      const center = sprites(state).getAttribute("center").array;
      expectNear(center[0], 0, 6);
      expectNear(center[1], 4, 6);

      placeEffects(state, doc, aiming, true, timeline, 15, noVertices);
      expect(sprites(state).instanceCount).toBe(0);
    });

    it("draws a flame for a unit that sprays no nano", () => {
      const state = sprayScene();
      const timeline = run(40, () => 0, [
        { frame: 5, kind: "flare", piece: "arm" },
      ]);
      placeEffects(
        state,
        doc,
        { ...aiming, track: null },
        true,
        timeline,
        5,
        noVertices,
      );
      expect(sprites(state).instanceCount).toBeGreaterThan(0);
    });

    it("runs a tracer from the shot piece's emit point to the stand-in", () => {
      const state = sprayScene();
      const timeline = run(40, () => 0, [
        { frame: 5, kind: "shot", weapon: 1, piece: "arm" },
      ]);
      // Two vertices, so the emit point is the first one, ten elmos up the
      // arm from its origin. The arm's own rest position, set in
      // `standInScene`, is y = 4, so the emit vertex's world y is 14.
      const vertices: PieceVertices = (piece) =>
        piece === "arm"
          ? [
              [0, 10, 0],
              [0, 10, 1],
            ]
          : [];
      // The shot's own frame is the tracer's birth frame, where the engine's
      // own curDrawLen <= 0 guard (LaserProjectile.cpp:225-226) leaves it
      // with no length yet, so nothing is drawn (`effects.test.ts` covers
      // that in the pure function).
      placeEffects(state, doc, aiming, true, timeline, 5, vertices);
      expect(sprites(state).instanceCount).toBe(0);

      // One frame on, the bolt has a length but its tail has not yet left
      // the emit point, so the bolt's own tail edge still sits there: proof
      // the tracer starts from the vertex, ten elmos above the arm's origin,
      // rather than from the origin on its own. Six sprites: an outer and
      // core cap at the head, the outer and core bolt, then the same pair of
      // caps at the tail.
      placeEffects(state, doc, aiming, true, timeline, 6, vertices);
      expect(sprites(state).instanceCount).toBe(6);
      const center = sprites(state).getAttribute("center").array;
      const axis = sprites(state).getAttribute("axis").array;
      const halfLength = sprites(state).getAttribute("halfLength").array;
      const bodyOuter = 2;
      const tailY =
        center[bodyOuter * 3 + 1] -
        axis[bodyOuter * 3 + 1] * halfLength[bodyOuter];
      expectNear(tailY, 14, 0.01);
    });

    it("draws no tracer for a shot from no piece", () => {
      const state = sprayScene();
      const timeline = run(40, () => 0, [
        { frame: 5, kind: "shot", weapon: 1, piece: null },
      ]);
      placeEffects(state, doc, aiming, true, timeline, 5, noVertices);
      expect(sprites(state).instanceCount).toBe(0);
    });

    /** The arm's emit vertex is ten elmos above its origin, and the arm's
     *  rest position in `standInScene` is y = 4. */
    const upTheArm: PieceVertices = (piece) =>
      piece === "arm"
        ? [
            [0, 10, 0],
            [1, 10, 0],
          ]
        : [];

    it("draws sfx smoke at the emit vertex, on the pose of the frame before", () => {
      const state = sprayScene();
      const timeline = run(40, (frame) => frame * 100, [
        { frame: 5, kind: "sfx", piece: "arm", sfx: 257 },
      ]);
      placeEffects(
        state,
        doc,
        { ...aiming, track: null },
        true,
        timeline,
        5,
        upTheArm,
      );
      expect(sprites(state).instanceCount).toBe(1);
      const center = sprites(state).getAttribute("center").array;
      // Frame 4's pose puts the arm at x = 400. One update of smoke moves it
      // at most half an elmo sideways and 1.1 plus or minus half an elmo up.
      expectNear(center[0], 400, 0.51);
      expectNear(center[1], 14 + 1.1, 0.51);
    });

    it("carries sfx smoke back past a moving unit", () => {
      const timeline = run(40, () => 0, [
        { frame: 5, kind: "sfx", piece: "arm", sfx: 257 },
      ]);
      const still = sprayScene();
      placeEffects(
        still,
        doc,
        { ...aiming, track: null },
        true,
        timeline,
        9,
        upTheArm,
      );
      const moving = sprayScene();
      placeEffects(
        moving,
        doc,
        { ...aiming, track: null, motion: { speed: 2, spans: [[0, 40]] } },
        true,
        timeline,
        9,
        upTheArm,
      );
      const z = (state: SceneState) =>
        sprites(state).getAttribute("center").array[2];
      // Four frames since the smoke was made, at two elmos a frame.
      expectNear(z(moving), z(still) - 8, 1e-4);
    });

    it("fires sfx 2048 + n as a tracer along the emit direction, with no stand-in", () => {
      const state = sprayScene();
      const timeline = run(40, () => 0, [
        { frame: 5, kind: "sfx", piece: "arm", sfx: 2048 },
      ]);
      placeEffects(
        state,
        doc,
        { ...aiming, track: null },
        true,
        timeline,
        6,
        upTheArm,
      );
      expect(sprites(state).instanceCount).toBe(6);
      const axis = sprites(state).getAttribute("axis").array;
      const bodyOuter = 2;
      expectNear(axis[bodyOuter * 3], 1, 1e-6);
      expectNear(axis[bodyOuter * 3 + 1], 0, 1e-6);
      expectNear(axis[bodyOuter * 3 + 2], 0, 1e-6);
    });

    it("draws nothing for a bubble or an sfx from a piece the model does not have", () => {
      const state = sprayScene();
      const timeline = run(40, () => 0, [
        { frame: 5, kind: "sfx", piece: "arm", sfx: 259 },
        { frame: 5, kind: "sfx", piece: "nowhere", sfx: 257 },
      ]);
      placeEffects(state, doc, aiming, true, timeline, 5, upTheArm);
      expect(sprites(state).instanceCount).toBe(0);
    });

    it("hides the flame with the effects toggle", () => {
      const state = sprayScene();
      const timeline = run(40, () => 0, [
        { frame: 5, kind: "flare", piece: "arm" },
      ]);
      placeEffects(state, doc, aiming, false, timeline, 5, noVertices);
      expect(state.effects.object.visible).toBe(false);
    });

    describe("bakedVertices", () => {
      it("returns the same function for the same project, pack and raw", () => {
        const first = bakedVertices(doc, loaded, null);
        const second = bakedVertices(doc, loaded, null);
        expect(second).toBe(first);
      });

      it("answers empty for a name that is not a piece", () => {
        const vertices = bakedVertices(doc, loaded, null);
        expect(vertices("no-such-piece")).toEqual([]);
      });
    });
  });
});

describe("standInFor", () => {
  it("keeps the track and nano, and swaps in the toggle for show", () => {
    const standIn: StandInPlacement = {
      track: { keys: [{ frame: 0, pos: [1, 0, 2] }] },
      attachPieces: new Map(),
      show: true,
      nano: "builder",
    };

    const hidden = standInFor(standIn, false);

    expect(hidden.track).toBe(standIn.track);
    expect(hidden.nano).toBe("builder");
    expect(hidden.attachPieces).toBe(standIn.attachPieces);
    expect(hidden.show).toBe(false);
  });
});

describe("a shape whose swatch is another library's (#7490)", () => {
  const SHAPE = {
    kind: "cylinder",
    size: [1, 1, 1] as [number, number, number],
  };
  const [first, second] = twoLibraries().all;
  const material = new THREE.MeshBasicMaterial();
  /** The mesh each view draws the shape with, given the swatch. */
  const drawnBy: Record<string, (swatch: string) => THREE.BufferGeometry> = {
    "the 3D view": (swatch) => {
      const at = graph();
      syncScene(at, second, null, project(shapePiece(swatch)));
      return meshIn(at.root);
    },
    "a unit's picture": (swatch) =>
      meshIn(unitObject(project(shapePiece(swatch)), second, material)),
    "a compound part's tile": (swatch) => {
      const holder = buildModule(
        project(shapePiece(swatch)),
        second,
        null,
        material,
        1,
      );
      if (!holder) throw new Error("no tile");
      return meshIn(holder.group);
    },
  };
  function shapePiece(swatch: string): LegoPiece {
    return { ...piece("s", "base"), shape: { ...SHAPE, swatch } };
  }
  function meshIn(root: THREE.Object3D): THREE.BufferGeometry {
    let found: THREE.BufferGeometry | undefined;
    root.traverse((object) => {
      if (object instanceof THREE.Mesh) found ??= object.geometry;
    });
    if (!found) throw new Error("nothing drawn");
    return found;
  }

  beforeAll(() => setShapeLists(twoLibraries()));
  afterAll(() => {
    setShapeSwatches([]);
    setShapeRoundPanels([]);
  });

  it.each(Object.keys(drawnBy))(
    "is drawn with its own library's in %s",
    (view) => {
      const theirs = first.manifest.swatches?.[0]?.id ?? "";
      const own = second.manifest.swatches?.[0]?.id ?? "";
      const uvs = (swatch: string) =>
        Array.from(drawnBy[view](swatch).getAttribute("uv").array);
      expect(theirs).not.toBe("");
      expect(uvs(theirs)).toEqual(uvs(own));
    },
  );
});
