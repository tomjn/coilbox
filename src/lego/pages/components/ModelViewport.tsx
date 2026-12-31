/**
 * The unit as it is being assembled.
 *
 * The scene graph mirrors the piece hierarchy one to one: a `Group` per piece,
 * carrying a `Mesh` when the piece has a part. While editing, each group holds
 * the piece's own position, rotation and scale, which is what the gizmo writes
 * back to and what reparenting moves.
 *
 * Playback swaps that for the baked form the format actually stores: rotation
 * and scale folded into each piece's vertices, groups carrying a translation
 * and nothing else. See `showBaked`. That is the only shape in which animation
 * behaves as the engine's does.
 *
 * Lifecycle follows MapPreview3D: build once, mutate in place, render on
 * demand, and dispose everything. Rebuilding on every edit would throw away the
 * shared geometry cache and the camera position with it.
 */

import { t } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import {
  ArrowDownToLine,
  ClipboardPaste,
  Copy,
  FlipHorizontal2,
  Move,
  Rotate3d,
  RulerDimensionLine,
  Scaling,
  Trash2,
} from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import * as THREE from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";

import { TipButton } from "@/components/TipButton";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useCanvas3D } from "@/lib/useCanvas3D";
import {
  cancelViewFrame,
  drawWhileHeld,
  requestViewFrame,
} from "@/lib/viewHold";
import { attachWheelRelease } from "@/lib/wheelRelease";
import { useReduceMotion } from "../../../general/display";
import { attachCameraNavigation } from "../../attachCameraNavigation";
import type { BalanceResult } from "../../balance";
import type { BodyPlan } from "../../bodyPlans";
import {
  buildFrontMarker,
  buildGround,
  disposeFrontMarker,
  disposeGround,
  groundSteps,
  REFERENCE_PARK_X,
} from "../../buildPlate";
import { getNavigationPreset } from "../../cameraNavigationStore";
import { driveReach as driveReachOf } from "../../drive";
import {
  type BackdropId,
  disposeTerrain,
  type GroundChoice,
  type GroundShape,
} from "../../environment";
import type { FootprintResult } from "../../footprint";
import { addStandardLights } from "../../geometry";
import type { PieceTransform } from "../../groupTransform";
import {
  addGuide,
  type GuidePick,
  guideName,
  guideOffsetAt,
  guidePointAt,
} from "../../guides";
import { pieceSize } from "../../measure";
import {
  type LegoCollisionVolume,
  type LegoMount,
  type LegoPiece,
  type LegoPoseOffset,
  type LegoProject,
  pieceById,
} from "../../model";
import type { StandardView } from "../../orthoViews";
import type { OverlapResult } from "../../overlap";
import { type LoadedPack, partUnit } from "../../pack";
import type { FaceTarget } from "../../placePart";
import type { PoseOffsets } from "../../pose";
import type { Problem, ProblemSource } from "../../problems";
import {
  bandsFrom,
  chromeFits,
  NO_BANDS,
  QUADRANTS,
  type Quadrant,
  type ViewBands,
} from "../../quadViews";
import type { RawGeometry } from "../../rawGeometry";
import {
  buildReferenceUnit,
  disposeReferenceUnit,
} from "../../referenceObject";
import type { Axis } from "../../resizePackBlock";
import { unitBounds } from "../../s3oBuild";
import type { ScriptTimeline } from "../../scriptPlayback";
import type { Seat } from "../../seat";
import { useShortcutOverrides } from "../../shortcutOverridesStore";
import { shortcutLabel } from "../../shortcuts";
import { proportionHandles as proportionHandlesOf } from "../../skeletonEdit";
import type { Vec3 } from "../../snapping";
import { buildStandIn, disposeStandIn, standInRadius } from "../../standIn";
import {
  type Capture,
  captureThumbnail,
  readyToCapture,
} from "../../thumbnail";
import { ELMOS_PER_FOOTPRINT } from "../../unitDef";
import type { SymmetryMode } from "../../useSymmetry";
import { AxisCompass, paintCompass } from "./AxisCompass";
import {
  applySnap,
  clearAnchors,
  forceUniformScale,
  placeConnectorHint,
  showSeat,
  showTargetAnchors,
  vertexSnapHint,
} from "./anchorsAndSnapping";
import { disposeBaked } from "./bakedPlayback";
import { disposeBalance } from "./balanceLayer";
import {
  boundsBox,
  focusSelection,
  orbitBy,
  resetFrame,
  showFourViews,
  showView,
} from "./cameraFraming";
import {
  leaveStandardView,
  ORBIT_MAX_POLAR,
  syncOrthographicLimits,
  turnedFromStandardView,
} from "./cameraViews";
import {
  buildCollisionHandles,
  commitCollision,
  commitPieceCollision,
  handleBox,
} from "./collisionHandles";
import { disposePieceCollision } from "./collisionVolumes";
import { COMPASS_SIZE } from "./compassLayout";
import { dotMaterial, points } from "./dotsAndPoints";
import {
  type DrawMode,
  disposeDrawLayer,
  newDrawLayer,
  refreshDrawMode,
  rememberDrawMode,
  rememberedDrawMode,
  showSolid,
} from "./drawMode";
import { drawDrivePath } from "./drivePlayback";
import { EnvironmentPicker } from "./EnvironmentPicker";
import type { EffectsAtlas } from "./effectsLayer";
import { buildEffectsLayer } from "./effectsLayer";
import { ChromeBands, QuadrantFrames } from "./FourViews";
import { disposeFootprint } from "./footprintLayer";
import { GuidesPopover } from "./GuidesPopover";
import {
  commitAim,
  commitGizmo,
  commitGroup,
  commitPivot,
  dragGroup,
  pieceIdOf,
  snapPoseDrag,
} from "./gizmoCommit";
import type { HoverStore } from "./hoverStore";
import { clearJoinFaces } from "./joinFaceMarks";
import { disposeJointLimits } from "./jointLimitsLayer";
import { DragReadout, LiveMeasureReadout } from "./MeasureReadout";
import {
  beginDragReadout,
  disposeMeasure,
  endDragReadout,
  layoutMeasurements,
  moveDragReadout,
  newMeasureScene,
} from "./measureLayer";
import { clearMountMarks } from "./mountMarks";
import { disposeOverlap } from "./overlapLayer";
import { type CheckStatus, ProblemsButton } from "./ProblemsButton";
import { buildPackPreview } from "./packHandles";
import {
  aimDrag,
  clearPlaceGhost,
  type DragView,
  dropAt,
  type Placing,
  showPlaceGhost,
} from "./placeByFace";
import { disposePlanted } from "./plantedLayer";
import { attachPointerHandlers } from "./pointerHandlers";
import {
  type GameReferenceChoice,
  ReferencePicker,
  type ReferenceUnit,
} from "./ReferencePicker";
import {
  type ModuleLabels,
  type MountOptions,
  SaveCompoundPopover,
} from "./SaveCompoundPopover";
import { ShortcutSheet } from "./ShortcutSheet";
import { SymmetryPopover } from "./SymmetryPopover";
import type { SceneState } from "./sceneState";
import {
  overlayMaterial,
  refreshSelectionOutlines,
  setHoveredAndNotify,
} from "./selectionAndHoverOutlines";
import { disposeSkeleton, layoutSkeletonLabels } from "./skeletonLayer";
import { followSlideFrame, settleSlideFrame } from "./slideHandle";
import { snapAnchorsShown } from "./snapAnchorsShown";
import { type StandInPlacement, standInFor } from "./standInPlayback";
import { useBalance } from "./useBalance";
import { useCollisionAndAimVisibility } from "./useCollisionAndAimVisibility";
import { useFootprint } from "./useFootprint";
import { useGizmoMode } from "./useGizmoMode";
import { useGuides } from "./useGuides";
import { useJointLimits } from "./useJointLimits";
import { useMeasure } from "./useMeasure";
import { useModelAnchors } from "./useModelAnchors";
import { useModelEnvironment } from "./useModelEnvironment";
import { useModelHover } from "./useModelHover";
import { useModelSceneSync } from "./useModelSceneSync";
import { useModelSelection } from "./useModelSelection";
import { useModelShortcuts } from "./useModelShortcuts";
import { useOverlap } from "./useOverlap";
import { usePivotTool } from "./usePivotTool";
import { usePoseMode } from "./usePoseMode";
import { useProportionHandles } from "./useProportionHandles";
import { useScriptFrameStepping } from "./useScriptFrameStepping";
import { useSkeleton } from "./useSkeleton";
import { type SplitTool, useSplitTool } from "./useSplitTool";
import { useStandInHold } from "./useStandInHold";
import { useWeaponReach } from "./useWeaponReach";
import { ViewKey } from "./ViewKey";
import { ViewportBar } from "./ViewportBar";
import {
  activeViewBounds,
  attachViewPicking,
  maximiseQuadrant,
  renderQuadrants,
  setViewBands,
  sizeViews,
  ViewportOrbitControls,
} from "./viewLayout";
import { disposeWeaponReach } from "./weaponReachLayer";
import { viewportHit } from "./wheelHit";

export type GizmoMode = "translate" | "rotate" | "scale";

const NO_OFFSETS: PoseOffsets = {};

/** Buttons as well as keys, so turning a piece is not a keyboard secret. */
const MODES: {
  id: GizmoMode;
  label: () => string;
  key: string;
  Icon: typeof Move;
}[] = [
  { id: "translate", label: () => t`Move`, key: "G", Icon: Move },
  { id: "rotate", label: () => t`Rotate`, key: "R", Icon: Rotate3d },
  { id: "scale", label: () => t`Scale`, key: "S", Icon: Scaling },
];

/**
 * The dots drawn on a selected piece.
 *
 * The origin is a different colour from the snap anchors because it means
 * something else: it is where the piece turns and where its children hang,
 * while the anchors are where it seats against its neighbours.
 */
export const ORIGIN_COLOUR = 0x8b5cf6;
export const FACE_COLOUR = 0x38bdf8;
export const CORNER_COLOUR = 0xfbbf24;
/** A seat the modeller marked, which is the only kind that piece then offers. */
export const CUSTOM_COLOUR = 0xf472b6;
/**
 * Hover reuses the face anchors' sky blue rather than a new hex: it already
 * means "something to interact with", and it reads clearly apart from the
 * selection outline's violet.
 */
const HOVER_COLOUR = FACE_COLOUR;
/**
 * How strongly the hover and selection washes tint a piece's own faces.
 * Selection is the stronger claim, so it gets the stronger tint. Both stay
 * low: a wash that hides the part's texture is too strong to be "subtle".
 */
const HOVER_OVERLAY_OPACITY = 0.12;
export const SELECT_OVERLAY_OPACITY = 0.22;
/**
 * The same wash while a collision panel is open, where it is in the way.
 *
 * The boxes are wireframes drawn over the model, so a selected piece's violet
 * wash sits between the eye and the very lines being read, and a box passing
 * across a washed face is harder to follow than one crossing the texture. The
 * selection outline still marks the piece, so the wash can give way.
 */
export const COLLISION_OVERLAY_OPACITY = 0.1;
/**
 * Dot sizes in CSS pixels, constant however far the camera is.
 *
 * Small: a part can carry fifteen of these and they have to sit on the model
 * rather than cover it. The origin is drawn larger because there is one of it
 * and it is the one you go looking for.
 */
const ANCHOR_DOT = 4;
const ORIGIN_DOT = 9;
/** The pair that actually seated, and the piece it seated against. */
export const SEAT_COLOUR = 0x34d399;
const SEAT_DOT = 11;
/**
 * The collision volume's wireframe. Orange because nothing else in the scene
 * is: it is a reading about the unit rather than a part of it, so it has to be
 * telling apart from the selection, the anchors and the front marker at a
 * glance.
 */
const COLLISION_COLOUR = 0xf97316;
/** How strongly that wireframe draws when it is the shape being read. */
export const COLLISION_OPACITY = 0.9;
/**
 * The same wireframe while a piece's own box is being edited.
 *
 * It stays on screen, because a piece box is only reached at all when the unit
 * volume lets the engine walk the piece tree, so the two are read together. But
 * it is no longer the answer being changed, and at full strength a large orange
 * box drawn over everything wins the eye against the small yellow one inside it.
 */
export const COLLISION_DIM_OPACITY = 0.3;

/**
 * The per-piece boxes. Yellow rather than the unit volume's orange, because the
 * two are drawn at once and one sits inside the other: the same orange at a
 * lower opacity read as a dimmer copy of the volume rather than as a different
 * reading, so a piece's box was easy to miss entirely.
 *
 * Warm, so it still groups with the volume as "what stops a shot", but far
 * enough round the wheel to be told apart at a glance in a wireframe.
 */
const PIECE_COLLISION_COLOUR = 0xfacc15;
/** The plates and outline for sizing a pack block. Teal, which nothing else on
 *  screen is, so they are not mistaken for either collision box. */
const PACK_HANDLE_COLOUR = 0x14b8a6;

/**
 * How wide the box on the piece being edited is drawn, in pixels.
 *
 * `LineBasicMaterial.linewidth` is ignored by every WebGL driver, so the one
 * box that has to stand out is drawn with the `Line2` shader instead, which
 * builds each segment as screen-space geometry. Only the edited piece gets it:
 * the shader costs a draw call per box and the crowd is meant to recede.
 */
const PIECE_EDIT_LINE_WIDTH = 3;

/**
 * The aim point. Red and larger than the origin dot, because it is the one
 * thing in the scene another unit is shooting at, and because it is usually
 * buried inside the model rather than out on a surface.
 */
const AIM_COLOUR = 0xef4444;
const AIM_DOT = 13;

/** The script events the effects layer draws. See `effectsPlayback.ts`. */
const EFFECT_KINDS = new Set(["nano", "flare", "shot", "sfx"]);

/** A unit opens in four views, and the player can switch to one (#5392). */
const FOUR_VIEWS_BY_DEFAULT = true;

/** Where the camera starts, and where Reset view puts it back. */
export const HOME_CAMERA: [number, number, number] = [9, 7, 11];

/**
 * How far the camera may pull back, and how far it can see, when the scene is
 * no bigger than the builder's own defaults. Both grow with the scene: see
 * `applySceneScale`. Neither ever shrinks below these, so a unit on its own
 * behaves exactly as it always has.
 */
export const MIN_MAX_DISTANCE = 240;
export const MIN_FAR = 500;
/** Slack past a tight fit, so the whole scene is comfortably inside the view at
 *  the furthest the camera can go rather than flush with its edges. The same
 *  figure `framing.ts` pads a framed box by. */
export const ZOOM_OUT_PADDING = 1.3;
/** How many times that fit the camera may pull back, so there is room to see
 *  the unit small against its surroundings. */
export const ZOOM_OUT_REACH = 2;

/** Rotation lands on 15 degree steps unless snapping is held off. */
export const ROTATION_STEP = Math.PI / 12;

/** What a caller who says nothing about a stand-in gets. A module constant
 *  rather than a literal in the destructure, so it is the same object on every
 *  render and the effect that paints a paused frame does not rerun for it. */
const NO_STAND_IN: StandInPlacement = {
  track: null,
  attachPieces: new Map(),
  show: true,
};

interface Props {
  /** Also outline the selected piece's faces that nothing is joined to. */
  showFreeFaces?: boolean;
  /**
   * The unit's own chrome, drawn along the top of the view.
   *
   * A slot rather than something this component builds, because what it says
   * is about the unit rather than about the 3D. It comes in here all the same
   * so that one place owns the column every overlay shares: pinned separately
   * to the same box, the chrome, the tool rail and the key below it each
   * assumed the others were far away, and a short view had all three in the
   * same place.
   *
   * Told whether the chrome sits in bands round the views rather than over
   * them, which it does in four views (#5410) and in one view that is too
   * small to hold it (#5414). It has less room then, along the top.
   *
   * `corner` is the axis compass, for the chrome to
   * put under its top right toolbar. Over the view the chrome's row is as tall
   * as the unit card, and below that row the compass hung a card's height
   * under a toolbar a third of it. Null in bands, where they stay in the view.
   */
  chrome?: (banded: boolean, corner: ReactNode) => ReactNode;
  /** The game unit picked as the reference figure, or null when none is. */
  onReferenceUnit?: (unit: ReferenceUnit | null) => void;
  /**
   * What the unit stands on. Held by the page rather than here, because the
   * script preview has to be told the same ground the view draws.
   */
  ground: {
    choice: GroundChoice;
    onChange: (choice: GroundChoice) => void;
    /** What `groundShape` made of `choice`, null for a flat ground. */
    shape: GroundShape | null;
    /** Which way is up for the unit on it, from `unitUp`, or null. */
    up: [number, number, number] | null;
  };
  /** The piece hierarchy, and the raw geometry of a unit imported from
   *  somebody else's model rather than built from parts. */
  document: {
    pack: LoadedPack;
    /** The meshes of a unit imported from somebody else's model, if it is one. */
    raw: RawGeometry | null;
    project: LegoProject;
    /**
     * The balance check on the unit as it rests, or null while a script
     * preview is moving the pieces and the check would be about a pose that
     * is not the unit's.
     */
    balance?: BalanceResult | null;
    /**
     * The overlap check on the unit as it rests, or null while a script
     * preview is moving the pieces (issue #3343).
     */
    overlap?: OverlapResult | null;
  };
  /**
   * The footprint check (issue #3340). `leaveOut` is whether the base
   * footprint leaves out a barrel, flare, aim point and build nozzle, which the
   * game maker can turn off. Absent hides the controls.
   */
  footprint?: {
    result: FootprintResult | null;
    leaveOut: boolean;
    onLeaveOutChange: (leaveOut: boolean) => void;
  };
  /**
   * Everything the checks found. A button in the view's controls opens the
   * list. Clicking a problem hands its pieces to `onSelect` and frames them.
   */
  problems?: {
    items: Problem[];
    statuses: Partial<Record<ProblemSource, CheckStatus>>;
    onSelect: (pieceIds: string[]) => void;
  };
  /** Which pieces are picked, and what a click, a drag or a hover does. */
  selection: {
    /** Every selected piece, oldest first. One is the ordinary case. */
    selectedIds: string[];
    /** `additive` is a Shift or Cmd click: add this piece to the selection
     *  rather than replacing it. */
    onSelect: (pieceId: string | null, additive: boolean) => void;
    /** Committed when a drag ends, not on every frame of it. `seat` is the
     *  join the drag ended on, or null when it ended on none. */
    onTransform: (
      pieceId: string,
      change: Partial<LegoPiece>,
      seat: Seat | null,
      slide: [number, number] | null,
    ) => void;
    /** The same, for a set: every piece's new transform in one edit, so a
     *  group drag is one undo step rather than one per piece. */
    onTransformMany: (changes: Map<string, PieceTransform>) => void;
    /**
     * The hovered piece, shared with the sidebar tree. This view sets it when
     * the piece under the pointer changes, and highlights whatever it holds,
     * e.g. because the tree row for a piece is hovered instead of the canvas.
     */
    hover?: HoverStore;
  };
  /**
   * Handed a function that draws a frame and returns the canvas, rather than
   * the canvas itself. WebGL discards its drawing buffer once the frame is
   * composited, so reading the canvas at any later moment gives a blank image.
   * The caller has to copy the pixels in the same task as the draw.
   *
   * It answers null while there is no picture to take: an empty unit, or one
   * still waiting on its textures. Ask again later rather than storing that.
   */
  onReady?: (capture: Capture) => void;
  /** The applied presets, or a unit's own script, playing or scrubbed. */
  scriptPlayback: {
    /** Runs the applied presets. Nothing is written: stopping restores the
     *  rest pose exactly, because it comes back from the document. */
    playing?: boolean;
    /**
     * Poses to play instead of the presets, for a unit whose script is its
     * own. The presets are gone for such a unit, so this is what playing
     * means for it.
     */
    scriptTimeline?: ScriptTimeline | null;
    /**
     * True while a script run's clock is frozen on `scriptFrame` rather than
     * advancing on its own. The bake and detached gizmo stay exactly as they
     * are while paused, so scrubbing and stepping only ever change the pose.
     */
    scriptPaused?: boolean;
    /**
     * The frame a paused run is held on, and where the clock in a resumed run
     * picks back up from. Ignored for the preset codepath.
     */
    scriptFrame?: number;
    /**
     * Told which frame a script run is showing, every tick it is not paused,
     * so a scrubber can track playback and know where a pause should hold.
     */
    onScriptFrame?: (frame: number) => void;
    /**
     * The running scenario's stand-in track and the pieces its attachments
     * name, or a null track when the scenario defines none.
     *
     * It rides with the playback props rather than in a block of its own
     * because it is part of what is playing: a track means nothing without the
     * timeline it is laid over.
     */
    standIn?: StandInPlacement;
  };
  /** The unit's game's own particle bitmaps, packed for the effects layer to
   *  draw its sprites with. Null draws every sprite as a plain round one. */
  effectsAtlas?: EffectsAtlas | null;
  /** Scale handles keep the piece's proportions. */
  uniformScale?: boolean;
  /** Drop the unit onto y = 0. Absent hides the button. */
  onGround?: () => void;
  /** False when the unit already rests on y = 0, so the button has nothing
   *  to do. */
  canGround?: boolean;
  /** The toolbar's actions on the current selection: duplicate, paste,
   *  save as a compound and delete, and whether each is available. */
  pieceActions: {
    /** Duplicate the selected piece and everything under it (Cmd D). */
    onDuplicate: () => void;
    canDuplicate: boolean;
    /**
     * Paste under the selected piece (Cmd V). Always enabled: it reads the
     * system clipboard on click, so there is nothing to check synchronously
     * before then, and a mistaken paste reports itself rather than needing
     * to be prevented.
     */
    onPaste: () => void;
    /** Save the selected piece and everything under it, to reuse in another
     *  unit. Absent hides the button, for a unit whose pieces are not parts. */
    onSaveAsCompound?: (mount: LegoMount | null, labels: ModuleLabels) => void;
    /** The connectors the save step offers as the mount, for the selection. */
    compoundMounts?: () => MountOptions | null;
    canSaveAsCompound: boolean;
    /** Delete every selected piece (Backspace). */
    onDelete: () => void;
    canDelete: boolean;
  };
  /**
   * Whether a new piece gets a mirrored twin the first time it is placed off
   * the centre line (M). A setting for the session, not part of the unit, so
   * it lives with the page rather than the document.
   */
  symmetry: {
    on: boolean;
    onChange: (on: boolean) => void;
    mode: SymmetryMode;
    onModeChange: (mode: SymmetryMode) => void;
    count: number;
    onCountChange: (count: number) => void;
  };
  /** Arming the next click to drop a snap anchor instead of selecting, and
   *  what to do with the click that follows. */
  anchorPlacement: {
    /**
     * Arms the next click on the model to drop a snap anchor where it lands,
     * rather than selecting. The gizmo comes off while it is armed, since its
     * handles sit over the middle of the very piece being clicked.
     */
    placingAnchor?: boolean;
    /** Where the click landed, in the clicked piece's part space. */
    onPlaceAnchor?: (pieceId: string, position: Vec3, facing?: Vec3) => void;
    /** A click that missed the model, which is how you change your mind. */
    onCancelAnchor?: () => void;
  };
  /** Putting a part on a face of the unit: hovering shows it there, and a
   *  click on the face adds it. */
  partPlacement: {
    placing?: Placing | null;
    /** The face that was clicked, or null for a click that hit nothing. */
    onPlace?: (target: FaceTarget | null) => void;
    /** Filled with what the builder asks of the viewport while a part is
     *  dragged in from the catalogue: where it would land, and where it does. */
    dragView?: { current: DragView | null };
  };
  /** The collision volume, the unit's own or one piece's, while its panel
   *  has the gizmo on it. */
  collisionEditing: {
    /**
     * Puts the gizmo on the collision volume rather than on the selected
     * piece, so its size and where it sits are dragged rather than typed.
     * The volume is shown while this is on whether or not its own toggle is.
     */
    editCollision?: boolean;
    /** Where a dragged volume goes. Committed on release, like a piece's. */
    onCollisionChange?: (volume: LegoCollisionVolume) => void;
    /**
     * The piece whose own box takes the handles instead, drawn wide so it
     * stands out from the rest. Null leaves them on the unit's volume.
     *
     * A separate field from `editCollision` rather than a mode inside it,
     * because the two boxes are set in the same panel and only one of them
     * can have the handles at a time: whichever the panel says.
     */
    editPieceCollisionId?: string | null;
    /** Where a dragged piece box goes. The piece keeps whether anything hits
     *  it, which the panel owns, so only the volume comes back here. */
    onPieceCollisionVolumeChange?: (
      pieceId: string,
      volume: LegoCollisionVolume,
    ) => void;
  };
  /**
   * Posing a piece without changing it (#3355). While `on`, the unit is shown
   * baked, held in `offsets`, and the gizmo changes the pose rather than the
   * piece. Absent leaves the mode out.
   */
  posing?: {
    on: boolean;
    /** The pose being held and edited: each piece's change from rest. */
    offsets: PoseOffsets;
    /** A finished drag of one piece. One edit of the pose. */
    onPose: (pieceId: string, offset: LegoPoseOffset) => void;
    /** The pose list and its mode switch, in the view's own controls. */
    control: ReactNode;
  };
  /** The aim point, while its panel has the gizmo on it. */
  aimPoint: {
    /** Draws the aim point whether or not its own toggle is on, so the panel
     *  that sets it has the point it is about on screen. */
    showAimPoint?: boolean;
    /**
     * Where a dragged aim point goes, which also puts the move handles on
     * it. Committed on release like everything else here.
     *
     * A point has no size and no rotation, so this is the move gizmo only:
     * there are no faces to grab the way a volume has.
     */
    onAimChange?: (mid: [number, number, number]) => void;
  };
  /** The turning point tool (#7278). Absent leaves it off. */
  pivotTool?: {
    /** The piece the tool is on, or null while it is off. */
    pieceId: string | null;
    /** A dragged or clicked point, in the piece's own space. One edit. */
    onChange: (pieceId: string, pivot: [number, number, number]) => void;
    onStop: () => void;
  };
  /** The split tool (#7280), or null while it is off. */
  splitTool?: SplitTool | null;
  /** The skeleton's proportions, while their panel is open (issue #3253).
   *  Absent leaves the handles off. */
  proportions?: {
    plan: BodyPlan;
    /** A handle is being dragged: show the value without making an edit. */
    onDrag: (id: string, value: number) => void;
    /** A handle was let go: make the edit. */
    onDragEnd: (id: string, value: number) => void;
  };
  /** The guide planes (issue #3318). Absent hides their controls. */
  guides?: {
    /** One edit of the unit, so a change is one step of undo. */
    onEdit: (edit: (project: LegoProject) => LegoProject) => void;
  };
  /**
   * Sizing a pack block by dragging a face, with the size tool active (#3332).
   * Absent leaves the scale gizmo on pack blocks.
   */
  packResize?: {
    /** A face was let go on a size the pack has. `axis` is the part's own axis,
     *  `sign` the end dragged and `size` the size of the part to swap to. One
     *  edit, so one step of undo. */
    onResize: (pieceId: string, axis: Axis, sign: 1 | -1, size: number) => void;
    /** The same for a generated shape (#3331). `size` is the size the shape
     *  lands on, along its own axis. */
    onResizeShape: (
      pieceId: string,
      axis: Axis,
      sign: 1 | -1,
      size: number,
    ) => void;
  };
}

export function ModelViewport({
  chrome,
  onReferenceUnit,
  ground,
  document,
  selection,
  onReady,
  scriptPlayback,
  effectsAtlas,
  uniformScale = false,
  onGround,
  canGround = true,
  pieceActions,
  symmetry,
  anchorPlacement,
  partPlacement,
  collisionEditing,
  posing,
  aimPoint,
  pivotTool,
  splitTool = null,
  proportions,
  guides,
  packResize,
  footprint,
  problems,
  showFreeFaces = false,
}: Props) {
  const { pack, raw, project, balance = null, overlap = null } = document;
  const { selectedIds, onSelect, onTransform, onTransformMany, hover } =
    selection;
  const {
    playing = false,
    scriptTimeline = null,
    scriptPaused = false,
    scriptFrame = 0,
    onScriptFrame,
    standIn = NO_STAND_IN,
  } = scriptPlayback;
  const {
    onDuplicate,
    canDuplicate,
    onPaste,
    onSaveAsCompound,
    compoundMounts,
    canSaveAsCompound,
    onDelete,
    canDelete,
  } = pieceActions;
  const {
    on: symmetryOn,
    onChange: onSymmetryChange,
    mode: symmetryMode,
    onModeChange: onSymmetryModeChange,
    count: symmetryCount,
    onCountChange: onSymmetryCountChange,
  } = symmetry;
  const {
    placingAnchor = false,
    onPlaceAnchor,
    onCancelAnchor,
  } = anchorPlacement;
  const {
    placing: placingPart = null,
    onPlace: onPlacePart,
    dragView,
  } = partPlacement;
  const {
    editCollision = false,
    onCollisionChange,
    editPieceCollisionId = null,
    onPieceCollisionVolumeChange,
  } = collisionEditing;
  const { showAimPoint = false, onAimChange } = aimPoint;
  const pivotPieceId = pivotTool?.pieceId ?? null;
  const onPivotChange = pivotTool?.onChange;
  // Playing a script and posing both own the groups, so playing wins.
  const posingOn = (posing?.on ?? false) && !playing;
  const poseOffsets = posing?.offsets ?? NO_OFFSETS;
  const onPose = posing?.onPose;
  const onGuidesEdit = guides?.onEdit;
  const onPackResize = packResize?.onResize;
  const onShapeResize = packResize?.onResizeShape;
  // The one selected piece, when there is exactly one. Anchors, the key at the
  // bottom of the view and the pivot dot are all about a single piece: a set
  // is dragged about its midpoint and seats against nothing.
  const soleSelectedId = selectedIds.length === 1 ? selectedIds[0] : null;
  /** Either box being edited: they behave the same way under the handles, and
   *  differ only in which one the plates land on. */
  const editingVolume = editCollision || editPieceCollisionId !== null;
  const containerRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<SceneState | null>(null);
  const compassRef = useRef<HTMLFieldSetElement>(null);
  const reduceMotion = useReduceMotion();
  const [mode, setMode] = useState<GizmoMode>("translate");
  const [snapped, setSnapped] = useState(false);
  /** The name of the anchor a drag seated against, when it had one. */
  const [snappedTo, setSnappedTo] = useState<string | null>(null);
  /** The piece whose vertex a drag or the measure tool is on. */
  const [vertexOf, setVertexOf] = useState<string | null>(null);
  /** The part unit a move is stepping in, while one is. */
  const [steppedBy, setSteppedBy] = useState<string | null>(null);
  const [slidBy, setSlidBy] = useState<string | null>(null);
  /** What a pack block face drag says about the size it is on. */
  const [resizeNote, setResizeNote] = useState<string | null>(null);
  const [showGrid, setShowGrid] = useState(true);
  const [snapEnabled, setSnapEnabled] = useState(true);
  /** A piece is being moved with the gizmo, which is when its snap points show. */
  const [movingPiece, setMovingPiece] = useState(false);
  const [showReference, setShowReference] = useState(false);
  /** A unit read out of an installed game to stand instead of the built-in
   *  solar collector. Null is the built-in one, which is also the fallback
   *  whenever a game's model cannot be read. */
  const [gameReference, setGameReference] =
    useState<GameReferenceChoice | null>(null);
  const [showCollision, setShowCollision] = useState(false);
  const [showAim, setShowAim] = useState(false);
  const [showReach, setShowReach] = useState(false);
  const [showBalance, setShowBalance] = useState(false);
  /** Null until somebody chooses, so the overlay follows whether the unit has
   *  a skeleton: on for one that has, off for one that has not. A unit that has
   *  not draws its geometry skeleton once it is turned on. */
  const [skeletonChoice, setSkeletonChoice] = useState<boolean | null>(null);
  const hasSkeleton = project.skeleton !== undefined;
  const showSkeleton = skeletonChoice ?? hasSkeleton;
  // Held for the session rather than the viewport, so switching unit keeps it.
  const [drawMode, setDrawMode] = useState<DrawMode>(rememberedDrawMode);
  const [showFootprint, setShowFootprint] = useState(false);
  const [showOverlap, setShowOverlap] = useState(false);
  const [showGuides, setShowGuides] = useState(true);
  /** The axis the next click on the model puts a guide on, or null. */
  const [pickingGuide, setPickingGuide] = useState<GuidePick | null>(null);
  // On by default: a scenario that defines a track wants it seen, and the
  // toggle exists for getting it out of the way rather than for opting in.
  const [showStandIn, setShowStandIn] = useState(true);
  const [showEffects, setShowEffects] = useState(true);
  // On by default: a unit driving off along a path is out of view in a few
  // seconds otherwise.
  const [followDrive, setFollowDrive] = useState(true);
  // Each toggle only shows while the run has something for it to hide: a
  // scenario that places a stand-in or carries one, and a script that drew
  // an effect the effects layer draws.
  const events = scriptTimeline?.events ?? [];
  const hasStandIn =
    standIn.track !== null || events.some((event) => event.kind === "attach");
  const hasEffects = events.some((event) => EFFECT_KINDS.has(event.kind));
  // View settings, held for as long as the viewport is open and no longer,
  // exactly as the two above are. Both open on what the builder has always
  // shown, so nothing about opening a project changes.
  const [backdrop, setBackdrop] = useState<BackdropId>("studio");
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // Which of the front, side and top views is showing, if any.
  const [activeView, setActiveView] = useState<StandardView | null>(null);
  /** Which quadrant has the controls while the top, front and side views
   *  show beside the perspective one, and null in one view. The scene holds
   *  the layout, and this follows it for the buttons and the borders. */
  const [quadrant, setQuadrant] = useState<Quadrant | null>(null);
  const fourViews = quadrant !== null;
  /** What the chrome takes off the canvas's edges in four views (#5410),
   *  measured from where it is drawn so a wrapping toolbar is allowed for. */
  const [bands, setBands] = useState<ViewBands>(NO_BANDS);
  /** Whether the chrome is too big to sit over one view (#5414): the tool
   *  rail has to scroll. One view then takes bands round it. */
  const [crowded, setCrowded] = useState(false);
  /** Whether the tool rail has tools below what it shows, for the fade that
   *  says so. */
  const [railMore, setRailMore] = useState(false);
  /** In bands round the view rather than over it. Four views never are: the
   *  chrome floats over them as it does over one view, since the bands left
   *  a margin of empty space round all four and made each of them smaller. */
  const banded = crowded && !fourViews;
  /** What was drawn last, for the measure below, which runs from observers
   *  and would otherwise read the render it was set up in. */
  const crowdedRef = useRef(crowded);
  crowdedRef.current = crowded;
  /** The whole viewport, which the bands are measured against. In one view
   *  the canvas shrinks to what they leave, so it cannot be the reference. */
  const wrapperRef = useRef<HTMLDivElement>(null);
  /** The room between the chrome along the top and the bar along the bottom,
   *  the tool rail, and the block below the view, which the bands are
   *  measured from. */
  const viewsRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  // The compass is the button people press when they are lost, so it frames
  // the whole unit rather than dropping the camera on a fixed point that a
  // unit built away from the origin, or much bigger than the default, is not
  // near. It frames from the home direction rather than the direction the
  // camera is already facing, so it lands somewhere recognisable every time.
  //
  // The box comes from the document rather than the scene because the scene's
  // root holds the pivot dot as well as the geometry, which would make an
  // empty unit look like a unit the size of a point at the origin. The
  // reference figure is not in the document, so `resetFrame` adds it when it
  // is standing. With nothing at all to frame, the camera goes home, looking
  // at the origin.
  function resetView() {
    const state = sceneRef.current;
    if (!state) return;
    resetFrame(state, boundsBox(unitBounds(project, pack, raw)));
  }

  function toggleFourViews() {
    const state = sceneRef.current;
    if (state)
      showFourViews(state, state.quad === null, selectedIdsRef.current);
  }

  // The scene is built once and never rebuilt on a prop change, because that
  // would reset the camera mid-edit. Callbacks therefore go through refs rather
  // than being captured, or the handler would keep calling the first ones it saw.
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const onTransformRef = useRef(onTransform);
  onTransformRef.current = onTransform;
  const onTransformManyRef = useRef(onTransformMany);
  onTransformManyRef.current = onTransformMany;
  const onHoverRef = useRef(hover?.set);
  onHoverRef.current = hover?.set;
  // F reads this from the keydown listener below, which is registered once
  // and would otherwise only ever see the selection at mount. The hover code
  // reads it too, to skip drawing a hover treatment on a selected piece.
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  // The gizmo reads the document every frame of a drag to find what to snap
  // against, and a stale copy would snap to where pieces used to be.
  const projectRef = useRef(project);
  projectRef.current = project;
  const packRef = useRef(pack);
  packRef.current = pack;
  const rawRef = useRef(raw);
  rawRef.current = raw;
  // Read inside the playback loop, so replaying a different scenario swaps what
  // is playing without tearing the loop down and building the bake again.
  const scriptTimelineRef = useRef(scriptTimeline);
  scriptTimelineRef.current = scriptTimeline;
  // Same reason: read inside the tick rather than depended on, so pausing,
  // scrubbing and stepping never tear down the bake or reattach the gizmo.
  const scriptPausedRef = useRef(scriptPaused);
  scriptPausedRef.current = scriptPaused;
  const scriptFrameRef = useRef(scriptFrame);
  scriptFrameRef.current = scriptFrame;
  const onScriptFrameRef = useRef(onScriptFrame);
  onScriptFrameRef.current = onScriptFrame;
  const placingAnchorRef = useRef(placingAnchor);
  placingAnchorRef.current = placingAnchor;
  const onPlaceAnchorRef = useRef(onPlaceAnchor);
  onPlaceAnchorRef.current = onPlaceAnchor;
  const onCancelAnchorRef = useRef(onCancelAnchor);
  onCancelAnchorRef.current = onCancelAnchor;
  const placingPartRef = useRef(placingPart);
  placingPartRef.current = placingPart;
  const onPlacePartRef = useRef(onPlacePart);
  onPlacePartRef.current = onPlacePart;
  const onCollisionChangeRef = useRef(onCollisionChange);
  onCollisionChangeRef.current = onCollisionChange;
  const onPieceVolumeChangeRef = useRef(onPieceCollisionVolumeChange);
  onPieceVolumeChangeRef.current = onPieceCollisionVolumeChange;
  const onAimChangeRef = useRef(onAimChange);
  onAimChangeRef.current = onAimChange;
  const onPivotChangeRef = useRef(onPivotChange);
  onPivotChangeRef.current = onPivotChange;
  const onPoseRef = useRef(onPose);
  onPoseRef.current = onPose;
  const onPackResizeRef = useRef(onPackResize);
  onPackResizeRef.current = onPackResize;
  const onShapeResizeRef = useRef(onShapeResize);
  onShapeResizeRef.current = onShapeResize;
  const onPackReadoutRef = useRef(setResizeNote);
  // The frame comes from the ref when the stand-in is let go rather than when
  // the scenario started, since the run has played on since then.
  const onStandInDragRef = useRef<((at: [number, number]) => void) | undefined>(
    undefined,
  );
  const onDrag = standIn.onDrag;
  onStandInDragRef.current = onDrag
    ? (at) => onDrag(at, scriptFrameRef.current)
    : undefined;
  // A click on the model puts a guide where it landed, on the chosen axis. A
  // click on nothing is how you change your mind.
  const onPickGuideRef = useRef<((at: Vec3 | null) => void) | undefined>(
    undefined,
  );
  onPickGuideRef.current =
    pickingGuide && onGuidesEdit
      ? (at) => {
          setPickingGuide(null);
          if (!at) return;
          const { kind, axis } = pickingGuide;
          setShowGuides(true);
          onGuidesEdit((current) => {
            if (kind === "line") {
              const point = guidePointAt(current, axis, at);
              return addGuide(current, {
                id: crypto.randomUUID(),
                name: guideName({ kind, axis, point }),
                kind,
                axis,
                point,
              });
            }
            const offset = Number(guideOffsetAt(current, axis, at).toFixed(3));
            return addGuide(current, {
              id: crypto.randomUUID(),
              name: guideName({ axis, offset }),
              axis,
              offset,
            });
          });
        }
      : undefined;
  // A click on the ground adds a point to the game maker's own path, while
  // the drive playing is taking them.
  const onGroundPickRef = useRef<((at: [number, number]) => void) | undefined>(
    undefined,
  );
  onGroundPickRef.current = standIn.drive?.onPick;

  // Built once. Everything after this mutates the scene rather than remaking it.
  useCanvas3D(
    containerRef,
    (canvas) => {
      const { renderer } = canvas;

      const scene = new THREE.Scene();
      addStandardLights(scene);

      // Units stand on y = 0, so the grid is the ground the engine will use.
      // Marked up in footprint steps and common plate sizes: see buildPlate.ts.
      const grid = buildGround();
      scene.add(grid);

      // Which way is which, drawn at the origin. Short, because it is a compass
      // and not a measure.
      const axes = new THREE.AxesHelper(2);
      axes.position.y = 0.01;
      scene.add(axes);

      // Which way the unit faces. Not part of the grid toggle below: a
      // decluttered view still has to say which way is front, since that is
      // the one thing here a builder cannot re-check once it is missed.
      const frontMarker = buildFrontMarker();
      scene.add(frontMarker);

      // A view aid, not a piece: sits beside where a unit is built rather
      // than under it, and is off by default so it never surprises anyone
      // opening a project for the first time.
      const reference = buildReferenceUnit();
      reference.position.set(REFERENCE_PARK_X, 0, 0);
      reference.visible = false;
      scene.add(reference);

      // The stand-in a scenario aims at, builds or carries. Hidden until a
      // scenario with a track plays, and rebuilt whenever the edited unit's
      // size changes, since its own size comes from that.
      const radius = standInRadius(unitBounds(project, pack, raw));
      const standInGroup = buildStandIn(radius);
      standInGroup.visible = false;
      scene.add(standInGroup);

      // The path a drive follows. Hidden until a drive plays.
      const drivePath = new THREE.Group();
      drivePath.visible = false;
      scene.add(drivePath);

      // The dots a script's effects are drawn with. Hidden until a run that
      // emits something plays.
      const effects = buildEffectsLayer();
      effects.object.visible = false;
      scene.add(effects.object);

      // Where the collision volume, the piece boxes, their handles and the aim
      // point live, so a preview that drives or tilts the unit carries them.
      const overlay = new THREE.Group();
      scene.add(overlay);

      // The collision volume's wireframe. Drawn over everything rather than
      // depth-tested, because a volume set smaller than the unit sits inside
      // the geometry and would otherwise be invisible exactly when its size is
      // the thing being checked.
      const collisionMaterial = new THREE.LineBasicMaterial({
        color: COLLISION_COLOUR,
        transparent: true,
        opacity: COLLISION_OPACITY,
        depthTest: false,
      });

      // The volume's size controls. Drawn over everything for the same reason
      // the wireframe is, and grabbable from either side because a face can be
      // looked at from inside the volume.
      const collisionHandleMaterial = new THREE.MeshBasicMaterial({
        color: COLLISION_COLOUR,
        transparent: true,
        opacity: 0.35,
        depthTest: false,
        side: THREE.DoubleSide,
      });
      const collisionHandleHotMaterial = new THREE.MeshBasicMaterial({
        color: COLLISION_COLOUR,
        transparent: true,
        opacity: 0.8,
        depthTest: false,
        side: THREE.DoubleSide,
      });
      const collisionHandles = buildCollisionHandles(collisionHandleMaterial);
      overlay.add(collisionHandles);

      // A pack block's face plates and the outline of the part a drag would
      // swap to. In the scene rather than the overlay: they are placed from the
      // piece's world matrix.
      const packHandleMaterial = new THREE.MeshBasicMaterial({
        color: PACK_HANDLE_COLOUR,
        transparent: true,
        opacity: 0.35,
        depthTest: false,
        side: THREE.DoubleSide,
      });
      const packHandleHotMaterial = new THREE.MeshBasicMaterial({
        color: PACK_HANDLE_COLOUR,
        transparent: true,
        opacity: 0.8,
        depthTest: false,
        side: THREE.DoubleSide,
      });
      const packHandles = buildCollisionHandles(packHandleMaterial);
      scene.add(packHandles);
      const packPreviewMaterial = new THREE.LineBasicMaterial({
        color: PACK_HANDLE_COLOUR,
        depthTest: false,
      });
      const packPreview = buildPackPreview(packPreviewMaterial);
      scene.add(packPreview);

      // The same plates go on a piece's box, in that box's own colour, so the
      // handles say which of the two shapes they are about to size.
      const pieceHandleMaterial = new THREE.MeshBasicMaterial({
        color: PIECE_COLLISION_COLOUR,
        transparent: true,
        opacity: 0.35,
        depthTest: false,
        side: THREE.DoubleSide,
      });
      const pieceHandleHotMaterial = new THREE.MeshBasicMaterial({
        color: PIECE_COLLISION_COLOUR,
        transparent: true,
        opacity: 0.8,
        depthTest: false,
        side: THREE.DoubleSide,
      });

      // The per-piece boxes, when the unit is hit piece by piece. Fainter than
      // the box of whichever piece is being edited, so a unit with thirty
      // pieces still reads as one box you are working on and a crowd behind it.
      const pieceCollisionMaterial = new THREE.LineBasicMaterial({
        color: PIECE_COLLISION_COLOUR,
        transparent: true,
        opacity: 0.55,
        depthTest: false,
      });

      // The box on the piece being edited. Wide enough to find without hunting,
      // which needs the `Line2` shader: see `PIECE_EDIT_LINE_WIDTH`.
      const pieceEditMaterial = new LineMaterial({
        color: PIECE_COLLISION_COLOUR,
        linewidth: PIECE_EDIT_LINE_WIDTH,
        transparent: true,
        opacity: 0.95,
        depthTest: false,
      });
      // Screen-space widths need the viewport size. `useCanvas3D` calls `resize`
      // once straight after this, which is what keeps it right from then on.
      renderer.getSize(pieceEditMaterial.resolution);

      // The aim point: one dot, moved rather than rebuilt, drawn over the
      // collision wireframe so it is still findable inside a volume.
      const aimMaterial = dotMaterial(
        AIM_DOT,
        renderer.getPixelRatio(),
        false,
        AIM_COLOUR,
      );
      const aimMark = points([0, 0, 0], null, aimMaterial);
      aimMark.renderOrder = 5;
      aimMark.visible = false;
      overlay.add(aimMark);
      const pivotMaterial = dotMaterial(
        AIM_DOT,
        renderer.getPixelRatio(),
        false,
      );
      const pivotMark = points([0, 0, 0], null, pivotMaterial);
      pivotMark.renderOrder = 5;
      pivotMark.visible = false;
      overlay.add(pivotMark);

      const root = new THREE.Group();
      scene.add(root);

      // What the gizmo drags when more than one piece is selected. An object
      // of its own, sitting at the set's midpoint, because the pieces have
      // different parents and there is no shared carrier to grab.
      const groupPivot = new THREE.Object3D();
      scene.add(groupPivot);

      // Sky blue, and thinner reading than the selection outline: the piece
      // under the pointer, not yet clicked.
      const hoverOutline = new THREE.BoxHelper(root, HOVER_COLOUR);
      hoverOutline.visible = false;
      scene.add(hoverOutline);

      // A wash over the piece's own faces rather than its bounding box, so it
      // follows the part's silhouette. Unparented until first shown: a mesh
      // with nowhere to sit has nothing to draw.
      const hoverOverlayMaterial = overlayMaterial(
        HOVER_COLOUR,
        HOVER_OVERLAY_OPACITY,
      );
      const hoverOverlay = new THREE.Mesh(
        new THREE.BufferGeometry(),
        hoverOverlayMaterial,
      );
      hoverOverlay.visible = false;
      hoverOverlay.raycast = () => {};

      // The origin dot's size in the hover colour, for a piece with no faces.
      const hoverMark = points(
        [0, 0, 0],
        null,
        dotMaterial(ORIGIN_DOT, renderer.getPixelRatio(), false, HOVER_COLOUR),
      );
      hoverMark.visible = false;

      const selectOverlayMaterial = overlayMaterial(
        ORIGIN_COLOUR,
        SELECT_OVERLAY_OPACITY,
      );

      // Green, and only ever seen mid-drag: the piece being seated against, and
      // the point the two anchors meet at.
      const seatOutline = new THREE.BoxHelper(root, SEAT_COLOUR);
      seatOutline.visible = false;
      scene.add(seatOutline);

      const seatMark = new THREE.Points(
        new THREE.BufferGeometry().setAttribute(
          "position",
          new THREE.Float32BufferAttribute([0, 0, 0], 3),
        ),
        dotMaterial(SEAT_DOT, renderer.getPixelRatio(), false, SEAT_COLOUR),
      );
      seatMark.visible = false;
      seatMark.renderOrder = 3;
      seatMark.raycast = () => {};
      scene.add(seatMark);

      // The part being placed, drawn flat and see through where it would sit,
      // with a dot on the face it would join. Not the unit's atlas material:
      // that one is shared, and a translucent copy of it would disturb it.
      const placeGhost = new THREE.Mesh(
        undefined,
        new THREE.MeshBasicMaterial({
          color: SEAT_COLOUR,
          transparent: true,
          opacity: 0.45,
          depthWrite: false,
        }),
      );
      placeGhost.matrixAutoUpdate = false;
      placeGhost.visible = false;
      placeGhost.renderOrder = 2;
      placeGhost.raycast = () => {};
      scene.add(placeGhost);

      const placeModuleGhost = new THREE.Group();
      placeModuleGhost.visible = false;
      scene.add(placeModuleGhost);

      const placeMark = new THREE.Points(
        new THREE.BufferGeometry().setAttribute(
          "position",
          new THREE.Float32BufferAttribute([0, 0, 0], 3),
        ),
        dotMaterial(SEAT_DOT, renderer.getPixelRatio(), false, SEAT_COLOUR),
      );
      placeMark.visible = false;
      placeMark.renderOrder = 3;
      placeMark.raycast = () => {};
      scene.add(placeMark);

      const camera = new THREE.PerspectiveCamera(40, 1, 0.05, MIN_FAR);
      camera.position.set(...HOME_CAMERA);
      // Used by the front, side and top views. It takes over the controls and
      // the gizmo while one is showing, and gives them back to `camera`.
      const orthographicCamera = new THREE.OrthographicCamera(
        -1,
        1,
        1,
        -1,
        0.05,
        MIN_FAR,
      );

      // Before the controls and the gizmo exist, so its listeners run first
      // and both see the camera of the quadrant under the pointer.
      const detachViewPicking = attachViewPicking(
        renderer.domElement,
        () => sceneRef.current,
      );
      // Before the controls exist, so its pointerdown listener runs first and
      // the buttons are set by the time OrbitControls reads them.
      let navigationControls: OrbitControls | undefined;
      const detachNavigation = attachCameraNavigation(
        renderer.domElement,
        () => navigationControls,
        getNavigationPreset,
        () => {
          const quad = sceneRef.current?.quad;
          return !quad || quad.active === "perspective";
        },
      );
      const controls = new ViewportOrbitControls(camera, renderer.domElement);
      navigationControls = controls;
      controls.maxPolarAngle = ORBIT_MAX_POLAR;
      controls.minDistance = 1;
      controls.maxDistance = MIN_MAX_DISTANCE;
      // The point under the pointer stays under it as the wheel dollies,
      // rather than everything converging on the orbit target. OrbitControls
      // moves the target itself to keep looking the same way from the new
      // position, which is why F still frames correctly afterwards: it reads
      // the target fresh rather than a value cached from before the zoom.
      controls.zoomToCursor = true;

      const render = () => {
        const quad = state.quad;
        // In four views a quadrant may have a mode of its own, so each is put
        // in its mode as it is drawn, holding on to what the others use.
        const allMode = state.draw.mode;
        const modes = quad
          ? QUADRANTS.map((id) => state.quadDraw[id] ?? allMode)
          : [allMode];
        const keep = {
          edges: modes.some((mode) => mode !== "solid"),
          offsetFaces: modes.includes("both"),
        };
        refreshDrawMode(
          state.draw,
          state.groups.values(),
          quad ? keep : undefined,
        );
        // In four views the skeleton's names and the compass follow the
        // perspective quadrant. The names are laid out so they do not overlap
        // as that camera sees them, so they are drawn in that quadrant only.
        const mainCamera = quad ? state.perspectiveCamera : state.camera;
        const labels = state.skeleton;
        if (labels) {
          const hovered = state.hoveredId;
          layoutSkeletonLabels(
            labels,
            mainCamera,
            quad
              ? quad.rects.perspective
              : renderer.getSize(new THREE.Vector2()),
            new Set(
              hovered
                ? [...state.selectedIdsRef.current, hovered]
                : state.selectedIdsRef.current,
            ),
          );
        }
        layoutMeasurements(state);
        if (quad) {
          const named = labels
            ? labels.children.filter(
                (child) => child instanceof THREE.Sprite && child.visible,
              )
            : [];
          renderQuadrants(state, (id, rect) => {
            // The wide line shader works in pixels of the viewport it draws in.
            pieceEditMaterial.resolution.set(rect.width, rect.height);
            for (const sprite of named) sprite.visible = id === "perspective";
            const mode = state.quadDraw[id] ?? allMode;
            if (mode !== state.draw.mode) {
              state.draw.mode = mode;
              refreshDrawMode(state.draw, state.groups.values(), keep);
            }
          });
          for (const sprite of named) sprite.visible = true;
          // The pieces stay in the active quadrant's mode, drawn last, until
          // the next frame. The layer's own mode is the one for all views.
          state.draw.mode = allMode;
          pieceEditMaterial.resolution.set(state.size.width, state.size.height);
        } else {
          renderer.render(scene, state.camera);
        }
        // After the render, so the camera's inverse matrix is the one just used.
        if (compassRef.current) paintCompass(compassRef.current, mainCamera);
      };
      // Turning the view is what takes it out of a standard view. Panning and
      // zooming keep its direction, so they stay in it.
      const onControlsChange = () => {
        if (turnedFromStandardView(state)) leaveStandardView(state);
        render();
      };
      controls.addEventListener("change", onControlsChange);

      const gizmo = new TransformControls(camera, renderer.domElement);
      gizmo.setSpace("local");
      scene.add(gizmo.getHelper());

      // Resized straight after the build, which sets this again.
      const drawn = renderer.getSize(new THREE.Vector2());
      const state: SceneState = {
        renderer,
        scene,
        camera,
        perspectiveCamera: camera,
        orthographicCamera,
        standardView: null,
        onViewChange: setActiveView,
        quad: null,
        onLayoutChange: setQuadrant,
        size: { width: drawn.x, height: drawn.y },
        bands: NO_BANDS,
        controls,
        gizmo,
        root,
        overlay,
        groupPivot,
        slideFrame: new THREE.Object3D(),
        groupPivotAt: [0, 0, 0],
        groupIds: [],
        groupChanges: new Map(),
        hoverOutline,
        hoverOverlay,
        hoverMark,
        selectOverlayMaterial,
        selectOutlines: [],
        selectOverlays: [],
        selectedGroups: [],
        hoveredId: null,
        grid,
        groundSteps: groundSteps(0),
        groundShape: null,
        axes,
        reference,
        disposeReference: () => disposeReferenceUnit(reference),
        standIn: standInGroup,
        disposeStandIn: () => disposeStandIn(standInGroup),
        standInRadius: radius,
        standInDrag: null,
        standInHeld: false,
        onStandInDragRef,
        drive: null,
        restTilt: new THREE.Quaternion(),
        drivePath,
        follow: true,
        followAt: null,
        followOffset: new THREE.Vector3(),
        onGroundPickRef,
        effects,
        collision: null,
        collisionMaterial,
        editCollision: false,
        collisionHandles,
        collisionHandleMaterial,
        collisionHandleHotMaterial,
        pieceHandleMaterial,
        pieceHandleHotMaterial,
        collisionDrag: null,
        onCollisionChangeRef,
        packHandles,
        packHandleMaterial,
        packHandleHotMaterial,
        packPreview,
        packDrag: null,
        onPackResizeRef,
        onShapeResizeRef,
        onPackReadoutRef,
        pieceCollision: null,
        pieceCollisionMaterial,
        pieceEditMaterial,
        pieceCollisionBoxes: new Map(),
        editPieceId: null,
        onPieceVolumeChangeRef,
        playing: false,
        posing: false,
        onPoseRef,
        editAim: false,
        onAimChangeRef,
        aimMark,
        editPivotId: null,
        pivotMark,
        pivotFrom: null,
        onPivotChangeRef,
        splitTool: null,
        weaponReach: null,
        jointLimits: null,
        balance: null,
        planted: null,
        skeleton: null,
        footprint: null,
        overlap: null,
        draw: newDrawLayer(),
        quadDraw: {},
        guideLayer: null,
        guidePlanes: [],
        guideLines: [],
        onPickGuideRef,
        measure: newMeasureScene(),
        sky: null,
        terrain: null,
        water: null,
        shaped: null,
        contentBox: new THREE.Box3(),
        groups: new Map(),
        baked: [],
        imported: null,
        lifted: new Map(),
        rest: new Map(),
        uniformScale: false,
        anchors: null,
        joinMarks: [],
        mountMarks: [],
        targetAnchors: null,
        seatMark,
        seatOutline,
        dots: dotMaterial(ANCHOR_DOT, renderer.getPixelRatio(), true),
        originDot: dotMaterial(ORIGIN_DOT, renderer.getPixelRatio(), false),
        render,
        framed: false,
        snapping: true,
        vertexSnap: false,
        onSnapChange: () => {},
        projectRef,
        packRef,
        rawRef,
        placingAnchorRef,
        onPlaceAnchorRef,
        onCancelAnchorRef,
        placingPartRef,
        onPlacePartRef,
        placeTarget: null,
        placeGhost,
        placeModuleGhost,
        placeMark,
        onTransformRef,
        onTransformManyRef,
        seat: null,
        slide: null,
        selectedIdsRef,
        onHoverRef,
        onSelectRef,
        dragging: false,
      };
      sceneRef.current = state;
      // A fresh scene opens on one view, whatever the last one showed.
      setQuadrant(null);

      // A wheel past the unit and its ground scrolls the page rather than
      // zooming (issue #2328). `state.camera` is read per event because a
      // standard view or a quadrant of the four view layout swaps it.
      const detachWheel = attachWheelRelease(
        canvas.host,
        renderer.domElement,
        () => state.camera,
        (ray) => viewportHit(state, ray),
        () => activeViewBounds(state),
      );

      // `mouseDown` and `mouseUp`, not `dragging-changed`: this version of
      // TransformControls does not dispatch that one, so listening for it left
      // orbit running during a drag, and never wrote the moved transform back.
      // The next edit then resynced the scene from a document that still had
      // every piece at the origin.
      gizmo.addEventListener("mouseDown", () => {
        controls.enabled = false;
        state.dragging = true;
        setHoveredAndNotify(state, null);
        beginDragReadout(state);
        // Built once per drag: the other pieces do not move while one is dragged,
        // so their anchors are fixed for the length of it.
        const pieceId = gizmo.object ? pieceIdOf(gizmo.object) : null;
        if (gizmo.getMode() === "translate" && !state.posing) {
          if (pieceId) setMovingPiece(true);
          showTargetAnchors(
            state,
            packRef.current,
            projectRef.current,
            pieceId,
          );
        }
      });
      gizmo.addEventListener("mouseUp", () => {
        controls.enabled = true;
        state.dragging = false;
        setMovingPiece(false);
        endDragReadout(state);
        showTargetAnchors(state, packRef.current, projectRef.current, null);
        showSeat(state, null);
        const dragged = gizmo.object;
        if (dragged === state.collision) commitCollision(state);
        else if (dragged === state.aimMark) commitAim(state);
        else if (dragged === state.pivotMark) {
          // `commitPivot` does not say the drag is over.
          state.onSnapChange(false);
          commitPivot(state);
        } else if (dragged === groupPivot) commitGroup(state);
        else if (dragged && dragged === handleBox(state))
          commitPieceCollision(state);
        else commitGizmo(state);
        render();
      });

      gizmo.addEventListener("objectChange", () => {
        if (gizmo.object === groupPivot) {
          dragGroup(state);
        } else if (state.posing) {
          snapPoseDrag(state);
          moveDragReadout(state);
        } else {
          followSlideFrame(state);
          forceUniformScale(state);
          applySnap(state);
          settleSlideFrame(state);
          moveDragReadout(state);
        }
        refreshSelectionOutlines(state);
        render();
      });

      let frame = 0;
      if (!reduceMotion) {
        const tick = () => {
          controls.update();
          render();
          frame = requestViewFrame(tick);
        };
        frame = requestViewFrame(tick);
      }

      // Collision-face dragging, click-to-select, click-to-place-anchor and
      // hover: all DOM listeners on the finished canvas rather than anything
      // with its own lifetime, so they live apart from the scene this effect
      // builds. See pointerHandlers.ts for the registration order this
      // depends on.
      syncOrthographicLimits(state);
      const detachPointerHandlers = attachPointerHandlers(state);

      // A thumbnail is the unit alone, drawn from a fixed camera: see
      // thumbnail.ts. The live view is drawn again straight after, before the
      // browser composites anything, so the capture is never seen.
      onReadyRef.current?.((shot) => {
        // Nothing worth photographing yet: a unit with no pieces in it, or one
        // whose textures have not arrived and would draw black.
        // The unit solid, whatever mode the view is in.
        const restoreMode = showSolid(state.groups.values());
        if (!readyToCapture(root)) {
          restoreMode();
          return null;
        }
        // Let through a hold, both the shot and the live view put back after it:
        // a unit is photographed on save, which can come while a game is in
        // front.
        return drawWhileHeld(() => {
          const thumb = captureThumbnail(
            renderer,
            scene,
            root,
            [
              state.hoverOverlay,
              state.anchors,
              ...state.joinMarks,
              ...state.selectOverlays,
            ],
            shot,
          );
          restoreMode();
          render();
          return thumb;
        });
      });

      return {
        render,
        resize: (width, height) => {
          sizeViews(state, width, height);
          // The wide line shader works in screen space, so it has to be told
          // how big the screen is or the box comes out the wrong width.
          pieceEditMaterial.resolution.set(width, height);
        },
        dispose: () => {
          cancelViewFrame(frame);
          detachWheel();
          detachPointerHandlers();
          detachNavigation();
          detachViewPicking();
          controls.removeEventListener("change", onControlsChange);
          controls.dispose();
          gizmo.detach();
          gizmo.getHelper().removeFromParent();
          gizmo.dispose();
          clearAnchors(state);
          clearJoinFaces(state);
          clearMountMarks(state);
          disposeMeasure(state);
          for (const helper of state.selectOutlines) helper.dispose();
          state.targetAnchors?.geometry.dispose();
          state.seatMark.geometry.dispose();
          (state.seatMark.material as THREE.PointsMaterial).dispose();
          state.seatOutline.dispose();
          (state.placeGhost.material as THREE.Material).dispose();
          state.placeMark.geometry.dispose();
          (state.placeMark.material as THREE.PointsMaterial).dispose();
          state.hoverOutline.dispose();
          state.hoverMark.geometry.dispose();
          (state.hoverMark.material as THREE.PointsMaterial).dispose();
          // Not the overlays' geometry: it is always a borrowed reference to a
          // piece's own mesh geometry (or the pack's cache, or the bake), never
          // something these meshes own.
          hoverOverlayMaterial.dispose();
          selectOverlayMaterial.dispose();
          state.dots.dispose();
          state.originDot.dispose();
          disposeBaked(state);
          state.imported?.dispose();
          for (const held of state.lifted.values()) held.dispose();
          // Not `grid`: the ground is laid again whenever it has to reach
          // further, so the one in the scene may not be the one built here.
          disposeGround(state.grid);
          disposeFrontMarker(frontMarker);
          state.sky?.texture.dispose();
          if (state.terrain) disposeTerrain(state.terrain);
          if (state.water) disposeTerrain(state.water);
          if (state.shaped) disposeTerrain(state.shaped);
          // Not `reference`: the figure may have been swapped for a unit read
          // out of an installed game since the scene was built.
          state.disposeReference();
          // Not `standInGroup`, for the same reason: the shape is rebuilt when
          // the unit's size changes, so the one in the scene may not be this.
          state.disposeStandIn();
          drawDrivePath(state, null, null);
          state.effects.dispose();
          state.collision?.geometry.dispose();
          collisionMaterial.dispose();
          // One square shared by all six plates, so it is freed once.
          (collisionHandles.children[0] as THREE.Mesh).geometry.dispose();
          collisionHandleMaterial.dispose();
          collisionHandleHotMaterial.dispose();
          pieceHandleMaterial.dispose();
          pieceHandleHotMaterial.dispose();
          (packHandles.children[0] as THREE.Mesh).geometry.dispose();
          packHandleMaterial.dispose();
          packHandleHotMaterial.dispose();
          packPreview.geometry.dispose();
          packPreviewMaterial.dispose();
          disposePieceCollision(state);
          pieceCollisionMaterial.dispose();
          pieceEditMaterial.dispose();
          state.aimMark.geometry.dispose();
          aimMaterial.dispose();
          state.pivotMark.geometry.dispose();
          pivotMaterial.dispose();
          if (state.weaponReach) disposeWeaponReach(state.weaponReach);
          if (state.jointLimits) disposeJointLimits(state.jointLimits);
          if (state.balance) disposeBalance(state.balance);
          disposePlanted(state);
          if (state.skeleton) disposeSkeleton(state.skeleton);
          if (state.footprint) disposeFootprint(state.footprint);
          if (state.overlap) disposeOverlap(state.overlap);
          disposeDrawLayer(state.draw, state.groups.values());
          sceneRef.current = null;
        },
      };
    },
    [reduceMotion],
  );

  useModelSceneSync(
    sceneRef,
    pack,
    raw,
    project,
    playing || posingOn,
    reduceMotion && !posingOn,
    FOUR_VIEWS_BY_DEFAULT,
  );

  useCollisionAndAimVisibility(sceneRef, {
    project,
    pack,
    raw,
    showCollision,
    editCollision,
    editingVolume,
    editPieceCollisionId,
    showAim,
    showAimPoint,
    selectedIdsRef,
    placingAnchorRef,
  });

  const reaches = useWeaponReach(sceneRef, {
    project,
    pack,
    raw,
    show: showReach,
  });

  useJointLimits(sceneRef, { project, pack, raw, pieceId: soleSelectedId });

  useEffect(() => {
    rememberDrawMode(drawMode);
    const state = sceneRef.current;
    if (!state) return;
    state.draw.mode = drawMode;
    state.render();
  }, [drawMode]);

  // A mode of its own for a quadrant, picked beside its name in four views.
  // The draw mode button and its key set every view, so a change of
  // `drawMode` clears these.
  const [quadDrawModes, setQuadDrawModes] = useState<
    Partial<Record<Quadrant, DrawMode>>
  >({});
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the mode for every view changes
  useEffect(() => {
    setQuadDrawModes({});
  }, [drawMode]);
  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;
    state.quadDraw = quadDrawModes;
    state.render();
  }, [quadDrawModes]);

  useBalance(sceneRef, { result: balance, show: showBalance });

  // Built at the rest pose, and moved onto the pieces by the script playback.
  useSkeleton(sceneRef, {
    project,
    pack,
    raw,
    show: showSkeleton,
  });
  const proportionHandles = useMemo(
    () => (proportions ? proportionHandlesOf(project, proportions.plan) : []),
    [project, proportions],
  );
  useProportionHandles(sceneRef, {
    handles: proportionHandles,
    show:
      proportions !== undefined &&
      showSkeleton &&
      hasSkeleton &&
      !playing &&
      scriptTimeline === null,
    onDrag: (id, value) => proportions?.onDrag(id, value),
    onDragEnd: (id, value) => proportions?.onDragEnd(id, value),
  });
  useFootprint(sceneRef, {
    result: footprint?.result ?? null,
    show: showFootprint,
  });

  useOverlap(sceneRef, { result: overlap, show: showOverlap });

  // Ring mode turns copies round the vertical axis, so only a mirror has a plane.
  const symmetryPlane = symmetryOn && symmetryMode === "mirror";
  useGuides(
    sceneRef,
    { project, pack, show: showGuides, symmetry: symmetryPlane },
    reduceMotion,
  );

  const measure = useMeasure(sceneRef, reduceMotion);
  // Asked for once a drag has begun rather than on every edit, since it bakes
  // the whole unit.
  const dragging = measure.moved !== null;
  const draggedSize = useMemo(
    () =>
      dragging && soleSelectedId
        ? pieceSize(project, pack, raw, soleSelectedId)
        : null,
    [dragging, project, pack, raw, soleSelectedId],
  );

  // Escape stops placing a guide, as it stops placing an anchor.
  useEffect(() => {
    if (!pickingGuide) return;
    const stop = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPickingGuide(null);
    };
    window.addEventListener("keydown", stop);
    return () => window.removeEventListener("keydown", stop);
  }, [pickingGuide]);

  useModelSelection(
    sceneRef,
    selectedIds,
    project,
    placingAnchor || placingPart !== null,
  );

  // The ghost follows the part, the key presses that turn it, and the document
  // it is placed against.
  // biome-ignore lint/correctness/useExhaustiveDependencies: placingPart and project are what the ghost is redrawn for; showPlaceGhost reads them from the scene's refs
  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;
    if (placingPart) showPlaceGhost(state);
    else clearPlaceGhost(state);
    state.render();
  }, [placingPart, project]);

  // The catalogue's drag reads the scene through this, so it is only there
  // while the scene is.
  useEffect(() => {
    if (!dragView) return;
    dragView.current = {
      aim: (x, y, drag) => {
        const state = sceneRef.current;
        if (state) aimDrag(state, x, y, drag);
      },
      resolve: (x, y, drag) => {
        const state = sceneRef.current;
        return state ? dropAt(state, x, y, drag) : null;
      },
      clear: () => {
        const state = sceneRef.current;
        if (state) clearPlaceGhost(state);
      },
    };
    return () => {
      dragView.current = null;
    };
  }, [dragView]);

  useModelHover(sceneRef, hover, project);

  useModelAnchors(
    sceneRef,
    pack,
    project,
    soleSelectedId,
    playing || posingOn,
    showFreeFaces,
    snapAnchorsShown(snapEnabled, movingPiece),
  );

  useGizmoMode(
    sceneRef,
    mode,
    editingVolume,
    showAimPoint,
    uniformScale,
    posingOn,
    pivotPieceId !== null,
  );
  const otherClicks = {
    measuring: measure.active,
    stopMeasuring: () => measure.setActive(false),
    pickingGuide: pickingGuide !== null,
    stopPickingGuide: () => setPickingGuide(null),
  };
  usePivotTool(sceneRef, reduceMotion, {
    pieceId: pivotPieceId,
    project,
    onStop: () => pivotTool?.onStop(),
    ...otherClicks,
  });
  useSplitTool(
    sceneRef,
    reduceMotion,
    splitTool,
    project,
    selectedIds,
    otherClicks,
  );
  usePoseMode(
    sceneRef,
    posingOn,
    poseOffsets,
    project,
    packRef,
    rawRef,
    projectRef,
  );

  const drivePathPoints = standIn.drive?.path ?? null;
  const driveFrames = standIn.drive?.frames;
  const driveReach = useMemo(
    () =>
      drivePathPoints && driveFrames
        ? driveReachOf(drivePathPoints, driveFrames)
        : 0,
    [drivePathPoints, driveFrames],
  );
  useModelEnvironment(sceneRef, {
    showGrid,
    showReference,
    gameReference,
    unitWidth: project.skeleton?.target
      ? project.skeleton.target.footprint.x * ELMOS_PER_FOOTPRINT
      : 0,
    backdrop,
    ground: ground.choice.id,
    shape: ground.shape,
    driveReach,
    up: ground.up,
    previewing: playing || scriptTimeline !== null,
  });

  useStandInSize(sceneRef, project, pack, raw, standIn.track?.size);
  // The path a drive follows, on whatever ground the view draws.
  // Dots only on points the game maker put down.
  const ownPath = standIn.drive?.onPick !== undefined;
  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;
    drawDrivePath(state, drivePathPoints, ground.shape, ownPath);
    state.render();
  }, [drivePathPoints, ground.shape, ownPath]);
  useStandInHold(sceneRef, standIn);
  useEffectsAtlas(sceneRef, effectsAtlas, reduceMotion);

  // The toggle only ever hides the stand-in mesh itself: the track and nano
  // it carries go on to script frame stepping unchanged, so the spray keeps
  // aiming at it while it is out of sight.
  const standInPlacement = useMemo(
    () => standInFor(standIn, showStandIn),
    [standIn, showStandIn],
  );

  useScriptFrameStepping(sceneRef, {
    playing,
    reduceMotion,
    scriptPaused,
    scriptTimeline,
    scriptFrame,
    standIn: standInPlacement,
    showEffects,
    follow: followDrive,
    packRef,
    rawRef,
    projectRef,
    scriptTimelineRef,
    scriptPausedRef,
    scriptFrameRef,
    onScriptFrameRef,
    placingAnchorRef,
  });

  useModelShortcuts(sceneRef, {
    selectedIdsRef,
    setSnapped,
    setSnappedTo,
    setVertexOf,
    setSteppedBy,
    setSlidBy,
    setMode,
    setShortcutsOpen,
    setDrawMode,
    toggleSkeleton: () => setSkeletonChoice(!showSkeleton),
    snapEnabled,
    toggleSnapping: () => setSnapEnabled(!snapEnabled),
    toggleFourViews,
  });

  // One view takes bands along the top, the bottom and the left once the
  // chrome no longer fits over it (#5414), which the tool rail says: it gets
  // what the chrome above and below leave, and scrolls when that is not
  // enough. The bands are measured from the chrome as drawn, again whenever
  // any of it changes size, so a toolbar that wraps grows the top band.
  //
  // Four views took the same bands once (#5410). They fill the viewport now,
  // with the chrome over them, so their quadrants are told there are none.
  //
  // In bands the unit card is one line, so the chrome is shorter and the rail
  // has more room than it would over the view. Reading the rail there would
  // say it fits, which takes the bands away, which says it does not. So while
  // in bands this lays the chrome out over the view first, reads the rail
  // there, and lays out the answer. Both layouts are made before the browser
  // paints, so only the answer is seen.
  useLayoutEffect(() => {
    const wrapper = wrapperRef.current;
    const views = viewsRef.current;
    const rail = railRef.current;
    const bottom = bottomRef.current;
    if (!wrapper || !views || !rail || !bottom) return;
    const checkRail = () =>
      // A pixel of slack, as `chromeFits` allows.
      setRailMore(rail.scrollTop + rail.clientHeight < rail.scrollHeight - 1);
    const measure = () => {
      // Four views are never banded, so there is nothing to ask of the rail:
      // it scrolls when it does not fit.
      if (!fourViews) {
        if (crowdedRef.current) flushSync(() => setCrowded(false));
        if (!chromeFits(rail)) flushSync(() => setCrowded(true));
      }
      const next = fourViews
        ? NO_BANDS
        : bandsFrom(
            wrapper.getBoundingClientRect(),
            views.getBoundingClientRect(),
            rail.getBoundingClientRect(),
          );
      setBands((was) =>
        was.top === next.top &&
        was.bottom === next.bottom &&
        was.left === next.left
          ? was
          : next,
      );
      checkRail();
      const state = sceneRef.current;
      if (!state || !fourViews) return;
      setViewBands(state, next);
      state.render();
    };
    const observer = new ResizeObserver(measure);
    const content = rail.firstElementChild;
    for (const element of [wrapper, views, rail, bottom, content]) {
      if (element) observer.observe(element);
    }
    rail.addEventListener("scroll", checkRail, { passive: true });
    return () => {
      observer.disconnect();
      rail.removeEventListener("scroll", checkRail);
    };
  }, [fourViews]);

  const { t } = useLingui();
  // Re-render when a shortcut is rebound, so its tooltip keeps up.
  useShortcutOverrides();
  const measureKey = shortcutLabel("measure");

  // Top right, under the unit's chrome toolbar when the chrome is over one
  // view. In bands, or with no chrome, it is the top right of the view, and in
  // four views the top right of the perspective quadrant.
  const cornerInChrome = Boolean(chrome) && !banded && !fourViews;
  const corner = (
    <AxisCompass
      compassRef={compassRef}
      view={activeView}
      onView={(id) => {
        const state = sceneRef.current;
        if (state) showView(state, id, selectedIdsRef.current);
      }}
      onResetView={resetView}
      onOrbit={(dx, dy) => {
        const state = sceneRef.current;
        if (state) orbitBy(state, dx, dy, COMPASS_SIZE);
      }}
    />
  );

  // What the line at the foot of the view says about the gesture in progress.
  function hintText(): string {
    if (vertexOf !== null) return vertexSnapHint(vertexOf);
    if (measure.active) {
      const stopKey = shortcutLabel("measure-stop");
      return t`Click two points to measure, or drag an end to move it. ${stopKey} to leave`;
    }
    if (pickingGuide) {
      const axisName = pickingGuide.axis.toUpperCase();
      return pickingGuide.kind === "line"
        ? t`Click the model to put a ${axisName} line there. Escape to stop`
        : t`Click the model to put a ${axisName} plane there. Escape to stop`;
    }
    if (pivotPieceId !== null) {
      return t`Drag the point, or click the piece to put it on a vertex. Escape to stop`;
    }
    if (splitTool) return t`Click a group to pick it. Escape to stop`;
    if (placingAnchor) return placeConnectorHint();
    if (placingPart) {
      const faceKey = shortcutLabel("place-face");
      const twistKey = shortcutLabel("place-twist");
      if (!("module" in placingPart)) {
        return t`Click a face to place the part. ${faceKey} next face, ${twistKey} twist, Escape to stop`;
      }
      return placingPart.module.mount
        ? t`Click a face to place the compound part. ${faceKey} next face, ${twistKey} twist, Escape to stop`
        : t`Click a face to place the compound part, which has no mount so joins by its first piece. ${faceKey} next face, ${twistKey} twist, Escape to stop`;
    }
    if (resizeNote !== null) return resizeNote;
    if (snapped) {
      return snappedTo
        ? t`Snapped to "${snappedTo}". Hold Alt to place freely`
        : t`Snapped. Hold Alt to place freely`;
    }
    if (slidBy !== null) {
      return t`Sliding on the face, offset ${slidBy}, in steps of ${steppedBy}. Hold Alt to place freely and detach`;
    }
    if (steppedBy !== null) {
      return t`Moving in steps of ${steppedBy}. Hold Alt to place freely`;
    }
    return t`Hold Alt to place freely`;
  }

  // Whether the selected piece carries anchors of its own, which decides what
  // the key at the bottom of the view has to name.
  const ownAnchors = soleSelectedId
    ? (pieceById(project, soleSelectedId)?.customAnchors?.length ?? 0)
    : 0;

  return (
    // Darker than the page behind it, so the unit reads as being in its own
    // space and pale parts have something to sit against. A translucent tint
    // rather than a fixed colour, so it deepens whatever the theme is.
    <div ref={wrapperRef} className="relative h-full w-full bg-black/30">
      {/* The whole viewport, except in one view that the chrome is too big to
          sit over (#5414): that view is drawn in what the bands leave. */}
      <div
        ref={containerRef}
        className={`absolute inset-0 ${placingAnchor || placingPart || pickingGuide || measure.active || pivotPieceId !== null || splitTool ? "cursor-crosshair" : ""}`}
        style={
          crowded && !fourViews
            ? { top: bands.top, bottom: bands.bottom, left: bands.left }
            : undefined
        }
      />
      {quadrant && (
        <QuadrantFrames
          active={quadrant}
          bands={bands}
          onMaximise={(id) => {
            const state = sceneRef.current;
            if (!state) return;
            maximiseQuadrant(state, id);
            state.render();
          }}
          drawModes={{
            top: quadDrawModes.top ?? drawMode,
            front: quadDrawModes.front ?? drawMode,
            side: quadDrawModes.side ?? drawMode,
            perspective: quadDrawModes.perspective ?? drawMode,
          }}
          onDrawMode={(id, mode) =>
            setQuadDrawModes((was) => ({ ...was, [id]: mode }))
          }
        />
      )}
      {crowded && !fourViews ? <ChromeBands bands={bands} /> : null}

      {/* One column rather than four overlays pinned to the same box. The
          chrome, the rail, the key and the view's own controls share this
          height instead of each assuming the others are elsewhere. A view too
          short to hold them all takes bands for them rather than have them
          cover the model (#5414), and the rail scrolls for as long as it is
          still too tall.

          Clicks fall through to the model except on the controls themselves,
          which take `pointer-events-auto` back one at a time. */}
      <div className="pointer-events-none absolute inset-3 z-10 flex flex-col gap-3">
        {chrome?.(banded, cornerInChrome ? corner : null)}
        {/* In four views, the top right of the perspective quadrant, the
            view the compass turns. The quadrants fill the viewport, so that
            is halfway down it. */}
        {fourViews ? (
          <div className="absolute top-1/2 right-0 z-10 mt-3">{corner}</div>
        ) : null}

        {/* `m-auto` on the inner column rather than `justify-center` on the
            scrollport: centring a flex container that way clips content off
            both ends once it overflows, since a plain `center` does not yield
            to the scrollport the way auto margins do.

            `pr-2` gives the scrollbar a lane of its own. macOS draws an
            overlay scrollbar, which sits over whatever is under it, and
            `scrollbar-gutter: stable` reserves nothing for one: the spec only
            has it hold room for a classic scrollbar. Padding is what works on
            both. */}
        <div ref={viewsRef} className="relative flex min-h-0 flex-1 flex-col">
          {/* One view in bands or with no chrome. Otherwise it is in the
              chrome, or in four views in the perspective quadrant. */}
          {!cornerInChrome && !fourViews ? (
            <div className="absolute top-0 right-0 z-10">{corner}</div>
          ) : null}
          <TooltipProvider delayDuration={300}>
            <div
              ref={railRef}
              // Fades out at the foot while there are tools below, since a
              // macOS scrollbar stays hidden until it is used and a rail that
              // just stops looks like all there is (#5414).
              data-more-below={railMore || undefined}
              className="pointer-events-auto flex min-h-0 flex-1 flex-col self-start overflow-y-auto pr-2 data-more-below:[mask-image:linear-gradient(to_bottom,#000_calc(100%-2.5rem),transparent)]"
            >
              <div className="m-auto flex flex-col gap-2">
                <ButtonGroup orientation="vertical">
                  {MODES.map(({ id, label: modeLabel, key, Icon }) => {
                    const label = modeLabel();
                    // A collision volume is measured along the model's own axes and
                    // has nothing to turn, so the handles for it are move and scale.
                    // The aim point is a point: move is all it has.
                    const moveOnly = showAimPoint || pivotPieceId !== null;
                    const off = moveOnly
                      ? id !== "translate"
                      : editingVolume && id === "rotate";
                    return (
                      <Tooltip key={id}>
                        <TooltipTrigger asChild>
                          <TipButton
                            size="icon"
                            variant={
                              mode === id && !off ? "default" : "outline"
                            }
                            onClick={() => setMode(id)}
                            disabled={off}
                            aria-label={label}
                            aria-pressed={mode === id && !off}
                          >
                            <Icon className="size-4" />
                          </TipButton>
                        </TooltipTrigger>
                        <TooltipContent side="right">
                          {!off || pivotPieceId !== null
                            ? t`${label} (${key})`
                            : showAimPoint
                              ? t`An aim point is one point, so it only moves`
                              : t`A collision volume has no rotation`}
                        </TooltipContent>
                      </Tooltip>
                    );
                  })}
                </ButtonGroup>

                {/* A tool you are in, like the modes above, but one that puts
                    the handles away rather than being a kind of handle. */}
                <ButtonGroup orientation="vertical">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        size="icon"
                        variant={measure.active ? "default" : "outline"}
                        onClick={() => measure.setActive(!measure.active)}
                        aria-pressed={measure.active}
                        aria-label={t`Measure`}
                      >
                        <RulerDimensionLine className="size-4" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="right">
                      {measure.active
                        ? t`Leave the measure tool (${measureKey})`
                        : t`Measure between two points (${measureKey})`}
                    </TooltipContent>
                  </Tooltip>
                </ButtonGroup>

                {/* A group of its own. The groups above are tools you are in,
              this is a thing you do once. */}
                {onGround ? (
                  <ButtonGroup orientation="vertical">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <TipButton
                          size="icon"
                          variant="outline"
                          onClick={onGround}
                          disabled={!canGround}
                          aria-label={t`Sit the unit on the ground`}
                        >
                          <ArrowDownToLine className="size-4" />
                        </TipButton>
                      </TooltipTrigger>
                      <TooltipContent side="right">
                        {canGround
                          ? t`Sit on the ground`
                          : t`Sit on the ground: the unit is already on it`}
                      </TooltipContent>
                    </Tooltip>
                  </ButtonGroup>
                ) : null}

                {/* A third group: what you do to the selected piece, rather than a
              mode or a one-off on the whole unit. */}
                <ButtonGroup orientation="vertical">
                  {/* Held on rather than pressed once, so it reads as a state the
                  builder is in: everything placed while it is lit comes in
                  pairs. */}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        size="icon"
                        variant={symmetryOn ? "default" : "outline"}
                        onClick={() => onSymmetryChange(!symmetryOn)}
                        aria-pressed={symmetryOn}
                        aria-label={t`Symmetry`}
                      >
                        <FlipHorizontal2 className="size-4" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="right">
                      <Trans>
                        Symmetry: a new piece gets a twin or a ring of copies,
                        which follow it (M)
                      </Trans>
                    </TooltipContent>
                  </Tooltip>
                  <SymmetryPopover
                    mode={symmetryMode}
                    onModeChange={onSymmetryModeChange}
                    count={symmetryCount}
                    onCountChange={onSymmetryCountChange}
                  />
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <TipButton
                        size="icon"
                        variant="outline"
                        onClick={onDuplicate}
                        disabled={!canDuplicate}
                        aria-label={t`Duplicate the selection`}
                      >
                        <Copy className="size-4" />
                      </TipButton>
                    </TooltipTrigger>
                    <TooltipContent side="right">
                      <Trans>Duplicate (Cmd D)</Trans>
                    </TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        size="icon"
                        variant="outline"
                        onClick={onPaste}
                        aria-label={t`Paste`}
                      >
                        <ClipboardPaste className="size-4" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="right">
                      <Trans>Paste (Cmd V)</Trans>
                    </TooltipContent>
                  </Tooltip>
                  {onSaveAsCompound ? (
                    <SaveCompoundPopover
                      disabled={!canSaveAsCompound}
                      options={compoundMounts ?? (() => null)}
                      onSave={onSaveAsCompound}
                    />
                  ) : null}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <TipButton
                        size="icon"
                        variant="outline"
                        onClick={onDelete}
                        disabled={!canDelete}
                        aria-label={t`Delete the selection`}
                      >
                        <Trash2 className="size-4" />
                      </TipButton>
                    </TooltipTrigger>
                    <TooltipContent side="right">
                      <Trans>Delete (Backspace)</Trans>
                    </TooltipContent>
                  </Tooltip>
                </ButtonGroup>
              </div>
            </div>
          </TooltipProvider>
        </div>

        {/* What sits below the view, in one block so four views can tell when
            the bottom band changes height.

            The key on the left, the camera and scene controls on the right,
            in one row. Side by side rather than each pinned to its own
            corner, so a long key runs out of room before it runs under the
            buttons. Stacked within their group, so the compass keeps the
            corner and the buttons do not push it inward. */}
        <div ref={bottomRef} className="relative flex flex-col gap-3">
          {/* Over the view, just above this block, rather than in it. In four
              views this block's height is the bottom band, so a readout in it
              shrank all four views for as long as a drag lasted. */}
          <div className="absolute bottom-full left-0 mb-3 flex flex-col items-start gap-2">
            {measure.active || measure.measurements.length > 0 ? (
              <LiveMeasureReadout
                store={measure.lines}
                step={partUnit(pack)}
                onClear={measure.clear}
              />
            ) : null}
            {measure.moved ? (
              <DragReadout
                moved={measure.moved}
                size={draggedSize}
                step={partUnit(pack)}
              />
            ) : null}
          </div>

          {/* In one view in bands the buttons drop to a row of their own when
              the key would otherwise be squeezed into a narrow column
              (#5414). Over the view they stay beside it, as they were. */}
          <div
            className={cn(
              "flex items-end justify-between gap-3",
              crowded && !fourViews && "flex-wrap [&>:last-child]:ml-auto",
            )}
          >
            <ViewKey
              fourViews={fourViews}
              pieceDots={
                soleSelectedId && !playing
                  ? ownAnchors > 0
                    ? "anchors"
                    : "box"
                  : null
              }
              collision={
                showCollision || editingVolume
                  ? {
                      pieceBoxes: Boolean(
                        project.pieceCollision ||
                          project.pieceSelection ||
                          editPieceCollisionId,
                      ),
                    }
                  : null
              }
              aimPoint={showAim || showAimPoint}
              guides={
                showGuides &&
                Boolean(
                  symmetryPlane ||
                    (project.guides ?? []).some((g) => !g.hidden),
                )
              }
              balance={
                balance && (showBalance || balance.status === "outside")
                  ? balance
                  : null
              }
              overlap={overlap && showOverlap ? overlap : null}
              reaches={showReach ? reaches : []}
              hint={hintText()}
            />

            <ViewportBar
              fourViews={{
                on: quadrant !== null,
                onChange: () => toggleFourViews(),
              }}
              problems={
                problems ? (
                  <ProblemsButton
                    problems={problems.items}
                    statuses={problems.statuses}
                    onSelect={(found) => {
                      problems.onSelect(found.pieceIds);
                      const state = sceneRef.current;
                      if (state) focusSelection(state, found.pieceIds);
                    }}
                  />
                ) : null
              }
              grid={{ on: showGrid, onChange: setShowGrid }}
              snapping={{ on: snapEnabled, onChange: setSnapEnabled }}
              drawMode={drawMode}
              onDrawModeChange={setDrawMode}
              collision={{ on: showCollision, onChange: setShowCollision }}
              skeleton={{ on: showSkeleton, onChange: setSkeletonChoice }}
              balance={{ on: showBalance, onChange: setShowBalance }}
              overlap={{ on: showOverlap, onChange: setShowOverlap }}
              footprint={
                footprint
                  ? {
                      on: showFootprint,
                      onChange: setShowFootprint,
                      leaveOut: footprint.leaveOut,
                      onLeaveOutChange: footprint.onLeaveOutChange,
                    }
                  : undefined
              }
              aim={{ on: showAim, onChange: setShowAim }}
              reach={
                reaches.length > 0
                  ? { on: showReach, onChange: setShowReach }
                  : undefined
              }
              poses={posing?.control}
              guides={
                guides ? (
                  <GuidesPopover
                    guides={project.guides ?? []}
                    onEdit={(edit) => {
                      // A guide added while they are hidden would be invisible.
                      setShowGuides(true);
                      guides.onEdit(edit);
                    }}
                    picking={pickingGuide}
                    onPick={setPickingGuide}
                    symmetryPlane={symmetryPlane}
                  />
                ) : null
              }
              guideVisibility={
                guides && ((project.guides ?? []).length > 0 || symmetryPlane)
                  ? { on: showGuides, onChange: setShowGuides }
                  : undefined
              }
              environment={
                <EnvironmentPicker
                  backdrop={backdrop}
                  onBackdrop={setBackdrop}
                  ground={ground.choice}
                  onGround={ground.onChange}
                  shape={ground.shape}
                  movement={project.movement}
                />
              }
              reference={
                <ReferencePicker
                  unit={{ project, pack, raw }}
                  show={showReference}
                  onShowChange={setShowReference}
                  onUnit={onReferenceUnit}
                  onReference={(choice) => {
                    setGameReference(choice);
                    // Picking a unit and having nothing appear reads as a broken
                    // picker, so choosing one turns the figure on.
                    if (choice) setShowReference(true);
                  }}
                />
              }
              standIn={
                hasStandIn
                  ? { on: showStandIn, onChange: setShowStandIn }
                  : undefined
              }
              followDrive={
                standIn.drive
                  ? { on: followDrive, onChange: setFollowDrive }
                  : undefined
              }
              effects={
                hasEffects
                  ? { on: showEffects, onChange: setShowEffects }
                  : undefined
              }
              onShortcuts={() => setShortcutsOpen(true)}
            />
          </div>
        </div>
      </div>

      <ShortcutSheet open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </div>
  );
}

/**
 * Rebuild the stand-in when the unit it stands beside changes size.
 *
 * Its radius comes from the unit's own bounding box, so a unit growing from one
 * part to fifty would otherwise keep a stand-in sized for the first part.
 * Rebuilt rather than scaled, because its panel texture is projected in elmos
 * and a scaled shape would stretch them.
 */
function useStandInSize(
  sceneRef: RefObject<SceneState | null>,
  project: LegoProject,
  pack: LoadedPack,
  raw: RawGeometry | null,
  size: number | undefined,
) {
  // Memoised: measuring the unit bakes every piece, and the answer only moves
  // when the unit or the scenario's own size does.
  const radius = useMemo(
    () => standInRadius(unitBounds(project, pack, raw), size),
    [project, pack, raw, size],
  );
  useEffect(() => {
    const state = sceneRef.current;
    if (!state || state.standInRadius === radius) return;
    const wasVisible = state.standIn.visible;
    const at = state.standIn.position.clone();
    const facing = state.standIn.rotation.y;
    state.scene.remove(state.standIn);
    state.disposeStandIn();

    const group = buildStandIn(radius);
    group.position.copy(at);
    group.rotation.set(0, facing, 0);
    group.visible = wasVisible;
    state.standIn = group;
    state.disposeStandIn = () => disposeStandIn(group);
    state.standInRadius = radius;
    state.scene.add(group);
    state.render();
  }, [sceneRef, radius]);
}

/** Hands the effects layer whichever bitmaps the unit's game has, so its
 *  sprites draw with them instead of the plain round fallback.
 *
 *  `reduceMotion` is only in the dependency list to pick up the fresh effects
 *  layer `useCanvas3D` builds when it changes: that hook is declared earlier
 *  in the component, so its effect rebuilds the scene before this one runs on
 *  the same commit, and without `reduceMotion` here this effect has nothing
 *  else telling it to reapply the atlas to the new layer. */
function useEffectsAtlas(
  sceneRef: RefObject<SceneState | null>,
  atlas: EffectsAtlas | null | undefined,
  reduceMotion: boolean,
) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: reduceMotion is the retrigger for the fresh effects layer useCanvas3D just built, not read in the body.
  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;
    state.effects.setAtlas(atlas ?? null);
    state.render();
  }, [sceneRef, atlas, reduceMotion]);
}
