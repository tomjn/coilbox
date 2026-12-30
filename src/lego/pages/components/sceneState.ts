import * as THREE from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { TransformControls } from "three/addons/controls/TransformControls.js";
import type { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { unitAtlas } from "../../atlas";
import type { DriveFrame } from "../../drive";
import {
  type BackdropId,
  backdropById,
  buildShapedTerrain,
  buildTerrain,
  buildWater,
  type GroundId,
  type GroundShape,
  reachTerrain,
  reshapeTerrain,
  skyTexture,
} from "../../environment";
import { importedMaterial, partMaterial } from "../../geometry";
import type { PieceTransform } from "../../groupTransform";
import type { GuideLine, GuidePlane } from "../../guides";
import { JoinedGroup } from "../../joinedWorld";
import {
  type LegoCollisionVolume,
  type LegoPiece,
  type LegoPoseOffset,
  type LegoProject,
  pieceTextures,
} from "../../model";
import type { StandardView } from "../../orthoViews";
import { getPartGeometry, type LoadedPack } from "../../pack";
import { seatPieceMesh } from "../../pivot";
import type { FaceTarget } from "../../placePart";
import type { Quadrant, ViewBands } from "../../quadViews";
import { getFixedPieceGeometry, type RawGeometry } from "../../rawGeometry";
import type { Axis } from "../../resizePackBlock";
import type { Seat } from "../../seat";
import { getShapeGeometry, shapeIn } from "../../shapes";
import type { Vec3 } from "../../snapping";
import { onGround } from "../../standIn";
import type { CollisionFaceDrag } from "./collisionHandles";
import type { DrawLayer, DrawMode } from "./drawMode";
import type { EffectsLayer } from "./effectsLayer";
import type { HoverStore } from "./hoverStore";
import type { MeasureScene } from "./measureLayer";
import type { PackFaceDrag } from "./packHandles";
import type { Placing } from "./placeByFace";
import type { QuadLayout } from "./viewLayout";

export interface SceneState {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  /** The camera in use: one of the two below. Read it afresh each time rather
   *  than holding it, because a standard view swaps it. */
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  perspectiveCamera: THREE.PerspectiveCamera;
  orthographicCamera: THREE.OrthographicCamera;
  /** The standard view the orthographic camera is showing, and the camera
   *  orientation it was set to, so a turn of the view can be told from a pan
   *  or a zoom. Null while the perspective camera is in use. */
  standardView: { id: StandardView; quaternion: THREE.Quaternion } | null;
  /** Told whenever the view changes, so the buttons can show which is on. */
  onViewChange: (view: StandardView | null) => void;
  /** The four view layout while it is on, and null while one view fills the
   *  canvas. See `viewLayout.ts`. */
  quad: QuadLayout | null;
  /** Told which quadrant has the controls whenever that changes, and null
   *  when the layout goes back to one view. */
  onLayoutChange: (active: Quadrant | null) => void;
  /** The canvas's size in CSS pixels, as it was last resized to. */
  size: { width: number; height: number };
  /** What the chrome takes off the canvas's edges in the four view layout,
   *  measured by the viewport and kept for the next time the layout opens. */
  bands: ViewBands;
  controls: OrbitControls;
  gizmo: TransformControls;
  root: THREE.Group;
  /** Holds the collision volume, the piece boxes, their handles and the aim
   *  point, and is posed like `root` so they sit on the unit while a preview
   *  drives or tilts it. At the origin, untouched, the rest of the time. */
  overlay: THREE.Group;
  /** What the gizmo drags for a set: an empty object at the set's midpoint.
   *  Never in the document, never exported. */
  groupPivot: THREE.Object3D;
  /** What the gizmo holds in place of a joined piece, turned to the face it
   *  slides on. See `slideHandle.ts`. */
  slideFrame: THREE.Object3D;
  /** Where that pivot was put when the set was selected, which is the point a
   *  group drag is measured from and turns about. */
  groupPivotAt: Vec3;
  /** The pieces a group drag writes to: the selection's own roots. */
  groupIds: string[];
  /** What the drag in progress has worked out for them, ready to commit. */
  groupChanges: Map<string, PieceTransform>;
  /** The hovered piece's outline and face wash, drawn the same way as a
   *  selected piece's but in a different colour and never both on one piece. */
  hoverOutline: THREE.BoxHelper;
  hoverOverlay: THREE.Mesh;
  /** A dot at the hovered piece's origin, for a piece with no faces to wash.
   *  Drawn through the model, since a flare or emitter usually sits inside it. */
  hoverMark: THREE.Points;
  /** A violet box and face wash per selected piece. Pooled rather than made
   *  per selection: a set is selected and cleared constantly, and a fresh
   *  BoxHelper each time would leak its geometry. */
  selectOutlines: THREE.BoxHelper[];
  selectOverlays: THREE.Mesh[];
  selectOverlayMaterial: THREE.MeshBasicMaterial;
  /** The groups those outlines are on, so a drag can refresh them without
   *  looking the selection up again. */
  selectedGroups: THREE.Group[];
  /** The piece currently under the pointer, in this view or the sidebar tree.
   *  Never a hidden piece, and never the selected piece: see `applyHoverVisual`. */
  hoveredId: string | null;
  /** The ground and the compass, both of which can be switched off. The ground
   *  is replaced when it has to reach further, so it is held here rather than
   *  captured. */
  grid: THREE.Group;
  /** How many footprint steps that ground reaches each way, so it is only
   *  rebuilt when the answer actually changes. */
  groundSteps: number;
  axes: THREE.AxesHelper;
  /** A scale figure beside the build, switched off by default. A view aid
   *  like `grid` and `axes`: never part of the project, never exported.
   *  Replaced wholesale when the figure changes, since a unit read out of a
   *  game is a different object with different materials. */
  reference: THREE.Group;
  /** Frees whichever figure `reference` currently is. */
  disposeReference: () => void;
  /** The crude second unit a scenario aims at, builds or carries. A view aid
   *  like `reference`, but rebuilt whenever the edited unit's size changes,
   *  because its own size comes from that. */
  standIn: THREE.Group;
  /** Frees whichever shape `standIn` currently is. */
  disposeStandIn: () => void;
  /** How big it was built, in elmos, so a track's radius multiples are read
   *  against the shape actually in the scene. */
  standInRadius: number;
  /** The height of the level the stand-in is being dragged across, while the
   *  game maker drags it, and null the rest of the time. Playback leaves a
   *  stand-in being dragged where the pointer put it. */
  standInDrag: { y: number } | null;
  /** Whether a stand-in let go after a drag is still waiting for the track
   *  that puts it there, so playback leaves it where it was put in the
   *  meantime rather than snapping it back to the old track. */
  standInHeld: boolean;
  /** Told where a dragged stand-in was let go, unit-local x and z in elmos.
   *  Unset while the running scenario has no target to move, which is what
   *  stops a drag starting at all. */
  onStandInDragRef: {
    current: ((at: [number, number]) => void) | undefined;
  };
  /** The unit's pose on every frame of the drive that is playing, or null
   *  while nothing drives it and it stands at the origin. */
  drive: DriveFrame[] | null;
  /** How the unit stands when nothing drives it: turned to the ground at the
   *  origin while it is previewed, and level otherwise. */
  restTilt: THREE.Quaternion;
  /** The path a drive follows, drawn on the ground. A view aid. */
  drivePath: THREE.Group;
  /** Whether the camera follows a driving unit. */
  follow: boolean;
  /** Where the camera last followed the unit to, or null while it is not
   *  following. */
  followAt: THREE.Vector3 | null;
  /** How far following has moved the camera, so it can be put back. */
  followOffset: THREE.Vector3;
  /** Told where a click on the ground landed, x and z in elmos, while the
   *  panel takes points for a path. Unset the rest of the time. */
  onGroundPickRef: { current: ((at: [number, number]) => void) | undefined };
  /** The dots a script's effects are drawn with. A view aid, never exported. */
  effects: EffectsLayer;
  /** The collision volume's wireframe, while it is being shown. Rebuilt on
   *  every change rather than rescaled, because the shape itself changes with
   *  the volume's type, and null the rest of the time. */
  collision: THREE.LineSegments | null;
  collisionMaterial: THREE.LineBasicMaterial;
  /** Whether the gizmo is on the volume rather than on the selected piece. */
  editCollision: boolean;
  /** A grab plate on each of the six faces, which is how a volume is sized.
   *  Built with the scene and moved onto whichever box is being edited, the
   *  unit's own or one piece's. */
  collisionHandles: THREE.Group;
  collisionHandleMaterial: THREE.MeshBasicMaterial;
  /** The same plate under the pointer, or being dragged. */
  collisionHandleHotMaterial: THREE.MeshBasicMaterial;
  /** The same pair again in the piece boxes' colour, so the plates say which
   *  of the two shapes they are about to size. */
  pieceHandleMaterial: THREE.MeshBasicMaterial;
  pieceHandleHotMaterial: THREE.MeshBasicMaterial;
  /** The face drag in progress, or null while nothing is being sized. */
  collisionDrag: CollisionFaceDrag | null;
  onCollisionChangeRef: {
    current: ((volume: LegoCollisionVolume) => void) | undefined;
  };
  /** A grab plate on each face of the selected pack block while the size tool
   *  is active (#3332). Built with the scene and moved onto the block. */
  packHandles: THREE.Group;
  packHandleMaterial: THREE.MeshBasicMaterial;
  packHandleHotMaterial: THREE.MeshBasicMaterial;
  /** The outline of the part a drag would swap to. */
  packPreview: THREE.LineSegments;
  /** The block face drag in progress, or null while nothing is being sized. */
  packDrag: PackFaceDrag | null;
  /** Told the size a finished drag landed on, along the part's own axis, with
   *  which end was dragged. */
  onPackResizeRef: {
    current:
      | ((pieceId: string, axis: Axis, sign: 1 | -1, size: number) => void)
      | undefined;
  };
  /** Told the size a finished drag landed on for a generated shape (#3331),
   *  along its own axis, with which end was dragged. */
  onShapeResizeRef: {
    current:
      | ((pieceId: string, axis: Axis, sign: 1 | -1, size: number) => void)
      | undefined;
  };
  /** Told what to say about the drag in progress, and null when it ends. */
  onPackReadoutRef: { current: ((text: string | null) => void) | undefined };
  /** A box per piece, while the unit is hit piece by piece and the volume is
   *  being shown. Null the rest of the time, including for a unit that leaves
   *  piece collision off. */
  pieceCollision: THREE.Group | null;
  pieceCollisionMaterial: THREE.LineBasicMaterial;
  /** The wide-line material the edited piece's box draws with. */
  pieceEditMaterial: LineMaterial;
  /** Each drawn piece box by piece id, so the handles and the gizmo can find
   *  the one being edited without walking the group. A piece switched out of
   *  the hit test draws nothing and is absent here. */
  pieceCollisionBoxes: Map<string, THREE.Object3D>;
  /** The piece whose box has the handles, or null when the unit's own volume
   *  has them. Set by the panel, so it never outlives the fields explaining it. */
  editPieceId: string | null;
  onPieceVolumeChangeRef: {
    current:
      | ((pieceId: string, volume: LegoCollisionVolume) => void)
      | undefined;
  };
  /**
   * Whether a script run has the pieces, playing or paused. Nothing gets
   * handles meanwhile, because the next frame overwrites whatever a drag does.
   */
  playing: boolean;
  /**
   * Whether the gizmo is posing pieces (#3355). The groups are then baked and
   * in the engine's rotation order, and a finished drag goes to `onPoseRef`
   * as a change from rest instead of to the document as a new place.
   */
  posing: boolean;
  /** Told a piece's turn and move away from rest when a pose drag ends. */
  onPoseRef: {
    current: ((pieceId: string, offset: LegoPoseOffset) => void) | undefined;
  };
  /** Whether the gizmo is on the aim point, which the aim panel decides. */
  editAim: boolean;
  onAimChangeRef: {
    current: ((mid: [number, number, number]) => void) | undefined;
  };
  /** The dot on the unit's aim point. Built with the scene and moved, since it
   *  is one point wherever it is and there is nothing to rebuild. */
  aimMark: THREE.Points;
  /** The piece the turning point tool is on, or null while it is off. */
  editPivotId: string | null;
  /** The turning point's marker, which the move handles hold while the tool is
   *  on. */
  pivotMark: THREE.Points;
  /** Where the marker was last put, so a drag that moved nothing makes no
   *  edit. */
  pivotFrom: Vec3 | null;
  /** A dragged or clicked turning point, in the piece's own space. */
  onPivotChangeRef: {
    current: ((pieceId: string, pivot: Vec3) => void) | undefined;
  };
  /** The split tool while it is on (#7280): the piece, the group each triangle
   *  of its mesh is in, and what a click and the pointer do. */
  splitTool: {
    pieceId: string;
    groupOf: Uint32Array;
    hover: HoverStore;
    onToggle: (group: number) => void;
  } | null;
  /** Each weapon's range and arc while their toggle is on, in `overlay`.
   *  Rebuilt whenever a weapon or a piece changes. */
  weaponReach: THREE.Group | null;
  /** The selected piece's turn range, in `overlay` (#3353). */
  jointLimits: THREE.Group | null;
  /** The skeleton's bone lines, joint dots and role labels, in `overlay`.
   *  Rebuilt whenever a piece changes. */
  skeleton: THREE.Group | null;
  /** The balance check's dot and outline on the ground, in `overlay`.
   *  Rebuilt whenever the result changes. */
  balance: THREE.Group | null;
  /** A dot under each foot a fitted walk holds on the ground, in `overlay`,
   *  while a walk plays (`plantedLayer.ts`). */
  planted: THREE.Points | null;
  /** The footprint check's rectangles on the ground, in `overlay`.
   *  Rebuilt whenever the result changes. */
  footprint: THREE.Group | null;
  /** The overlap check's outlines round buried pieces, in `overlay`.
   *  Rebuilt whenever the result changes. */
  overlap: THREE.Group | null;
  /** Whether the unit is drawn solid, as edges, or both, and what that holds. */
  draw: DrawLayer;
  /** A quadrant drawn in a mode of its own in four views, rather than in
   *  `draw.mode` as the rest are. */
  quadDraw: Partial<Record<Quadrant, DrawMode>>;
  /** The guide planes, drawn in `overlay` while they are shown. Rebuilt
   *  whenever a guide or the root changes. */
  guideLayer: THREE.Group | null;
  /** The planes a drag snaps to: the guides that are drawn, in the world. Empty
   *  while the guides are hidden, so a plane that cannot be seen never pulls. */
  guidePlanes: GuidePlane[];
  /** The same for the guide lines. */
  guideLines: GuideLine[];
  /** Set while the next click on the model puts a guide there. Handed the hit
   *  point in the world, or null for a click that missed, which is how you
   *  change your mind. */
  onPickGuideRef: { current: ((at: Vec3 | null) => void) | undefined };
  /** The measure tool and the drag readout. See `measureLayer.ts`. */
  measure: MeasureScene;
  /** The sky now drawn, and which backdrop built it, so going back to one
   *  already seen does not draw its gradient again. Null while the plain
   *  backdrop shows, which is what the canvas does with no background at all. */
  sky: { id: BackdropId; texture: THREE.Texture } | null;
  /** The solid ground, built the first time it is asked for and kept after
   *  that. A view aid like the grid. */
  terrain: THREE.Mesh | null;
  /** The sea, kept the same way. */
  water: THREE.Mesh | null;
  /** The shape of the ground drawn now, or null for a flat one. What the
   *  stand-in and the reference figure stand on. */
  groundShape: GroundShape | null;
  /** A slope or uneven ground, kept the same way and reshaped in place, so a
   *  new angle does not paint the mottle again. */
  shaped: THREE.Mesh | null;
  /** The box round the unit and any reference figure standing beside it, as
   *  `applySceneScale` last measured it. What the wheel gate tests against, so
   *  a wheel tick never has to measure the scene. Empty with nothing built. */
  contentBox: THREE.Box3;
  /** Piece id to the group holding it, so selection and edits can find it. */
  groups: Map<string, THREE.Group>;
  /** Geometry built for playback, which this owns and must free. The shared
   *  part cache is not ours to dispose. */
  baked: THREE.BufferGeometry[];
  /** The material an imported unit draws with, and the key of the textures it
   *  was built from, so a refreshed texture is noticed and the version before
   *  it is freed. Owned here rather than cached globally: only this view draws
   *  one, and a content-addressed store mints a new key on every refresh. */
  imported: {
    key: string;
    material: THREE.MeshStandardMaterial;
    dispose: () => void;
  } | null;
  /** The materials pieces lifted from a game draw with in a unit of parts
   *  (#3259), one per pair of textures, by the same kind of key, owned here for
   *  the same reason. */
  lifted: Map<
    string,
    { material: THREE.MeshStandardMaterial; dispose: () => void }
  >;
  /** Read during a drag, so the lock can be toggled mid-session. */
  uniformScale: boolean;
  /** The selected piece's origin and anchors, or nothing when none is. */
  anchors: THREE.Group | null;
  /** Outlines of the faces the selected piece is joined by, drawn in piece groups. */
  joinMarks: THREE.Object3D[];
  /** A mark on each mount point of the unit (#3279). */
  mountMarks: THREE.Object3D[];
  /** Every other piece's anchors, shown only while something is being dragged. */
  targetAnchors: THREE.Points | null;
  /** A dot on the pair that seated, and a box round the piece it seated to. */
  seatMark: THREE.Points;
  seatOutline: THREE.BoxHelper;
  /** Small dots for the snap anchors, coloured per vertex by kind. */
  dots: THREE.PointsMaterial;
  /** A larger dot for the origin, which is one point and a different idea. */
  originDot: THREE.PointsMaterial;
  /** Each piece's baked offset while playing, the pose deltas are added to. */
  rest: Map<string, [number, number, number]>;
  render: () => void;
  /** Whether the whole unit has already been framed once for this scene, so
   *  the builder opens with the unit in view but a later edit never fights a
   *  camera the user has since moved. Fresh per scene build (a unit switch
   *  remounts the page, and the reduce-motion toggle rebuilds this state too),
   *  so each one gets its own opening frame. */
  framed: boolean;
  snapping: boolean;
  /** Whether the vertex key is held, so drags and the measure tool snap to
   *  vertices and to nothing else. */
  vertexSnap: boolean;
  /** Both plain values rather than one object: this fires on every frame of a
   *  drag, and an object would be a fresh identity each time and a re-render
   *  with it. */
  onSnapChange: (
    snapped: boolean,
    anchorName?: string,
    moveStep?: number,
    slide?: [number, number],
    /** The piece whose vertex was taken. */
    vertexOf?: string,
  ) => void;
  /** Read during a drag, so the helpers see the current document, not the one
   *  the scene was built with. */
  projectRef: { current: LegoProject };
  packRef: { current: LoadedPack };
  rawRef: { current: RawGeometry | null };
  /** Whether the next click on the model drops an anchor rather than selecting,
   *  and what to do when it does. Read from the pointer handler, which is
   *  registered once and would otherwise only ever see the first values. */
  placingAnchorRef: { current: boolean };
  onPlaceAnchorRef: {
    current:
      | ((pieceId: string, position: Vec3, facing?: Vec3) => void)
      | undefined;
  };
  onCancelAnchorRef: { current: (() => void) | undefined };
  /** The part or module being placed on a face, or null when none is. */
  placingPartRef: { current: Placing | null };
  /** Told the face a click chose, or null for a click that hit nothing. */
  onPlacePartRef: {
    current: ((target: FaceTarget | null) => void) | undefined;
  };
  /** The face under the pointer while placing, and the translucent part and
   *  the dot that show it. */
  placeTarget: FaceTarget | null;
  placeGhost: THREE.Mesh;
  /** The same for a module: one translucent mesh per piece of it. */
  placeModuleGhost: THREE.Group;
  placeMark: THREE.Points;
  /** Told a finished drag with the join it ended on, or null for a drag that
   *  seated nothing. */
  onTransformRef: {
    current: (
      pieceId: string,
      change: Partial<LegoPiece>,
      seat: Seat | null,
      slide: [number, number] | null,
    ) => void;
  };
  /** What the current drag is snapped to, if it is two faces that point at each
   *  other. Set on every move of a drag and read when it is let go. */
  seat: Seat | null;
  /** The offset along its face a joined piece is being slid to, or null when
   *  the drag is not a slide: a free piece, or Alt held. */
  slide: [number, number] | null;
  onTransformManyRef: {
    current: (changes: Map<string, PieceTransform>) => void;
  };
  /** The latest selection, so hover code can skip a piece that is already
   *  selected without waiting for a render to see the new prop. */
  selectedIdsRef: { current: string[] };
  onHoverRef: { current: ((pieceId: string | null) => void) | undefined };
  /** Told which piece a click landed on, or `null` for a click that missed. */
  onSelectRef: {
    current: (pieceId: string | null, additive: boolean) => void;
  };
  /**
   * Whether a drag is in progress right now: the gizmo's own drag, or a
   * collision face being sized. Read by the hover handlers, so a drag pins
   * the hover highlight rather than having it flicker onto whatever the
   * gizmo drags the cursor over.
   */
  dragging: boolean;
}

/**
 * Put the chosen sky behind the scene, or take it away again.
 *
 * The plain backdrop leaves the scene with no background at all, so the canvas
 * stays transparent and the panel's own tint shows through, which is what the
 * builder has always looked like.
 */
export function applyBackdrop(state: SceneState, id: BackdropId) {
  if (state.sky?.id === id) return;
  state.sky?.texture.dispose();
  state.sky = null;

  const texture = skyTexture(backdropById(id));
  state.scene.background = texture;
  if (texture) state.sky = { id, texture };
}

/** Stand the reference figure on the ground at the place it is parked, which
 *  is level on flat ground and on a slope, and higher or lower on bumps. */
export function standReferenceOnGround(
  state: Pick<SceneState, "reference" | "groundShape">,
) {
  const { position } = state.reference;
  position.y = onGround(state.groundShape, [position.x, 0, position.z])[1];
}

/** Put the solid ground, the sea or a shaped ground under the markings, or
 *  take them all away again. `shape` is what `groundShape` made of the
 *  choice, and null for the flat ones. `driveReach` is how far from the origin
 *  a drive takes the unit's base, or 0 when none does: the ground is made solid
 *  that far out, and then as far again as the unit itself reaches from its
 *  base, so no part of it is over nothing. */
export function applyGround(
  state: Pick<
    SceneState,
    | "root"
    | "scene"
    | "reference"
    | "groundShape"
    | "terrain"
    | "water"
    | "shaped"
  >,
  id: GroundId,
  shape: GroundShape | null,
  driveReach = 0,
) {
  state.groundShape = shape;
  standReferenceOnGround(state);
  const reach = driveReach > 0 ? driveReach + unitRadius(state.root) : 0;
  state.terrain?.removeFromParent();
  state.water?.removeFromParent();
  state.shaped?.removeFromParent();
  if (shape) {
    if (state.shaped) reshapeTerrain(state.shaped, shape, reach);
    else state.shaped = buildShapedTerrain(shape, reach);
    state.scene.add(state.shaped);
  } else if (id === "terrain") {
    state.terrain ??= buildTerrain();
    reachTerrain(state.terrain, reach);
    state.scene.add(state.terrain);
  } else if (id === "water") {
    state.water ??= buildWater();
    reachTerrain(state.water, reach);
    state.scene.add(state.water);
  }
}

/** How far the unit reaches from its base sideways, whichever way it turns:
 *  half the diagonal of its footprint. */
function unitRadius(root: THREE.Object3D): number {
  const size = new THREE.Box3()
    .setFromObject(root)
    .getSize(new THREE.Vector3());
  return Math.hypot(size.x, size.z) / 2;
}

/**
 * The material the whole unit draws with.
 *
 * One material for every piece, either way. A unit built out of parts samples
 * the atlas it names, shared with the pickers. A unit imported from somebody
 * else's model samples its own texture, which only this view draws, so this
 * owns it and frees the one before it when the textures change. That is what
 * makes refreshing a texture edited outside coilbox show up: the key is the
 * content, so new bytes are a new key and a new material.
 */
export function unitMaterial(
  state: Pick<SceneState, "imported">,
  pack: LoadedPack,
  project: LegoProject,
): THREE.MeshStandardMaterial {
  const imported = project.imported;
  if (!imported) {
    return partMaterial(unitAtlas(project, pack.library.atlases).drawWith);
  }
  const key = `${imported.texture?.key ?? ""}|${imported.texture2?.key ?? ""}`;
  if (state.imported?.key === key) return state.imported.material;
  state.imported?.dispose();
  state.imported = { key, ...importedMaterial(imported) };
  return state.imported.material;
}

/**
 * The material each piece draws with.
 *
 * The unit's own material, except for a piece lifted from a game into a unit of
 * parts (#3259). Its UVs point onto its game's texture rather than the atlas,
 * so it draws with a material made from the textures it records. One is made
 * per pair of textures and freed once no piece names that pair.
 */
export function pieceMaterials(
  state: Pick<SceneState, "imported" | "lifted">,
  pack: LoadedPack,
  project: LegoProject,
): (piece: LegoPiece) => THREE.MeshStandardMaterial {
  const unit = unitMaterial(state, pack, project);
  const keyOf = (piece: LegoPiece) => {
    // An own mesh records its unit's textures the same way (#5073).
    const textures = pieceTextures(piece);
    if (project.imported || !textures || !piece.meshId) return null;
    return `${textures.texture?.key ?? ""}|${textures.texture2?.key ?? ""}`;
  };
  const used = new Set<string>();
  for (const piece of project.pieces) {
    const key = keyOf(piece);
    if (!key || used.has(key)) continue;
    used.add(key);
    if (!state.lifted.has(key))
      state.lifted.set(key, importedMaterial(pieceTextures(piece) ?? {}));
  }
  for (const [key, held] of state.lifted) {
    if (used.has(key)) continue;
    held.dispose();
    state.lifted.delete(key);
  }
  return (piece) => {
    const key = keyOf(piece);
    return (key && state.lifted.get(key)?.material) || unit;
  };
}

/** The geometry a piece draws: out of an imported model, generated from its
 *  shape, or out of the pack. */
function pieceGeometry(
  pack: LoadedPack,
  raw: RawGeometry | null,
  piece: LegoPiece,
): THREE.BufferGeometry | null {
  if (raw && piece.meshId) return getFixedPieceGeometry(raw, piece);
  if (piece.shape) return getShapeGeometry(shapeIn(pack, piece.shape));
  return piece.partId ? getPartGeometry(pack, piece.partId) : null;
}

/**
 * The whole of the scene that mirroring the document reaches for.
 *
 * Named and exported because none of it is drawing: the hierarchy this builds
 * is the same with or without a WebGL context behind it, so it can be checked
 * without one. See `ModelViewport.dom.test.tsx`.
 */
export type SceneGraph = Pick<
  SceneState,
  "root" | "groups" | "gizmo" | "imported" | "lifted"
>;

/**
 * Make the scene match the document.
 *
 * Groups are reused across edits, so moving a piece does not rebuild its
 * geometry and the renderer keeps its uploaded buffers.
 */
export function syncScene(
  state: SceneGraph,
  pack: LoadedPack,
  raw: RawGeometry | null,
  project: LegoProject,
) {
  const wanted = new Set(project.pieces.map((piece) => piece.id));
  const materialFor = pieceMaterials(state, pack, project);

  for (const [id, group] of state.groups) {
    if (wanted.has(id)) continue;
    // The gizmo has to come off before the group leaves the scene graph, or
    // TransformControls warns on the next render that its object is gone.
    // This is the only place a group's removal is decided, so it is the only
    // place that can know to detach.
    // The slide frame of a joined piece carries the piece's id too.
    if (state.gizmo.object?.userData.pieceId === id) state.gizmo.detach();
    group.removeFromParent();
    state.groups.delete(id);
  }

  // Every group first, then the parenting. The document does not promise that
  // a parent comes before its children, and reparenting a piece leaves it
  // wherever it already was in the array. Doing both in one pass hung any
  // piece whose parent came later off the scene root instead, until some
  // later edit happened to sync again.
  for (const piece of project.pieces) {
    if (state.groups.has(piece.id)) continue;
    const group = new JoinedGroup();
    group.userData.pieceId = piece.id;
    state.groups.set(piece.id, group);
  }

  for (const piece of project.pieces) {
    const group = state.groups.get(piece.id) as JoinedGroup;

    // Reparent before transforming, so a piece that moved branch and position
    // in one edit ends up in the right place.
    const parent = piece.parentId
      ? state.groups.get(piece.parentId)
      : undefined;
    const target = parent ?? state.root;
    if (group.parent !== target) target.add(group);

    group.position.set(...piece.position);
    group.rotation.set(...piece.rotation);
    group.scale.set(...piece.scale);
    group.joined = piece.connection !== undefined && parent !== undefined;
    group.visible = piece.hidden !== true;

    const geometry = pieceGeometry(pack, raw, piece);
    const mesh = group.children.find((child) => child instanceof THREE.Mesh) as
      | THREE.Mesh
      | undefined;

    if (!geometry) {
      // An empty piece: a hierarchy node, a flare, an aim point. It has no
      // geometry by design, and still carries its children.
      mesh?.removeFromParent();
      continue;
    }
    const material = materialFor(piece);
    if (mesh) {
      mesh.geometry = geometry;
      // Reassigned rather than left as it was, because the unit's atlas can
      // change under a mesh that already exists.
      mesh.material = material;
      seatPieceMesh(mesh, piece.pivot);
    } else {
      const added = new THREE.Mesh(geometry, material);
      added.userData.pieceId = piece.id;
      seatPieceMesh(added, piece.pivot);
      group.add(added);
    }
  }
}
