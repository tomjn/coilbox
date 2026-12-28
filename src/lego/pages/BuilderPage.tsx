import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn, Input, useHideSidebar } from "@picoframe/frame";
import {
  Bone,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Crosshair,
  Dices,
  FileUp,
  FlipHorizontal2,
  FlipVertical2,
  ImageIcon,
  Maximize2,
  Minimize2,
  Palette,
  PanelRightClose,
  PanelRightOpen,
  PersonStanding,
  Plus,
  Redo,
  Rocket,
  Save,
  Sparkles,
  Undo,
  Upload,
  Wrench,
  X,
} from "lucide-react";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { HelpPopover } from "@/components/HelpPopover";
import { TipButton } from "@/components/TipButton";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { describeError } from "@/i18n/uiError";
import { notify } from "@/notify/notify";
import { actionProblems } from "../actions";
import { addShape, newShape } from "../addShape";
import { aimPoint } from "../aimPoint";
import { type ArrangeAction, arrange } from "../align";
import { addAnchor, removeAnchor, updateAnchor } from "../anchors";
import {
  BREAK_APART,
  pickerRoles,
  presetById,
  restAngleWarnings,
} from "../animPresets";
import { unitAtlas } from "../atlas";
import { balanceProblem, checkBalance } from "../balance";
import { releaseSkeleton } from "../bodyPlans";
import { budgetProblem, budgetStanding, unitCost } from "../budget";
import { addBuildArm, builderKind, pickArmParts } from "../buildArm";
import { pictureIsStale } from "../buildPicture";
import { changeCompound } from "../changeCompound";
import {
  parseClipboardPiece,
  pastedForUnit,
  serializeClipboardPiece,
} from "../clipboard";
import { reanchorCollisionVolume } from "../collisionVolume";
import { describePresets, selectionAsCompound } from "../compounds";
import {
  describeJoin,
  disconnectPiece,
  faceName,
  type JoinSummary,
  pieceConnectors,
  pieceOwnBox,
  same,
  setJoinBreak,
  setJoinPlace,
} from "../connectors";
import { planById } from "../describedPlan";
import {
  DEFAULT_GROUND,
  footprintWidth,
  type GroundChoice,
  groundShape,
  unitUp,
} from "../environment";
import { fitPlan } from "../fitPlan";
import { checkFootprint, footprintProblems } from "../footprint";
import { useGeneratorStyles } from "../generatorStyles";
import {
  applyGroupTransform,
  type PieceTransform,
  transformRoots,
} from "../groupTransform";
import { importScript, importSummary } from "../importScript";
import { inferRoles, type RoleFindings } from "../inferRoles";
import { useInventoryView } from "../inventory";
import { withLimits } from "../jointLimits";
import {
  addMeshes,
  clearUnusedMeshes,
  liftIntoUnit,
  pasteIntoUnit,
  saveModuleMeshes,
} from "../liftIntoUnit";
import {
  holdsMeshes,
  liftCredit,
  liftedModuleRefusal,
  openedFrom,
  withMeshBoxes,
  withOwnTextures,
} from "../liftPiece";
import {
  adoptLoadoutFile,
  recordLoadoutExport,
  setLoadoutUnitName,
} from "../loadouts";
import { fitToSteps } from "../measure";
import { mergePieces } from "../mergePieces";
import { canFixMesh, DEFAULT_SMOOTHING_ANGLE_DEG } from "../meshFix";
import { cutGroups, meshGroups } from "../meshGroups";
import {
  canMirror,
  mirrorCopy,
  mirrorPiece,
  unpairPiece,
  withoutDanglingTwins,
} from "../mirror";
import {
  descendantIds,
  isEffectivelyHidden,
  type LegoCompiledScript,
  type LegoImported,
  type LegoMount,
  type LegoPiece,
  type LegoProject,
  type LegoUnitGame,
  normalisePieceName,
  pieceById,
  pieceKind,
  projectProblems,
  type SkeletonTarget,
  type StaleExport,
  uniquePieceName,
} from "../model";
import { swapCandidates, withLabels } from "../moduleFilter";
import {
  defaultMount,
  moduleConnectors,
  placeModule,
  placeModuleAt,
} from "../moduleMount";
import {
  type ModuleUpdate,
  markModuleCurrent,
  moduleUpdates,
  type UntrackedModule,
} from "../moduleUpdates";
import {
  markMountPoint,
  mountPartRefusal,
  mountRefusal,
  seatRefusal,
  unmarkMountPoint,
  updateMountPoint,
} from "../mountPoints";
import { movementProblems } from "../movement";
import { checkOverlap, overlapProblems } from "../overlap";
import {
  type LegoPartInfo,
  type LoadedPack,
  loadPack,
  partUnit,
  projectPackProblems,
} from "../pack";
import {
  clampAsideWidth,
  clampDetailsHeight,
  DETAILS_HEIGHT,
  MIN_ASIDE_WIDTH,
  MIN_DETAILS_HEIGHT,
  maxAsideWidth,
  maxDetailsHeight,
  usePanelHeight,
  usePanelOpen,
  usePanelWidth,
} from "../panels";
import { attachToBone } from "../partOnBone";
import { buildPieceCollisionScript } from "../pieceCollisionScript";
import { pivotMenu, pivotPartners, setPivots } from "../pivot";
import { attachToFreeFace, type FaceTarget, placePart } from "../placePart";
import {
  deletePose,
  duplicatePose,
  emptyDraft,
  offsetsOf,
  overwritePose,
  type PoseOffsets,
  reduceDraft,
  renamePose,
  savePose,
} from "../pose";
import { type Problem, type ProblemSource, problem } from "../problems";
import {
  deleteCompound,
  documentsBeingSaved,
  saveCompound,
  useLegoCompounds,
  useLegoProjects,
  useModules,
} from "../projects";
import { type PlanProposal, proposePlan } from "../proposePlan";
import { rawGeometryProblems } from "../rawGeometry";
import { parentOptions, reparentPiece } from "../reparent";
import { repeatableIds } from "../repeatableIds";
import {
  editedPieces,
  keptByItself,
  keptPieces,
  rerollUnit,
  setPartLocked,
} from "../reroll";
import { rerolledSeed, rerollPart, rerollRefusal } from "../rerollPart";
import { type Axis, resizePackBlock } from "../resizePackBlock";
import { resizeShapeFace } from "../resizeShape";
import { unringPiece } from "../ring";
import { ringMembers } from "../ringSet";
import { bakedPieces, sitOnGround, unitBounds } from "../s3oBuild";
import type {
  NanoStyle,
  ScriptTimeline,
  StandInTrack,
} from "../scriptPlayback";
import { dragPiece, freeMoved, type Seat, typedJoinedTransform } from "../seat";
import { isKnownShapeKind, type LegoShape, type ShapeKind } from "../shapes";
import { useShortcutOverrides } from "../shortcutOverridesStore";
import { isShortcut, shortcutLabel } from "../shortcuts";
import { skeletonProblems } from "../skeletonChecks";
import { applyProportions, resetToPlan } from "../skeletonEdit";
import { applyTarget } from "../skeletonSize";
import type { Vec3 } from "../snapping";
import { splitPiece } from "../splitPiece";
import { starterModules } from "../starterModules";
import {
  refusalMessage,
  type StyleRefusal,
  styleFromUnit,
  styleRefusal,
} from "../styleFromUnit";
import { swapModule, swapRefusal } from "../swapModule";
import { swapPart } from "../swapPart";
import { pruneTextures } from "../textureStore";
import { upgradeChainProblems } from "../upgradeChain";
import { useEditShortcuts } from "../useEditShortcuts";
import { useLegoDocument } from "../useLegoDocument";
import { useModuleFiles } from "../useModuleFiles";
import { useShareModule } from "../useModuleShare";
import { useRawGeometry } from "../useRawGeometry";
import { useSymmetry } from "../useSymmetry";
import { addWeaponModule, pickWeaponParts } from "../weaponModule";
import { setPieceRole, setPieceShape, wheelAxleProblems } from "../wheelAxle";
import { AimPointPanel } from "./components/AimPointPanel";
import { AnchorList } from "./components/AnchorList";
import {
  ACTIONS_SECTION_ID,
  AnimationPanel,
} from "./components/AnimationPanel";
import { AtlasPicker } from "./components/AtlasPicker";
import { BuildPictureDrawer } from "./components/BuildPictureDrawer";
import { CollisionPanel } from "./components/CollisionPanel";
import {
  type DropTarget,
  groundParentId,
  placingAfterDrag,
} from "./components/dragToPlace";
import { ExportDrawer } from "./components/ExportDrawer";
import { FitPlanDrawer } from "./components/FitPlanDrawer";
import { GamePanel } from "./components/GamePanel";
import { GameUnitBrowser } from "./components/GameUnitBrowser";
import { createHoverStore } from "./components/hoverStore";
import { ImportDrawer } from "./components/ImportDrawer";
import { InventoryFilters, InventoryGrids } from "./components/Inventory";
import { JoinedTo } from "./components/JoinedTo";
import { JointLimitFields } from "./components/JointLimitFields";
import { LoadoutPicker } from "./components/LoadoutPicker";
import { PieceSize } from "./components/MeasureReadout";
import { ModelViewport } from "./components/ModelViewport";
import { ModuleUpdateBanner } from "./components/ModuleUpdateBanner";
import { MountPointList } from "./components/MountPointList";
import { NameInput } from "./components/NameInput";
import { collisionHandlePieceId } from "./components/PieceCollisionFields";
import { PieceTree } from "./components/PieceTree";
import { PosesPopover } from "./components/PosesPopover";
import { ProblemErrors } from "./components/ProblemErrors";
import type { CheckStatus } from "./components/ProblemsButton";
import { ProportionsPanel } from "./components/ProportionsPanel";
import type { DragSubject, DragView, Placing } from "./components/placeByFace";
import type { ReferenceUnit } from "./components/ReferencePicker";
import type {
  ModuleLabels,
  MountOptions,
} from "./components/SaveCompoundPopover";
import { SaveModelPopover } from "./components/SaveModelPopover";
import { ScriptTab } from "./components/ScriptTab";
import { SetPanel } from "./components/SetPanel";
import { ShapeFields } from "./components/ShapeFields";
import { SmoothingAngleField } from "./components/SmoothingAngleField";
import { SplitPiece } from "./components/SplitPiece";
import { StripResizer } from "./components/StripResizer";
import { SwapModuleDrawer } from "./components/SwapModuleDrawer";
import { SwapPartDrawer } from "./components/SwapPartDrawer";
import { TestDrawer } from "./components/TestDrawer";
import { TextureBuilderPanel } from "./components/TextureBuilderPanel";
import { TextureView } from "./components/TextureView";
import type { TileDrag } from "./components/TileGrid";
import { TimelineTab } from "./components/TimelineTab";
import { TransformFields } from "./components/TransformFields";
import { TurningPoint } from "./components/TurningPoint";
import { UnitCard } from "./components/UnitCard";
import { UnitGamePicker } from "./components/UnitGamePicker";
import { useBuiltUnitDef } from "./components/useBuiltUnitDef";
import { useEffectBitmaps } from "./components/useEffectBitmaps";
import { useMoreBelow } from "./components/useMoreBelow";
import { useScrollTopOnChange } from "./components/useScrollTopOnChange";
import { VariantMenu } from "./components/VariantMenu";
import { openNewProject } from "./openNewProject";

/** Radix needs a non-empty value, so "no role" gets one of its own. */
const NO_ROLE = "none";

/** No group picked with the split tool. */
const NO_GROUPS: ReadonlySet<number> = new Set();

/** Makes a generator style from the unit. Disabled, with the reason as its
 *  tooltip, on a unit it cannot be made from. */
function StyleButton({
  refusal,
  onCreate,
}: {
  refusal: StyleRefusal | null;
  onCreate: () => void;
}) {
  const { t } = useLingui();
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          <TipButton
            size="sm"
            variant="ghost"
            className="ml-auto"
            onClick={onCreate}
            disabled={refusal !== null}
            aria-label={t`Create a style from this unit`}
          >
            <Palette size={14} />
          </TipButton>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {refusal
            ? refusalMessage(refusal)
            : t`Create a generator style from this unit's colours, shapes, proportions and number of parts`}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * Assemble one unit.
 *
 * The layout. The document itself, its history, its selection, its clipboard
 * and its saving are `useLegoDocument`.
 */
export default function BuilderPage() {
  const { id } = useParams<{ id: string }>();
  // The viewport wants the width, and the nav stays reachable from the top bar.
  useHideSidebar();
  // Keyed by id: `lego/:id` has no key of its own, so switching units without a
  // reload (a client-side route change) would otherwise leave React's state
  // pointed at whichever unit was open first. Remounting on id change is what
  // makes the document, its undo history, its selection and its clipboard
  // start clean for the unit actually named in the URL.
  return <Builder key={id} id={id} />;
}

function Builder({ id }: { id: string | undefined }) {
  const { t } = useLingui();
  const [pack, setPack] = useState<LoadedPack | null>(null);
  // Its own flag, because a null pack is both "still reading the library" and
  // "the library would not read". Without it the wait showed as a failure for
  // however long the read took, which is the first thing anybody saw.
  const [packFailed, setPackFailed] = useState(false);
  // The document has the pack so an edit can place the pieces joined by
  // connectors to the parts it changes (#3273).
  const doc = useLegoDocument(id, pack);
  const { edit, selectedId, selectedIds, select: setSelectedId } = doc;
  const draft = doc.project;
  // The skeleton's body plan, and the proportion a slider or handle is showing
  // before it is let go. The preview is not an edit: it only changes what the
  // viewport and the panel show.
  const skeletonPlan = draft?.skeleton
    ? planById(draft.skeleton.plan)
    : undefined;
  const [proportionPreview, setProportionPreview] = useState<{
    id: string;
    value: number;
  } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: clears on selection
  useEffect(() => {
    setJoinNotice(null);
    setSwapNote(null);
  }, [selectedId]);
  const detailsScrollRef = useScrollTopOnChange<HTMLDivElement>(
    selectedId ?? "",
  );
  const shown = useMemo(
    () =>
      draft && skeletonPlan && proportionPreview
        ? applyProportions(
            draft,
            skeletonPlan,
            { [proportionPreview.id]: proportionPreview.value },
            () => crypto.randomUUID(),
          ).project
        : draft,
    [draft, skeletonPlan, proportionPreview],
  );
  // One edit however many bones move, so one undo step.
  const changeProportions = useCallback(
    (values: Record<string, number>) => {
      setProportionPreview(null);
      if (!skeletonPlan) return;
      edit(
        (project) =>
          applyProportions(project, skeletonPlan, values, () =>
            crypto.randomUUID(),
          ).project,
      );
    },
    [edit, skeletonPlan],
  );
  // Fits the skeleton to a footprint and height and keeps them as its target.
  const changeTarget = useCallback(
    (target: SkeletonTarget) => {
      setProportionPreview(null);
      if (!skeletonPlan) return;
      edit((project) =>
        applyTarget(project, skeletonPlan, target, () => crypto.randomUUID()),
      );
    },
    [edit, skeletonPlan],
  );
  // Hands a fitted skeleton back to the plan, as one undo step.
  const resetSkeleton = useCallback(() => {
    setProportionPreview(null);
    if (!skeletonPlan) return;
    edit(
      (project) =>
        resetToPlan(project, skeletonPlan, () => crypto.randomUUID()).project,
    );
  }, [edit, skeletonPlan]);
  // Lets the skeleton go and keeps every piece, as one undo step.
  const removeSkeleton = useCallback(() => {
    setProportionPreview(null);
    setAside("pieces");
    edit(releaseSkeleton);
  }, [edit]);
  // The document as it is now, for an edit made after waiting on a file.
  const docRef = useRef(doc);
  docRef.current = doc;
  // The unit's file in its game, which is where a factory's yardmap would be.
  const { def: builtDef } = useBuiltUnitDef(draft);
  // The names this unit has stopped exporting under, whose files are still in
  // the game folder (issue #2680). Held steady, because the export drawer reads
  // it in an effect and a fresh function each render would loop.
  const setStaleExports = useCallback(
    (staleExports: StaleExport[]) =>
      edit((project) => ({ ...project, staleExports })),
    [edit],
  );
  // The built in modules first, then the user's own.
  const compounds = useModules(pack);
  const moduleFiles = useModuleFiles(pack, compounds);
  const moduleNames = useMemo(
    () => new Map(compounds.map((module) => [module.id, module.name])),
    [compounds],
  );
  const shareModule = useShareModule();
  const { loading: modulesLoading } = useLegoCompounds();
  // Only for the keep-set when a texture changes: the store is shared, so
  // nothing can decide a key is dead by looking at one unit.
  const {
    projects,
    loading: projectsLoading,
    error: projectsError,
  } = useLegoProjects();

  // The meshes of a unit imported from somebody else's model. Read once
  // alongside the document, and null for a unit built out of parts.
  const geometry = useRawGeometry(draft);
  const raw = geometry.raw;
  // A lifted piece saved before #3269 has no box for its mesh, and so no
  // connectors or pivot choices. The geometry has the box, so it is filled in
  // as a unit opens, and again whenever the document changes, because a paste
  // adds pieces after the geometry they name has arrived. It is not an edit
  // (#4354).
  const { fill } = doc;
  useEffect(() => {
    if (raw && draft) fill((project) => withMeshBoxes(project, raw));
  }, [raw, draft, fill]);
  // The shapes nothing uses any more go once the unit is open (#7302). Once
  // for each opening, since undo needs the ones a later edit leaves behind.
  const { documents } = doc;
  const { readSince, held, adopt } = geometry;
  const unitId = draft?.id;
  const cleared = useRef(false);
  useEffect(() => {
    if (readSince === null || !unitId || cleared.current) return;
    cleared.current = true;
    void clearUnusedMeshes(unitId, {
      since: readSince,
      documents: () => [...documents(), ...documentsBeingSaved(unitId)],
      held,
      adopt,
    });
  }, [readSince, unitId, documents, held, adopt]);
  const effectBitmaps = useEffectBitmaps(draft);
  // A unit imported whole has no parts and no atlas, so the parts library, the
  // compound library and the atlas picker are all hidden for it. Its UVs point
  // onto its own texture rather than onto the pack's sheet, so a part dropped
  // into it would sample the wrong image and nothing could put that right.
  const imported = draft?.imported ?? null;
  const [strip, setStrip] = useState<"inventory" | "script" | "timeline">(
    "inventory",
  );
  /** The action the Timeline tab shows. The tab falls back to the first action
   *  when this is not one the unit has. */
  const [timelineActionId, setTimelineActionId] = useState<string | null>(null);
  // Parts and Compounds have nothing for a unit imported whole (issue #712):
  // it has no parts to build with. Script is the tab that still applies, since
  // an imported unit is usually the one carrying its game's own script, and
  // Timeline stays for the same reason: its actions came from that script.
  //
  // A unit that runs its own script, written or compiled, has no actions for
  // the Timeline to show, so the tab is off and Script shows in its place.
  const timelineOff = Boolean(
    draft && (draft.script !== undefined || draft.compiledScript !== undefined),
  );
  const shownStrip = strip === "timeline" && timelineOff ? "script" : strip;
  const effectiveStrip = imported
    ? shownStrip === "timeline"
      ? "timeline"
      : "script"
    : shownStrip;
  // Open or closed is remembered between runs. Which tab is showing is not, so
  // the side panel always comes back on Pieces. See `../panels`.
  const [stripOpen, setStripOpen] = usePanelOpen("strip");
  // How tall the drawer is comes back too, brought inside this window by the
  // resizer's own measurement. Whether it was covering the model view does
  // not: see `../panels`.
  const [stripHeight, setStripHeight] = usePanelHeight("strip");
  const [asideWidth, setAsideWidth] = usePanelWidth("aside");
  const [detailsHeight, setDetailsHeight] = usePanelHeight(
    "details",
    DETAILS_HEIGHT,
  );
  const [stripFull, setStripFull] = useState(false);
  // The model view and the drawer share this, and it is what a drag is
  // measured against.
  const columnRef = useRef<HTMLDivElement | null>(null);
  // The row the model view and the side panel share, and the column the piece
  // tree and the details share: what their handles measure.
  const rowRef = useRef<HTMLDivElement | null>(null);
  const splitRef = useRef<HTMLDivElement | null>(null);
  // The module is made once, when the step opens, because its pieces get new
  // ids each time and the mount names one of them.
  const liftedRef = useRef<LegoProject | null>(null);
  const [asideOpen, setAsideOpen] = usePanelOpen("aside");
  const [aside, setAside] = useState<
    | "pieces"
    | "animation"
    | "game"
    | "collision"
    | "aim"
    | "texture"
    | "skeleton"
  >("pieces");
  const [scrollToActions, setScrollToActions] = useState(false);
  useEffect(() => {
    if (!scrollToActions || aside !== "animation" || !asideOpen) return;
    document
      .getElementById(ACTIONS_SECTION_ID)
      ?.scrollIntoView({ block: "start" });
    setScrollToActions(false);
  }, [scrollToActions, aside, asideOpen]);
  /** The game unit standing beside the build, which the stats compare with. */
  const [referenceUnit, setReferenceUnit] = useState<ReferenceUnit | null>(
    null,
  );
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [picturing, setPicturing] = useState(false);
  /** Whether the drawer that fits a body plan to the unit's pieces is open. */
  const [fitting, setFitting] = useState(false);
  /** The plan and picks the drawer opens with, worked out from the unit's
   *  roles (#5185). Null for the drawer opened to fit by hand. */
  const [proposal, setProposal] = useState<PlanProposal | null>(null);
  const [proposing, setProposing] = useState(false);
  /** Counts proposals, so one made while the drawer is open opens it afresh. */
  const [proposals, setProposals] = useState(0);
  /** Whether the part picker for "Change part" is open, and what the last
   *  swap left behind. */
  const [swapping, setSwapping] = useState(false);
  const [showFreeFaces, setShowFreeFaces] = useState(false);
  // Why the selected piece was just freed from its join, for the join section.
  const [joinNotice, setJoinNotice] = useState<{
    pieceId: string;
    text: string;
  } | null>(null);
  const [swapNote, setSwapNote] = useState<string | null>(null);
  /** A seed typed for rerolling one part, and the piece it was typed for. */
  const [seedEntry, setSeedEntry] = useState<{
    id: string;
    text: string;
  } | null>(null);
  /** Whether the module picker for "Swap module" is open. */
  const [swappingModule, setSwappingModule] = useState(false);
  /** What the module update banner was dismissed at (#3304). */
  const [dismissedUpdates, setDismissedUpdates] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  /**
   * Whether the gizmo is posing the unit rather than building it (#3355), and
   * the pose it is holding. The draft is not the document: posing never
   * changes a piece, and only saving puts a pose on the unit.
   */
  const [posing, setPosing] = useState(false);
  const [poseDraft, dispatchPose] = useReducer(reduceDraft, emptyDraft);
  /**
   * What playing means for a unit that owns its script: the poses a run of that
   * script produced, rather than the presets it no longer has.
   */
  const [scriptTimeline, setScriptTimeline] = useState<ScriptTimeline | null>(
    null,
  );
  /**
   * The last run the Animation panel produced, whatever it managed rather
   * than only a playable one. `scriptTimeline` above is null the moment a run
   * fails before its first frame, which is exactly the run the Script tab's
   * checks most need to see, so the two are kept apart.
   */
  const [lastScriptRun, setLastScriptRun] = useState<ScriptTimeline | null>(
    null,
  );
  /** The stand-in the running scenario asks for, and the pieces it sits on.
   *  Empty whenever nothing is playing or the scenario places none. */
  const [standIn, setStandIn] = useState<{
    track: StandInTrack | null;
    attachPieces: Map<string, string>;
    nano?: NanoStyle | null;
  }>({ track: null, attachPieces: new Map() });
  /**
   * Whether a script run's clock is frozen on `scriptFrame` rather than
   * advancing, and the frame it is either frozen on or, while running,
   * reported to be showing.
   */
  const [scriptPaused, setScriptPaused] = useState(false);
  const [scriptFrame, setScriptFrame] = useState(0);
  /** What the unit stands on in the viewport. Held here rather than in the
   *  viewport because the script preview is told about the same ground. A
   *  view setting for the session, never saved with the unit. */
  const [groundChoice, setGroundChoice] =
    useState<GroundChoice>(DEFAULT_GROUND);
  /** A preference, not part of the unit, so it lives with the session. */
  const [uniformScale, setUniformScale] = useState(true);
  /** What the next "Recalculate normals" click uses, for an imported unit.
   *  Starts on the engine's own smoothing rule. A preference for the session
   *  rather than something the unit carries, until it is applied to a piece
   *  and stored there as `normalsAngle`. */
  const [normalsAngle, setNormalsAngle] = useState(DEFAULT_SMOOTHING_ANGLE_DEG);
  /** Shared between the viewport and the tree, so hovering a piece in either
   *  highlights it in the other. */
  const [hover] = useState(createHoverStore);
  const [treeScrollRef, treeMoreBelow] = useMoreBelow();
  /** The tree's folded branches. Here rather than in the tree, which unmounts
   *  whenever the sidebar shows another tab. */
  /** Whether the selected piece's panel is unfolded under the tree. */
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  // A piece picked in the viewport can be inside a folded branch, and a
  // selection with no row to show it is one nobody can see. Unfold its
  // ancestors, and leave every other branch as it was. Only on a change of
  // selection. The unit is read through a ref, or every edit would unfold a
  // branch folded round the selected piece a moment ago.
  const draftRef = useRef(draft);
  draftRef.current = draft;

  /** Open the fit drawer on a plan worked out from the unit's roles (#5185),
   *  asking the unit's script for them unless they are given. */
  async function proposeSkeleton(given?: RoleFindings) {
    const project = draftRef.current;
    if (!project) return;
    let findings = given;
    if (!findings) {
      setProposing(true);
      try {
        findings = await inferRoles(project, project.script ?? "");
      } catch (error) {
        findings = {
          proposals: [],
          legs: [],
          notes: [],
          error: describeError(error),
        };
      } finally {
        setProposing(false);
      }
    }
    setSelectedId(null);
    setProposal(proposePlan(project, findings));
    setProposals((n) => n + 1);
    setFitting(true);
  }

  // A unit opened from a game with roles proposed arrives with them, and the
  // drawer opens proposed once. The state is cleared so going back to the unit
  // does not open it again.
  const location = useLocation();
  const navigate = useNavigate();
  const arrived = (location.state as { proposeSkeleton?: RoleFindings } | null)
    ?.proposeSkeleton;
  const answeredArrival = useRef(false);
  useEffect(() => {
    if (!arrived || !draft || answeredArrival.current) return;
    answeredArrival.current = true;
    navigate(location.pathname, { replace: true, state: null });
    setSelectedId(null);
    setProposal(proposePlan(draft, arrived));
    setProposals((n) => n + 1);
    setFitting(true);
  }, [arrived, draft, navigate, location.pathname, setSelectedId]);
  useEffect(() => {
    const draft = draftRef.current;
    if (!draft || selectedIds.length === 0) return;
    setCollapsedIds((was) => {
      const next = new Set(was);
      for (const id of selectedIds) {
        let parentId = pieceById(draft, id)?.parentId ?? null;
        while (parentId) {
          next.delete(parentId);
          parentId = pieceById(draft, parentId)?.parentId ?? null;
        }
      }
      return next.size === was.size ? was : next;
    });
  }, [selectedIds]);
  /** Whether the next click in the viewport drops a snap anchor. */
  const [placingAnchor, setPlacingAnchor] = useState(false);
  /** The part chosen in the strip, waiting for a face to be clicked. */
  const [placingPart, setPlacingPart] = useState<Placing | null>(null);
  /** The piece the turning point tool is on (#7278), or null while it is off.
   *  An id rather than a switch, so selecting another piece ends it. */
  const [pivotToolId, setPivotTool] = useState<string | null>(null);
  /** The piece the split tool is on (#7280), the mesh it is about and the groups
   *  picked, or null while it is off. */
  const [splitting, setSplitting] = useState<{
    pieceId: string;
    meshId: string;
    picked: ReadonlySet<number>;
  } | null>(null);
  /** Whether the flat view of the texture stands in place of the 3D view
   *  (#7282). */
  const [textureOpen, setTextureOpen] = useState(false);
  /** While the meshes of a split are being written. */
  const [writingSplit, setWritingSplit] = useState(false);
  /** While the mesh of a merge is being written. */
  const [writingMerge, setWritingMerge] = useState(false);
  const [groupHover] = useState(createHoverStore);
  /**
   * Symmetry mode: a piece added now gets a mirrored twin the first time it is
   * put somewhere off the centre line, and the twin then follows it for as long
   * as it stays selected. A preference for the session, like the scale lock
   * above, rather than something the unit carries. See `../useSymmetry`.
   */
  const symmetry = useSymmetry({ project: draft, edit, pack });
  const { queueTwin, place } = symmetry;
  const inventoryView = useInventoryView(pack, compounds);

  useEffect(() => {
    loadPack().then(setPack, () => setPackFailed(true));
  }, []);

  const moduleOffers = useMemo(
    () =>
      draft && pack && !modulesLoading ? moduleUpdates(draft, compounds) : null,
    [draft, pack, compounds, modulesLoading],
  );
  // A dismissal holds for these instances at these module stamps, so it lapses
  // when a module changes again or another unit is opened.
  const offerKey = moduleOffers
    ? `${draft?.id}:${moduleOffers.outdated.map((u) => `${u.instance}@${u.stamp}`).join(",")}|${moduleOffers.untracked.map((u) => u.instance).join(",")}`
    : "";
  const missingModuleIds = useMemo(
    () => new Set(moduleOffers?.missing.map((m) => m.moduleId)),
    [moduleOffers],
  );
  // The document's own problems, plus anything wrong between it and the packs
  // installed. Both are things to say rather than reasons to refuse the unit.
  const documentProblems = useMemo<Problem[]>(
    () =>
      draft
        ? [
            ...projectProblems(draft),
            // A unit imported whole names no parts and no atlas, so the pack
            // has nothing to say about it. Its own geometry does, and so does
            // a unit of parts holding pieces lifted from a game.
            ...(!draft.imported && pack
              ? projectPackProblems(draft, pack)
              : []),
            ...(draft.imported || draft.pieces.some((piece) => piece.meshId)
              ? [
                  ...(geometry.error
                    ? [problem("geometry", "error", geometry.error)]
                    : []),
                  ...geometry.missingTextures.map((texture) =>
                    problem("geometry", "warning", texture),
                  ),
                  ...rawGeometryProblems(draft.pieces, geometry.raw),
                ]
              : []),
          ]
        : [],
    [draft, pack, geometry.error, geometry.raw, geometry.missingTextures],
  );

  // The two checks that cost the most run on the deferred copy of the document,
  // so React paints an edit first and checks after it. They look at the rest pose only: while
  // a script preview moves the pieces, the support and the overlaps change with
  // them, and the checks would be about a pose that is not the unit's.
  const checkedDraft = useDeferredValue(draft);
  const checksCurrent = checkedDraft === draft;
  const atRest = !playing && scriptTimeline === null;
  const balance = useMemo(
    () =>
      checkedDraft && pack && atRest
        ? checkBalance(checkedDraft, pack, raw)
        : null,
    [checkedDraft, pack, raw, atRest],
  );
  const balanceNote = useMemo(
    () => (balance ? balanceProblem(balance) : null),
    [balance],
  );

  const overlap = useMemo(
    () =>
      checkedDraft && pack && atRest
        ? checkOverlap(checkedDraft, pack, raw)
        : null,
    [checkedDraft, pack, raw, atRest],
  );
  const overlapNotes = useMemo(
    () =>
      overlap && checkedDraft ? overlapProblems(checkedDraft, overlap) : [],
    [overlap, checkedDraft],
  );

  const skeletonNotes = useMemo(
    () =>
      checkedDraft && pack && atRest
        ? [
            ...skeletonProblems(checkedDraft, pack, raw),
            ...wheelAxleProblems(checkedDraft),
            ...movementProblems(checkedDraft),
          ]
        : [],
    [checkedDraft, pack, raw, atRest],
  );

  // Whether the base footprint leaves out a barrel, flare, aim point and build
  // nozzle. Of the problems below, only the note on steps spent on those
  // pieces depends on it. The rest judge the whole unit.
  const [footprintLeaveOut, setFootprintLeaveOut] = useState(true);
  const footprint = useMemo(
    () =>
      draft && pack
        ? checkFootprint(draft, pack, raw, footprintLeaveOut)
        : null,
    [draft, pack, raw, footprintLeaveOut],
  );
  const footprintNotes = useMemo(
    () => (footprint ? footprintProblems(footprint) : []),
    [footprint],
  );

  // A budget overrun is a design warning on the unit on screen, not a fault in
  // the document, so it joins the list here rather than in `projectProblems`.
  const budgetNote = useMemo(() => {
    if (!draft || draft.budget === undefined || !pack) return null;
    return budgetProblem(
      budgetStanding(draft.budget, unitCost(draft, pack, raw)),
    );
  }, [draft, pack, raw]);

  const chainNotes = useMemo(
    () => (draft ? upgradeChainProblems(draft) : []),
    [draft],
  );

  const actionNotes = useMemo(
    () => (draft ? actionProblems(draft) : []),
    [draft],
  );

  const problems = useMemo<Problem[]>(
    () => [
      ...documentProblems,
      ...(budgetNote ? [budgetNote] : []),
      ...chainNotes,
      ...actionNotes,
      ...(balanceNote ? [balanceNote] : []),
      ...footprintNotes,
      ...overlapNotes,
      ...skeletonNotes,
    ],
    [
      documentProblems,
      budgetNote,
      chainNotes,
      actionNotes,
      balanceNote,
      footprintNotes,
      overlapNotes,
      skeletonNotes,
    ],
  );
  const checkStatuses: Partial<Record<ProblemSource, CheckStatus>> = atRest
    ? checksCurrent
      ? {}
      : { balance: "checking", overlap: "checking", skeleton: "checking" }
    : { balance: "paused", overlap: "paused", skeleton: "paused" };

  function addPart(part: LegoPartInfo) {
    inventoryView.inventory.record({ kind: "part", id: part.id });
    const pieceId = crypto.randomUUID();
    edit((project) => {
      // New pieces hang off whatever is selected, so building outward from a
      // hull section is the default rather than something to set up.
      const parentId = selectedId ?? project.rootPieceId;
      return {
        ...project,
        pieces: [
          ...project.pieces,
          {
            id: pieceId,
            name: uniquePieceName(
              part.shape,
              project.pieces.map((piece) => piece.name),
            ),
            parentId,
            partId: part.id,
            position: [0, 0, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
          },
        ],
      };
    });
    queueTwin(pieceId);
  }

  /**
   * Choosing a shape adds it where `addPart` adds a part: a new piece hanging
   * off the selection, at its origin, at the kind's default size (#3337), and
   * selects it. The placing-by-face and bone rules are for pack parts and do
   * not apply yet. A pack that lists no swatches offers no shapes. A drop from
   * the catalogue gives the parent and the position the pointer chose.
   */
  function addStripShape(
    info: ShapeKind,
    at?: { parentId: string; position: Vec3 },
  ): boolean {
    if (!draft || !pack) return false;
    const pieceId = crypto.randomUUID();
    const parentId = at?.parentId ?? selectedId ?? draft.rootPieceId;
    const position = at?.position;
    if (!addShape(draft, info, pack, parentId, pieceId, position)) return false;
    inventoryView.inventory.record({ kind: "shape", id: info.id });
    edit(
      (project) =>
        addShape(project, info, pack, parentId, pieceId, position) ?? project,
    );
    queueTwin(pieceId);
    setSelectedId(pieceId);
    return true;
  }

  /** Resize the selected cylinder or tube from the piece panel. */
  function reshapeSelected(shape: LegoShape) {
    if (!selectedId) return;
    const pieceId = selectedId;
    place([pieceId], (project) => setPieceShape(project, pieceId, shape));
  }

  /**
   * Choosing a part under a bone lays it along the bone from the joint. Under
   * another piece it joins a free face of that piece when it has faces. Either
   * way it is one edit, with its twin when symmetry is on. Otherwise it starts
   * placing the part by hovering a face, and choosing it again stops. Alt adds
   * the part at the selected piece's origin, as it was before.
   */
  function startPlacing(part: LegoPartInfo, now = false) {
    setPlacingAnchor(false);
    const parentId = selectedId;
    if (parentId && draft && pieceById(draft, parentId)?.bone !== undefined) {
      setPlacingPart(null);
      if (now) {
        addPart(part);
        return;
      }
      const pieceId = crypto.randomUUID();
      queueTwin(pieceId);
      place([pieceId], (project) => {
        return attachToBone(project, part, parentId, pieceId) ?? project;
      });
      inventoryView.inventory.record({ kind: "part", id: part.id });
      return;
    }
    if (parentId && draft && pack) {
      const pieceId = crypto.randomUUID();
      if (attachToFreeFace(draft, pack, part, parentId, pieceId)) {
        queueTwin(pieceId);
        place([pieceId], (project) => {
          return (
            attachToFreeFace(project, pack, part, parentId, pieceId)?.project ??
            project
          );
        });
        inventoryView.inventory.record({ kind: "part", id: part.id });
        setPlacingPart(null);
        return;
      }
    }
    setPlacingPart((was) =>
      was && "part" in was && was.part.id === part.id
        ? null
        : { part, cycle: 0, twist: 0 },
    );
  }

  /**
   * Choosing a module starts placing it on a connector. Alt, or a unit with no
   * part to hover yet, adds it to the selected piece straight away.
   */
  function startPlacingModule(module: LegoProject, now: boolean) {
    if (refuseLifted(module)) return;
    setPlacingAnchor(false);
    // A module's meshes go into the unit first, so it has faces to join by and
    // a ghost to draw, like any module.
    if (holdsMeshes(module)) {
      setPlacingPart(null);
      void takeInLifted(module, t`Add compound part`).then((placed) => {
        if (placed) beginPlacingModule(placed, now);
      });
      return;
    }
    beginPlacingModule(module, now);
  }

  function beginPlacingModule(module: LegoProject, now: boolean) {
    // Read off the document, because a lifted module gets here after a wait.
    const current = docRef.current.project;
    if (
      now ||
      !current?.pieces.some(
        (piece) => piece.partId || piece.shape || piece.meshBox,
      )
    ) {
      addCompound(module, docRef.current);
      setPlacingPart(null);
      return;
    }
    setPlacingPart((was) =>
      was && "module" in was && was.module.id === module.id
        ? null
        : { module, cycle: 0, twist: 0 },
    );
  }

  /**
   * A click while placing. A face adds the part joined to it, in one edit with
   * its twin when symmetry is on. A click that hit nothing adds the part at the
   * selected piece's origin, but only in a unit with no part yet, where there
   * is no face to click.
   */
  function placeOnFace(
    target: FaceTarget | null,
    waiting: Placing | null = placingPart,
    base: LegoProject | null = draft,
  ): boolean {
    if (!waiting || !base || !pack) return false;
    if ("module" in waiting) {
      if (!target) return false;
      const { module } = waiting;
      const refused = mountRefusal(base, target.parentId, target.to, module);
      if (refused) {
        void notify({ title: t`Mount point`, body: refused, level: "warning" });
        return false;
      }
      const ids = repeatableIds();
      const put = (project: LegoProject) =>
        placeModule(project, module, pack, target, waiting, ids());
      const inserted = put(base);
      if (!inserted) return false;
      edit((project) => put(project)?.project ?? project);
      doc.selectMany(inserted.rootPieceIds);
      for (const pieceId of inserted.rootPieceIds)
        queueTwin(pieceId, inserted.presets.held);
      inventoryView.inventory.record({ kind: "module", id: module.id });
      setPlacingPart(null);
      return true;
    }
    if (!target) {
      if (base.pieces.some((piece) => piece.partId || piece.shape))
        return false;
      addPart(waiting.part);
      setPlacingPart(null);
      return true;
    }
    const pieceId = crypto.randomUUID();
    const partRefused = mountPartRefusal(base, target.parentId, target.to);
    if (partRefused) {
      void notify({
        title: t`Mount point`,
        body: partRefused,
        level: "warning",
      });
      return false;
    }
    if (!placePart(base, pack, waiting.part, target, waiting, pieceId))
      return false;
    queueTwin(pieceId);
    place([pieceId], (project) => {
      return (
        placePart(project, pack, waiting.part, target, waiting, pieceId) ??
        project
      );
    });
    inventoryView.inventory.record({ kind: "part", id: waiting.part.id });
    setPlacingPart(null);
    return true;
  }

  /** Put a part on the ground at a place the drag chose, one edit with its twin. */
  function placeOnGround(part: LegoPartInfo, parentId: string, position: Vec3) {
    const pieceId = crypto.randomUUID();
    queueTwin(pieceId);
    place([pieceId], (project) => ({
      ...project,
      pieces: [
        ...project.pieces,
        {
          id: pieceId,
          name: uniquePieceName(
            part.shape,
            project.pieces.map((piece) => piece.name),
          ),
          parentId,
          partId: part.id,
          position,
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      ],
    }));
    inventoryView.inventory.record({ kind: "part", id: part.id });
    setPlacingPart(null);
  }

  /** Put a module on the ground at a place the drag chose, as one edit. */
  function placeModuleOnGround(
    module: LegoProject,
    parentId: string,
    position: Vec3,
    base: LegoProject,
  ): boolean {
    const ids = repeatableIds();
    const put = (project: LegoProject) =>
      placeModuleAt(project, module, parentId, position, ids());
    const inserted = put(base);
    if (!inserted) return false;
    edit((project) => put(project)?.project ?? project);
    doc.selectMany(inserted.rootPieceIds);
    for (const pieceId of inserted.rootPieceIds)
      queueTwin(pieceId, inserted.presets.held);
    inventoryView.inventory.record({ kind: "module", id: module.id });
    setPlacingPart(null);
    return true;
  }

  /**
   * Dragging a tile into the viewport. A part or a module is the placing mode
   * with the pointer choosing the face, so the ghost, the mount rules and the
   * edit are the click mode's. A shape has no placing mode, so the drag holds it
   * and the drop adds it as a click does, at the place the pointer chose. A
   * module that brings meshes is copied into the unit first, which a click waits
   * for too, so a drop let go before that finishes waits for it. Whatever click
   * placing was on before the drag comes back unless the drop placed something.
   */
  const dragView = useRef<DragView | null>(null);
  const dragging = useRef<{
    before: Placing | null;
    subject: DragSubject | null;
    lifting: Promise<LegoProject | null> | null;
    over: boolean;
  } | null>(null);
  const dragAim = () => ({
    subject: dragging.current?.subject ?? null,
    parentId: draft ? groundParentId(draft, selectedId) : "",
  });
  /** Place what the drag carried where it was let go, true when it was placed. */
  function dropTile(
    subject: DragSubject,
    drop: DropTarget,
    base: LegoProject,
  ): boolean {
    if (drop.kind === "face") {
      return "shape" in subject
        ? false
        : placeOnFace(drop.target, subject, base);
    }
    if ("shape" in subject) return addStripShape(subject.shape, drop);
    if ("module" in subject)
      return placeModuleOnGround(
        subject.module,
        drop.parentId,
        drop.position,
        base,
      );
    placeOnGround(subject.part, drop.parentId, drop.position);
    return true;
  }
  const tileDrag: TileDrag = {
    start: (item) => {
      if (!draft || !pack) return false;
      // A refused module is left to the click that follows, which says why.
      if (item.kind === "module" && liftedModuleRefusal(draft, item.module))
        return false;
      if (item.kind === "shape" && !newShape(draft, item.shape, pack))
        return false;
      setPlacingAnchor(false);
      const session: NonNullable<typeof dragging.current> = {
        before: placingPart,
        subject: null,
        lifting: null,
        over: false,
      };
      dragging.current = session;
      if (item.kind === "shape") {
        session.subject = { shape: item.shape };
        setPlacingPart(null);
      } else if (item.kind === "part") {
        session.subject = { part: item.part, cycle: 0, twist: 0 };
        setPlacingPart(session.subject);
      } else if (holdsMeshes(item.module)) {
        setPlacingPart(null);
        session.lifting = takeInLifted(item.module, t`Add compound part`).then(
          (placed) => {
            if (placed && !session.over) {
              session.subject = { module: placed, cycle: 0, twist: 0 };
              setPlacingPart(session.subject);
            }
            return placed;
          },
        );
      } else {
        session.subject = { module: item.module, cycle: 0, twist: 0 };
        setPlacingPart(session.subject);
      }
      return true;
    },
    move: (x, y) => dragView.current?.aim(x, y, dragAim()),
    end: (x, y) => {
      const session = dragging.current;
      dragging.current = null;
      if (!session) return;
      session.over = true;
      const finish = (
        subject: DragSubject | null,
        base: LegoProject | null,
      ) => {
        const drop =
          subject && dragView.current?.resolve(x, y, { ...dragAim(), subject });
        dragView.current?.clear();
        const placed =
          !!subject && !!drop && !!base && dropTile(subject, drop, base);
        setPlacingPart(placingAfterDrag(session.before, placed));
      };
      if (session.subject || !session.lifting) {
        finish(session.subject, draft);
        return;
      }
      // Read off the document, because the copy of the meshes finishes later.
      void session.lifting.then((placed) => {
        finish(
          placed && { module: placed, cycle: 0, twist: 0 },
          docRef.current.project,
        );
      });
    },
    cancel: () => {
      const session = dragging.current;
      dragging.current = null;
      if (session) session.over = true;
      dragView.current?.clear();
      setPlacingPart(placingAfterDrag(session?.before ?? null, false));
    },
  };

  // Arming an anchor takes over the click, so a part waiting for a face stops.
  useEffect(() => {
    if (placingAnchor) setPlacingPart(null);
  }, [placingAnchor]);

  // Only while placing, so these keys stay free everywhere else.
  useEffect(() => {
    if (!placingPart) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return;
      }
      if (isShortcut("place-stop", event)) setPlacingPart(null);
      else if (isShortcut("place-face", event)) {
        setPlacingPart((was) => was && { ...was, cycle: was.cycle + 1 });
      } else if (isShortcut("place-twist", event)) {
        setPlacingPart((was) => was && { ...was, twist: was.twist + 1 });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [placingPart]);

  function addEmpty() {
    const pieceId = crypto.randomUUID();
    edit((project) => {
      return {
        ...project,
        pieces: [
          ...project.pieces,
          {
            id: pieceId,
            // Empty pieces are what become flares and aim points, so the
            // default name says what it is for.
            name: uniquePieceName(
              "point",
              project.pieces.map((piece) => piece.name),
            ),
            parentId: selectedId ?? project.rootPieceId,
            partId: null,
            position: [0, 0, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
          },
        ],
      };
    });
    queueTwin(pieceId);
  }

  /** The build arm module: arm, nozzle and nano point with their presets. */
  function addArm() {
    if (!draft || !pack) return;
    const parts = pickArmParts(pack.parts);
    if (!parts) {
      void notify({
        title: t`Could not add a build arm`,
        body: t`This parts library has no block and beam to make one from.`,
        level: "error",
      });
      return;
    }
    const added = addBuildArm(draft, parts, {
      parentId: selectedId ?? draft.rootPieceId,
      factory: builderKind(draft, builtDef)?.kind === "factory",
      newId: () => crypto.randomUUID(),
      now: new Date().toISOString(),
    });
    // One edit, so the pieces and their presets undo together.
    edit(() => added.project);
    doc.selectMany(added.rootPieceIds);
    for (const pieceId of added.rootPieceIds) queueTwin(pieceId);
  }

  /** The weapon module: turret, barrel and flare with their presets. */
  function addWeapon() {
    if (!draft || !pack) return;
    const parts = pickWeaponParts(pack.parts);
    if (!parts) {
      void notify({
        title: t`Could not add a weapon`,
        body: t`This parts library has no block and beam to make one from.`,
        level: "error",
      });
      return;
    }
    const added = addWeaponModule(draft, parts, {
      parentId: selectedId ?? draft.rootPieceId,
      newId: () => crypto.randomUUID(),
      now: new Date().toISOString(),
    });
    // One edit, so the pieces and their presets undo together.
    edit(() => added.project);
    doc.selectMany(added.rootPieceIds);
    for (const pieceId of added.rootPieceIds) queueTwin(pieceId);
  }

  function removeSelected() {
    if (!draft) return;
    // Everything selected goes, and everything under it. The root stays: it is
    // the unit rather than a piece in it.
    const doomed = new Set(
      selectedIds
        .filter((pieceId) => pieceId !== draft.rootPieceId)
        .flatMap((pieceId) => descendantIds(draft, pieceId)),
    );
    if (doomed.size === 0) return;
    edit((project) =>
      withoutDanglingTwins({
        ...project,
        pieces: project.pieces.filter((piece) => !doomed.has(piece.id)),
      }),
    );
    // The edit above already reseats the selection to the removed pieces'
    // parents, since they are no longer in the resulting project.
  }

  /**
   * A plain click replaces the selection, Shift or Cmd adds to it or takes it
   * out again. A modified click that hit nothing leaves the set alone: it was
   * aimed at a piece and missed, not at clearing what is already there.
   */
  function selectPiece(pieceId: string | null, additive = false) {
    if (!additive) setSelectedId(pieceId);
    else if (pieceId) doc.toggleSelect(pieceId);
  }

  function selectProblem(pieceIds: string[]) {
    doc.selectMany(pieceIds);
  }

  // The pieces stay where they are on screen: only what carries them changes.
  function reparentAll(pieceIds: string[], parentId: string) {
    edit((project) =>
      pieceIds.reduce(
        (next, moved) => reparentPiece(next, moved, parentId),
        project,
      ),
    );
  }

  // Dragging a row that is itself selected carries the whole selection, which
  // is what dragging one of several selected things means everywhere else.
  function reparent(pieceId: string, parentId: string) {
    reparentAll(
      draft && selectedIds.includes(pieceId)
        ? transformRoots(draft, selectedIds)
        : [pieceId],
      parentId,
    );
  }

  // One edit, so one undo step. The piece stays where it is.
  function detach(pieceId: string) {
    edit((project) => disconnectPiece(project, pieceId));
  }

  // Typing an offset or twist is one edit, resolved through the join.
  function placeJoin(
    pieceId: string,
    change: { offset?: [number, number]; twist?: number },
  ) {
    if (!pack) return;
    edit((project) => setJoinPlace(project, pack, pieceId, change));
  }

  // Marking how a join breaks moves nothing, so there is nothing to resolve.
  function breakJoin(
    pieceId: string,
    change: { unbreakable?: boolean; strength?: number | null },
  ) {
    edit((project) => setJoinBreak(project, pieceId, change));
  }

  function liftSelection(): LegoProject | null {
    if (!draft) return null;
    const cut = selectionAsCompound(draft, selectedIds, {
      id: crypto.randomUUID(),
      now: new Date().toISOString(),
      newId: () => crypto.randomUUID(),
    });
    return cut && withOwnTextures(cut, draft);
  }

  // What the save step offers as the mount: the connectors of the module the
  // selection would become, opening on the default.
  function compoundMounts(): MountOptions | null {
    const compound = liftSelection();
    liftedRef.current = compound;
    if (!compound || !pack) return null;
    return {
      choices: moduleConnectors(compound, pack),
      initial: defaultMount(compound, pack),
      known: compounds,
    };
  }

  async function saveSelectionAsCompound(
    mount: LegoMount | null,
    labels: ModuleLabels,
  ) {
    const compound = liftedRef.current ?? liftSelection();
    liftedRef.current = null;
    if (!compound) return;
    const module = withLabels(
      mount ? { ...compound, mount } : compound,
      labels,
    );
    // A module holding lifted pieces needs its meshes in a file of its own,
    // written before the document so no module names meshes it lacks.
    const unitId = docRef.current.project?.id;
    if (unitId) {
      try {
        await saveModuleMeshes(unitId, module);
      } catch (error) {
        void notify({
          title: t`Save as compound part`,
          body: describeError(error),
          level: "error",
        });
        return;
      }
    }
    await saveCompound(module);
    // Showing where it went is the only confirmation the save needs.
    setStrip("inventory");
    inventoryView.setKind("modules");
    inventoryView.setList("all");
  }

  /**
   * Whether a module holding pieces lifted from a game has to stay out of this
   * unit, saying why when it does. See `liftedModuleRefusal`.
   */
  function refuseLifted(
    module: LegoProject,
    title = t`Add compound part`,
  ): boolean {
    const refused = draft ? liftedModuleRefusal(draft, module) : null;
    if (refused) void notify({ title, body: refused, level: "warning" });
    return refused !== null;
  }

  function addCompound(compound: LegoProject, into = doc) {
    const project = into.project;
    if (!project) return;
    const inserted = into.insert(
      compound,
      into.selectedId ?? project.rootPieceId,
      true,
    );
    if (inserted.rootPieceIds.length === 0) return;
    inventoryView.inventory.record({ kind: "module", id: compound.id });
    into.selectMany(inserted.rootPieceIds);
    for (const pieceId of inserted.rootPieceIds)
      queueTwin(pieceId, inserted.held);
  }

  /**
   * Copy a lifted module's meshes into this unit's geometry file, then hand
   * back the module as it goes in. Null, having said why, when the files could
   * not be read or written, and then nothing has changed. See `liftIntoUnit`.
   */
  async function takeInLifted(
    module: LegoProject,
    title: string,
  ): Promise<LegoProject | null> {
    const unitId = docRef.current.project?.id;
    if (!unitId) return null;
    try {
      const taken = await liftIntoUnit(unitId, module);
      if (taken.raw) geometry.adopt(taken.raw);
      return taken.module;
    } catch (error) {
      void notify({
        title,
        body: describeError(error),
        level: "error",
      });
      return null;
    }
  }

  function transformPiece(
    pieceId: string,
    change: Partial<LegoPiece>,
    seat?: Seat | null,
    slide?: [number, number] | null,
  ) {
    // Where a placement lands, whether it came from the gizmo or from typing a
    // number into the panel, so symmetry only has to watch this one spot.
    //
    // A `seat` (or null for a drag that seated nothing) says this is a drag,
    // which saves the join it ended on and frees a piece it moved off its join.
    // Typing a number is not a drag. It edits the join where the join can hold
    // it and frees the piece where not, and says so when it frees it.
    const drag =
      seat !== undefined && pack && change.position && change.rotation
        ? () => ({
            position: change.position as Vec3,
            rotation: change.rotation as Vec3,
            scale: change.scale ?? ([1, 1, 1] as Vec3),
          })
        : null;
    const before = draft ? pieceById(draft, pieceId) : undefined;
    const refused =
      drag && seat && draft
        ? seatRefusal(draft, pieceId, seat, compounds)
        : null;
    if (refused) {
      void notify({ title: t`Mount point`, body: refused, level: "warning" });
    }
    if (before?.connection && pack && draft) {
      let detached: string | null = null;
      if (drag) {
        const after = pieceById(
          dragPiece(
            draft,
            pack,
            pieceId,
            drag(),
            seat ?? null,
            slide ?? null,
            compounds,
          ),
          pieceId,
        );
        if (after && !after.connection) {
          detached = same(after.position, before.position)
            ? t`Detached: turned off its face.`
            : t`Detached: moved off its face.`;
        }
      } else {
        detached = typedJoinedTransform(draft, pack, pieceId, change).detached;
      }
      setJoinNotice(detached ? { pieceId, text: detached } : null);
    }
    place([pieceId], (project) =>
      drag && pack
        ? dragPiece(
            project,
            pack,
            pieceId,
            drag(),
            seat ?? null,
            slide ?? null,
            compounds,
          )
        : typedJoinedTransform(project, pack, pieceId, change).project,
    );
  }

  /** A whole set moved at once, so it is one edit and one undo step. */
  function transformPieces(changes: Map<string, PieceTransform>) {
    // A set that is dragged leaves any join its pieces had, as a single piece
    // does, or the next edit would put them back.
    place([...changes.keys()], (project) =>
      freeMoved(project, applyGroupTransform(project, changes)),
    );
  }

  /** Align or distribute the selection as one edit. Answers who was freed. */
  function arrangeSet(action: ArrangeAction): string[] {
    if (!draft || !pack) return [];
    const { changes, detached } = arrange(
      draft,
      pack,
      raw,
      selectedIds,
      action,
    );
    if (changes.size === 0) return [];
    transformPieces(changes);
    return detached;
  }

  function renameUnit(name: string) {
    edit((project) => ({
      ...project,
      name,
      // The export name follows the title only while it has not been set to
      // something of its own, so a deliberate override is never overwritten.
      unitName:
        project.unitName === normalisePieceName(project.name)
          ? normalisePieceName(name)
          : project.unitName,
    }));
  }

  // Setting the export name by hand breaks its link to the title, because the
  // two no longer match and `renameUnit` only follows while they do.
  function renameExport(unitName: string) {
    edit((project) => ({ ...project, unitName }));
  }

  // The base pack's atlas is stored as no atlas at all, the same way `role` and
  // `hidden` are dropped rather than written empty. Nothing else changes: every
  // part is mapped into every atlas, so the pieces are untouched.
  function setAtlas(atlas: string | undefined) {
    edit((project) => {
      const { atlas: _dropped, ...rest } = project;
      return atlas ? { ...rest, atlas } : rest;
    });
  }

  // An ordinary edit, so undo takes it back. `UnitGamePicker` has already
  // refused a change the unit's pieces do not allow.
  function setGame(game: LegoUnitGame | null) {
    edit((project) => ({ ...project, game }));
  }

  /**
   * Point an imported unit at a different texture, or at a re-read of the same
   * file after it was edited elsewhere.
   *
   * An ordinary edit, so undo takes it back, and nothing else moves: the
   * geometry, its UVs, the camera and the selection are all untouched.
   *
   * The prune afterwards is because the store is content addressed. A refreshed
   * texture is new bytes under a new key, so the version before it is left
   * behind. It goes at a prune after coilbox next starts, once no unit's
   * history can bring it back.
   *
   * The textures just chosen are named to the prune, because `edit` dispatches
   * to a reducer and this unit only has them from the next render.
   */
  function changeTextures(change: Partial<LegoImported>) {
    if (!draft?.imported) return;
    edit((project) =>
      project.imported
        ? { ...project, imported: { ...project.imported, ...change } }
        : project,
    );
    void pruneTextures(
      [change.texture, change.texture2].flatMap((texture) =>
        texture?.key ? [texture.key] : [],
      ),
    );
  }

  function changePart(pieceId: string, part: LegoPartInfo) {
    setSwapping(false);
    if (!draft || !pack) return;
    const result = swapPart(draft, pack, pieceId, part.id);
    if (!result) return;
    edit(
      (project) =>
        swapPart(project, pack, pieceId, part.id)?.project ?? project,
    );
    const droppedCount = result.droppedAnchors.length;
    const droppedNames = result.droppedAnchors.join(", ");
    const notes = [
      droppedCount > 0
        ? plural(droppedCount, {
            one: `Dropped an anchor outside the new part: ${droppedNames}.`,
            other: `Dropped # anchors outside the new part: ${droppedNames}.`,
          })
        : null,
      result.broken.length > 0
        ? t`A join lost its connector. See the problems list.`
        : null,
    ].filter(Boolean);
    setSwapNote(notes.length > 0 ? notes.join(" ") : null);
  }

  /**
   * A pack block's face was dragged to a size the pack has (#3332). One edit,
   * so one undo. The notes are the ones a part swap gives.
   */
  function resizeBlock(
    pieceId: string,
    axis: Axis,
    sign: 1 | -1,
    size: number,
  ) {
    if (!draft || !pack) return;
    const result = resizePackBlock(draft, pack, pieceId, axis, sign, size);
    if (!result) return;
    edit(
      (project) =>
        resizePackBlock(project, pack, pieceId, axis, sign, size)?.project ??
        project,
    );
    const droppedCount = result.droppedAnchors.length;
    const droppedNames = result.droppedAnchors.join(", ");
    const notes = [
      droppedCount > 0
        ? plural(droppedCount, {
            one: `Dropped an anchor outside the new part: ${droppedNames}.`,
            other: `Dropped # anchors outside the new part: ${droppedNames}.`,
          })
        : null,
      result.broken.length > 0
        ? t`A join lost its connector. See the problems list.`
        : null,
    ].filter(Boolean);
    setSwapNote(notes.length > 0 ? notes.join(" ") : null);
  }

  /**
   * A generated shape's face was dragged (#3331). One edit, so one undo, by the
   * path the piece panel uses so a wheel keeps its axle. Children that are not
   * joined stay where they are.
   */
  function resizeShapeBox(
    pieceId: string,
    axis: Axis,
    sign: 1 | -1,
    size: number,
  ) {
    if (!pack) return;
    place(
      [pieceId],
      (project) =>
        resizeShapeFace(project, pack, pieceId, axis, sign, size)?.project ??
        project,
    );
  }

  /**
   * Put another module where the selected piece's module is. One edit, so one
   * undo. What the swap did to kept pieces and presets is told in a notice.
   */
  function changeModule(
    pieceId: string,
    module: LegoProject,
    title = t`Swap compound part`,
  ) {
    setSwappingModule(false);
    if (!draft || !pack || refuseLifted(module, title)) return;
    if (holdsMeshes(module)) {
      void takeInLifted(module, title).then((placed) => {
        const now = docRef.current.project;
        if (placed && now) applyModuleSwap(now, pieceId, placed, title);
      });
      return;
    }
    applyModuleSwap(draft, pieceId, module, title);
  }

  function applyModuleSwap(
    project: LegoProject,
    pieceId: string,
    module: LegoProject,
    title: string,
  ) {
    if (!pack) return;
    const refused = swapRefusal(project, pieceId, module);
    if (refused) {
      void notify({ title, body: refused, level: "warning" });
      return;
    }
    const ids = repeatableIds();
    const put = (into: LegoProject) =>
      swapModule(into, pack, pieceId, module, ids(), {
        symmetry: symmetry.on,
      });
    const result = put(project);
    if (!result) return;
    docRef.current.edit((current) => put(current)?.project ?? current);
    docRef.current.selectMany(result.rootPieceIds);
    const said = moduleSwapNotes(result, result.broken.length > 0);
    if (said.length > 0)
      void notify({
        title,
        body: said.join(" "),
        level: "info",
      });
  }

  /** What a module swap did to kept pieces and presets, in words. */
  function moduleSwapNotes(
    result: {
      moved: string[];
      removedPresets: string[];
      presets?: Parameters<typeof describePresets>[0];
    },
    broken: boolean,
  ) {
    const movedNames = result.moved.join(", ");
    const removedLabels = result.removedPresets
      .map((id) => presetById(id)?.label ?? id)
      .join(", ");
    return [
      result.moved.length > 0 ? t`Moved ${movedNames} to the new root.` : null,
      result.removedPresets.length > 0
        ? t`Removed ${removedLabels}, no piece uses it now.`
        : null,
      result.presets ? describePresets(result.presets) : null,
      broken ? t`A join lost its connector. See the problems list.` : null,
    ].filter(Boolean);
  }

  /** Update one out of date instance to the module as it is now. */
  function updateInstance(update: ModuleUpdate | UntrackedModule) {
    const module = compounds.find((c) => c.id === update.moduleId);
    if (module)
      changeModule(update.rootPieceId, module, t`Update compound part`);
  }

  /** Record the module's stamp on an untracked instance. One edit, one undo. */
  function markInstanceCurrent(item: UntrackedModule) {
    const module = compounds.find((c) => c.id === item.moduleId);
    if (!module) return;
    edit(
      (project) =>
        markModuleCurrent(project, item.rootPieceId, module, {
          symmetry: symmetry.on,
        }) ?? project,
    );
  }

  function movePivot(pieceId: string, pivot: [number, number, number]) {
    if (!pack) return;
    edit(
      (project) =>
        setPivots(
          project,
          symmetry.on ? pivotPartners(project, pack, pieceId) : [pieceId],
          pivot,
        ),
      { alone: true },
    );
  }

  /** Pick a group of the split tool's piece, or let go of one. */
  function toggleGroup(group: number) {
    if (writingSplit) return;
    setSplitting((was) => {
      if (!was) return was;
      const picked = new Set(was.picked);
      if (!picked.delete(group)) picked.add(group);
      return { ...was, picked };
    });
  }

  /**
   * Make the picked groups a new piece. The two meshes are written before the
   * document changes, so a write that fails leaves everything as it was.
   */
  async function splitPicked() {
    if (!splitting || !draft || !raw || !pack || writingSplit) return;
    const unitId = draft.id;
    const { pieceId, meshId, picked } = splitting;
    const cut = cutGroups(raw, meshId, picked, {
      rest: crypto.randomUUID(),
      cut: crypto.randomUUID(),
    });
    if (!cut) return;
    setWritingSplit(true);
    try {
      const written = await addMeshes(unitId, [cut.rest, cut.cut]);
      const rest = written.byId.get(cut.rest.id);
      const made = written.byId.get(cut.cut.id);
      const now = docRef.current;
      if (!rest || !made || now.project?.id !== unitId) return;
      geometry.adopt(written);
      // The piece may have been changed while the file was written.
      if (pieceById(now.project, pieceId)?.meshId !== meshId) return;
      const newId = crypto.randomUUID();
      const meshes = { rest, cut: made };
      now.edit(
        (project) => splitPiece(project, pack, pieceId, meshId, meshes, newId),
        { alone: true },
      );
      if (now.selectedId === pieceId) now.select(newId);
      const next = splitPiece(
        now.project,
        pack,
        pieceId,
        meshId,
        meshes,
        newId,
      );
      const detached = now.project.pieces
        .filter((p) => p.connection && !pieceById(next, p.id)?.connection)
        .map((p) => p.name)
        .join(", ");
      if (detached) {
        void notify({
          title: t`Split piece`,
          body: t`Detached: ${detached}`,
          level: "info",
        });
      }
    } catch (error) {
      void notify({
        title: t`Couldn't split the piece`,
        body: describeError(error),
        level: "error",
      });
    } finally {
      setWritingSplit(false);
    }
  }

  /**
   * Make the pieces one, which keeps the name of `keptId`. The mesh is written
   * before the document changes, as a split does it.
   */
  async function merge(pieceIds: string[], keptId: string) {
    if (!draft || !raw || !pack || writingMerge) return;
    const failed = (body: string) =>
      void notify({
        title: t`Couldn't merge the pieces`,
        body,
        level: "error",
      });
    const made = mergePieces(
      draft,
      pack,
      raw,
      pieceIds,
      keptId,
      crypto.randomUUID(),
    );
    if ("refused" in made) {
      failed(made.refused);
      return;
    }
    setWritingMerge(true);
    try {
      const written = await addMeshes(draft.id, [made.mesh]);
      const now = docRef.current;
      if (now.project?.id !== draft.id) return;
      geometry.adopt(written);
      // Every piece's place is worked into the mesh, so it is only right for the
      // document it was made from.
      if (now.project !== draft) {
        failed(
          t`The unit changed while the pieces were being merged. Try again.`,
        );
        return;
      }
      now.edit((project) => (project === draft ? made.project : project), {
        alone: true,
      });
      now.select(keptId);
    } catch (error) {
      failed(describeError(error));
    } finally {
      setWritingMerge(false);
    }
  }

  // Placing is one anchor at a time: the click is aimed at a spot, and staying
  // armed afterwards would put a second anchor wherever the next click landed.
  function placeAnchor(
    pieceId: string,
    position: [number, number, number],
    facing?: [number, number, number],
  ) {
    edit((project) =>
      addAnchor(project, pieceId, position, crypto.randomUUID(), facing),
    );
    setPlacingAnchor(false);
    // The panel follows the piece the anchor landed on, which is not
    // necessarily the one that was selected when the click was armed.
    setSelectedId(pieceId);
  }

  // Only while armed, so Escape keeps whatever it means everywhere else.
  useEffect(() => {
    if (!placingAnchor) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isShortcut("place-stop", event)) setPlacingAnchor(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [placingAnchor]);

  async function copySelection() {
    const lifted = doc.lift(selectedIds);
    if (!lifted || !draft) return;
    try {
      await navigator.clipboard.writeText(
        serializeClipboardPiece(
          withOwnTextures(lifted, draft),
          draft?.id,
          draft ? openedFrom(draft) : null,
        ),
      );
    } catch (e) {
      void notify({
        title: t`Couldn't copy to the clipboard`,
        body: e instanceof Error ? e.message : String(e),
        level: "error",
      });
    }
  }

  async function pasteClipboard() {
    if (!draft || !pack) return;

    let text: string;
    try {
      text = await navigator.clipboard.readText();
    } catch (e) {
      void notify({
        title: t`Couldn't read the clipboard`,
        body: e instanceof Error ? e.message : String(e),
        level: "error",
      });
      return;
    }

    const knownPartIds = new Set(pack.parts.map((part) => part.id));
    const result = parseClipboardPiece(text, knownPartIds);
    if (!result.ok) {
      void notify({
        title: t`Couldn't paste`,
        body: result.reason,
        level: "error",
      });
      return;
    }
    // Pasting is the other way pieces lifted from a game get into a unit, so it
    // meets the same refusal as adding the module from the inventory.
    const pasted = pastedForUnit(result.piece, draft.id);
    if (refuseLifted(pasted, t`Couldn't paste`)) return;
    try {
      const raw = await pasteIntoUnit(
        draft.id,
        result.piece.sourceUnitId,
        pasted,
      );
      if (raw) geometry.adopt(raw);
    } catch (e) {
      void notify({
        title: t`Couldn't paste`,
        body: describeError(e),
        level: "error",
      });
      return;
    }
    if (result.piece.missingParts.length > 0) {
      const count = result.piece.missingParts.length;
      void notify({
        title: plural(count, {
          one: "Pasted, but # piece isn't in this pack and won't show geometry until reassigned.",
          other:
            "Pasted, but # pieces aren't in this pack and won't show geometry until reassigned.",
        }),
        level: "warning",
      });
    }

    // Read off the document, because the paste may have waited for a change to
    // the unit's file, such as a split, that then made an edit.
    const now = docRef.current;
    if (!now.project) return;
    const inserted = now.insert(
      pasted,
      now.selectedId ?? now.project.rootPieceId,
    );
    if (inserted.rootPieceIds.length === 0) return;
    now.selectMany(inserted.rootPieceIds);
    for (const pieceId of inserted.rootPieceIds)
      queueTwin(pieceId, inserted.held);
  }

  function duplicateSelection() {
    if (!draft) return;
    // The roots of the selection, so a piece selected alongside its own parent
    // is copied once, inside its parent's copy, rather than twice.
    const copies = doc.duplicate(transformRoots(draft, selectedIds));
    if (copies.length > 0) doc.selectMany(copies);
  }

  function mirrorSelection() {
    if (!selectedId) return;
    edit((project) => mirrorPiece(project, selectedId, pack));
  }

  // A copy, because the case this is for is one leg becoming the other and the
  // first leg is meant to stay.
  function mirrorCopyOfSelection() {
    if (!draft || !selectedId) return;
    const copy = mirrorCopy(
      draft,
      selectedId,
      () => crypto.randomUUID(),
      undefined,
      pack,
    );
    if (!copy) return;
    edit(() => copy.project);
    setSelectedId(copy.pieceId);
  }

  /**
   * Flip or mirror the UVs of geometry pieces this fix reaches: the selected
   * piece alone, or every geometry piece in the unit. A part from the pack is
   * skipped either way, since it arrives mapped and has nothing to fix. See
   * `meshFix.ts`.
   *
   * Toggles rather than sets, so a second click on the same scope undoes the
   * first without a trip to the undo button, and a "whole model" pass on a
   * freshly imported unit (where every flag starts unset) still lands every
   * piece on the same, flipped state in one step.
   */
  function fixSelectedUv(kind: "flip" | "mirror", scope: "piece" | "model") {
    edit((project) => {
      let changed = false;
      const pieces = project.pieces.map((piece) => {
        if (piece.meshId === undefined) return piece;
        if (scope === "piece" && piece.id !== selectedId) return piece;
        changed = true;
        return kind === "flip"
          ? { ...piece, uvFlip: !piece.uvFlip }
          : { ...piece, uvMirror: !piece.uvMirror };
      });
      return changed ? { ...project, pieces } : project;
    });
  }

  /** Recompute normals, at the angle the panel's own field currently holds,
   *  for the selected piece alone or for every geometry piece in the unit. */
  function recalcSelectedNormals(scope: "piece" | "model") {
    edit((project) => {
      let changed = false;
      const pieces = project.pieces.map((piece) => {
        if (piece.meshId === undefined) return piece;
        if (scope === "piece" && piece.id !== selectedId) return piece;
        changed = true;
        return { ...piece, normalsAngle };
      });
      return changed ? { ...project, pieces } : project;
    });
  }

  /** Leaving the mode drops the pose being held, and the unit is as it was. */
  function setPosingMode(on: boolean) {
    setPosing(on);
    dispatchPose({ type: "clear" });
    if (on) setPlaying(false);
  }
  /**
   * The Timeline tab holds the action's pose on the playhead for the gizmo to
   * change while it is paused, and lets it go when something plays (#5397). The
   * pose is the draft's start, so pose mode's undo only steps what the gizmo
   * does after it.
   */
  function holdPose(offsets: PoseOffsets | null) {
    if (offsets === null) {
      setPosing(false);
      dispatchPose({ type: "clear" });
      return;
    }
    setPosing(true);
    dispatchPose({ type: "hold", offsets });
  }
  // Playing the preview shows the unit moving by its script, which a held pose
  // would only fight, so starting it leaves the mode.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only starting to play matters
  useEffect(() => {
    if (playing) setPosingMode(false);
  }, [playing]);

  function applyPose(poseId: string) {
    const pose = draft?.poses?.find((candidate) => candidate.id === poseId);
    if (!draft || !pose) return;
    if (!posing) setPosingMode(true);
    dispatchPose({ type: "load", offsets: offsetsOf(pose, draft) });
  }

  // While posing, undo and redo step the pose first, and fall through to the
  // unit's own history once the pose has nothing left to step over. That keeps
  // a saved pose's rename or delete undoable from inside the mode.
  const poseUndo = posing && poseDraft.past.length > 0;
  const poseRedo = posing && poseDraft.future.length > 0;
  const undo = poseUndo ? () => dispatchPose({ type: "undo" }) : doc.undo;
  const redo = poseRedo ? () => dispatchPose({ type: "redo" }) : doc.redo;
  const canUndo = poseUndo || doc.canUndo;
  const canRedo = poseRedo || doc.canRedo;

  useEditShortcuts({
    remove: removeSelected,
    undo,
    redo,
    copy: copySelection,
    paste: pasteClipboard,
    duplicate: duplicateSelection,
    symmetry: () => symmetry.setOn(!symmetry.on),
  });

  function setRole(pieceId: string, role: string | undefined) {
    edit((project) => setPieceRole(project, pieceId, role));
  }

  function renameSelected(name: string) {
    if (!selectedId) return;
    edit((project) => ({
      ...project,
      pieces: project.pieces.map((piece) => {
        if (piece.id !== selectedId) return piece;
        // A deliberate rename overrides whatever name the file it was
        // imported from used, so that preserved original stops applying: see
        // `LegoPiece.originalName` (#2613).
        const { originalName: _dropped, ...rest } = piece;
        return { ...rest, name: normalisePieceName(name) };
      }),
    }));
  }

  // Editor only: `hidden` never reaches the export, so this is the only
  // reducer that touches it. Shown is the absence of the key, not `false`,
  // matching how `role` is dropped rather than written empty above.
  function toggleHidden(pieceId: string) {
    edit((project) => ({
      ...project,
      pieces: project.pieces.map((piece) => {
        if (piece.id !== pieceId) return piece;
        if (piece.hidden) {
          const { hidden: _dropped, ...rest } = piece;
          return rest;
        }
        return { ...piece, hidden: true };
      }),
    }));
  }

  // What a reroll of a generated unit keeps (#3235), for the lock on each row.
  const rerollLocks = useMemo(() => {
    if (!draft?.generated) return null;
    const edited = editedPieces(draft);
    return {
      kept: keptPieces(draft, edited),
      own: new Set(
        draft.pieces
          .filter((piece) => keptByItself(piece, edited))
          .map((piece) => piece.id),
      ),
      edited,
    };
  }, [draft]);

  function toggleLocked(pieceId: string) {
    const kept = rerollLocks?.own.has(pieceId) ?? false;
    edit((project) => setPartLocked(project, pieceId, !kept));
  }

  /**
   * Another part or module like the selected one (#3236). One undo step. A
   * seed typed in the box is used as it is, to remake a result. Left as it
   * shows, the next seed is tried.
   */
  function rerollSelected() {
    if (!draft || !pack || !selected) return;
    const text = seedEntry?.id === selected.id ? seedEntry.text.trim() : "";
    const typed = text === "" ? undefined : Number(text);
    if (typed !== undefined && !Number.isSafeInteger(typed)) {
      void notify({
        title: t`Reroll`,
        body: t`A seed is a whole number.`,
        level: "error",
      });
      return;
    }
    const result = rerollPart(draft, pack, selected.id, {
      modules: compounds,
      symmetry: symmetry.on,
      ...(typed !== undefined ? { seed: typed } : {}),
    });
    if (result.status === "failed") {
      void notify({
        title: t`Reroll`,
        body: result.message,
        level: "error",
      });
      return;
    }
    edit(() => result.project, { alone: true });
    docRef.current.selectMany(result.select);
    setSeedEntry(null);
    const droppedCount = result.droppedAnchors.length;
    const droppedNames = result.droppedAnchors.join(", ");
    const said = [
      droppedCount > 0
        ? plural(droppedCount, {
            one: `Dropped an anchor outside the new part: ${droppedNames}.`,
            other: `Dropped # anchors outside the new part: ${droppedNames}.`,
          })
        : null,
      ...moduleSwapNotes(result, false),
    ].filter(Boolean);
    if (said.length > 0) {
      void notify({ title: t`Reroll`, body: said.join(" "), level: "info" });
    }
  }

  const generatorStyles = useGeneratorStyles();
  /** Keep a style made from this unit beside the ones made by hand (#3238). */
  function createStyle() {
    if (!draft || !pack) return;
    const result = styleFromUnit(draft, pack);
    if (result.status === "refused") {
      void notify({
        title: t`Create a style`,
        body: result.message,
        level: "error",
      });
      return;
    }
    const unitName = draft.name;
    const name = t`${unitName} style`;
    generatorStyles.copy({ id: "", name, ...result.style });
    void notify({
      title: t`Created a style`,
      body: t`It is in the style list under Generate on the Models page.`,
      level: "success",
    });
  }

  const rerollSeed = draft?.generated?.seed ?? 0;
  function reroll() {
    if (!draft || !pack) return;
    const result = rerollUnit(draft, { pack, modules: starterModules(pack) });
    if (result.status === "failed") {
      void notify({
        title: t`Reroll`,
        body: result.message,
        level: "error",
      });
      return;
    }
    // A step of its own, so one undo takes the whole reroll back.
    edit(() => result.unit, { alone: true });
  }

  // The collision panel's two readings, both of which walk every vertex in the
  // unit. Only worked out while that panel is open, so a keystroke anywhere
  // else in the builder does not pay for them.
  const collisionOpen = asideOpen && aside === "collision";
  const joins = useMemo(() => {
    const found = new Map<string, JoinSummary>();
    if (!draft || !pack) return found;
    for (const piece of draft.pieces) {
      const join = describeJoin(draft, pack, piece);
      if (join) found.set(piece.id, join);
    }
    return found;
  }, [draft, pack]);

  const pieceCollisionLua = useMemo(
    () =>
      draft && pack && collisionOpen
        ? buildPieceCollisionScript(draft, bakedPieces(draft, pack, raw).pieces)
        : "",
    [draft, pack, raw, collisionOpen],
  );
  // Whether "Sit on the ground" would move anything. `sitOnGround` hands back
  // the same project when the unit already rests on y = 0 or has no geometry.
  const canGround = useMemo(
    () =>
      draft !== null &&
      pack !== null &&
      sitOnGround(draft, pack, raw) !== draft,
    [draft, pack, raw],
  );
  // Only measured for uneven ground that follows the unit's footprint, since
  // measuring bakes every piece and nothing else here needs it.
  const groundFootprint = useMemo(
    () =>
      draft !== null &&
      pack !== null &&
      groundChoice.id === "uneven" &&
      groundChoice.width === null
        ? footprintWidth(unitBounds(draft, pack, raw))
        : 0,
    [draft, pack, raw, groundChoice.id, groundChoice.width],
  );
  // Kept apart from the upright switch, so flipping it does not lay the
  // ground again.
  const {
    id: groundId,
    degrees: groundDegrees,
    width: groundWidth,
  } = groundChoice;
  const groundSurface = useMemo(
    () =>
      groundShape(
        { id: groundId, degrees: groundDegrees, width: groundWidth },
        groundFootprint,
      ),
    [groundId, groundDegrees, groundWidth, groundFootprint],
  );
  const ground = useMemo(
    () => ({
      choice: groundChoice,
      onChange: setGroundChoice,
      shape: groundSurface,
      up: unitUp(groundSurface, groundChoice.upright),
    }),
    [groundChoice, groundSurface],
  );
  // The piece the viewport puts its collision handles on: whichever is
  // selected while the collision panel is open. Selecting a piece is the whole
  // gesture, rather than a switch on top of it, because picking the thing you
  // want to change is already how everything else in the builder works.
  //
  // Nothing selected leaves them on the unit's own volume, which is also the
  // way back from a piece. See `collisionHandlePieceId` for why the root
  // counts as nothing selected here too.
  const collisionPieceId =
    draft && collisionOpen ? collisionHandlePieceId(draft, selectedId) : null;

  /** Stop the preview. Whatever is on screen describes the unit before a script
   *  change: the presets it just stopped using, or the script it just left. */
  function stopPlayback() {
    setPlaying(false);
    setScriptTimeline(null);
    setLastScriptRun(null);
    setStandIn({ track: null, attachPieces: new Map() });
    setScriptPaused(false);
    setScriptFrame(0);
  }

  /** Stores the unit's own Lua. The first call is the unit taking it over. */
  function changeScript(script: string) {
    stopPlayback();
    edit((project) => ({ ...project, script }));
  }

  /**
   * Imports a Lua unit script into the unit (#643): read back as actions when
   * it is simple enough, kept as the unit's own script when it is not. A game's
   * script brings the library files and definition it reads.
   */
  function importUnitScript(
    lua: string,
    from: {
      includes?: Record<string, string>;
      unitDef?: Record<string, unknown> | null;
    } = {},
  ) {
    if (!draft) return;
    const result = importScript(draft, lua, {
      ...from,
      newId: () => crypto.randomUUID(),
    });
    stopPlayback();
    edit(() => result.project);
    setStrip("script");
    setStripOpen(true);
    void notify({
      title: t`Script imported`,
      body: importSummary(result),
      level: result.unmatched.length > 0 ? "warning" : "success",
    });
  }

  /**
   * Takes the game's compiled script again, for a unit read out of an SDD
   * somebody is still editing. Playback stops for the same reason an edit
   * stops it: what is on screen is no longer what ran.
   */
  function reloadCompiled(compiledScript: LegoCompiledScript) {
    stopPlayback();
    edit((project) => ({ ...project, compiledScript }));
  }

  /** Drops the stored Lua, so the unit goes back to a script generated from
   *  its animation presets. */
  function releaseScript() {
    stopPlayback();
    edit((project) => {
      // Back on a generated script, which is the absence of the key rather
      // than a stored copy of what was generated.
      const { script: _dropped, ...rest } = project;
      return rest;
    });
  }

  // Re-render when a shortcut is rebound, so its tooltip keeps up.
  useShortcutOverrides();

  if (doc.loading || !draft || !pack) {
    // A document that finished loading with nothing to show did not load, and
    // so did the parts library when its own read threw. Everything else here
    // is a read still in flight.
    const failed = (!doc.loading && !draft) || packFailed;
    return (
      <p className="px-6 py-10 text-center text-sm text-muted-foreground">
        {failed ? t`This unit could not be opened.` : t`Opening the unit.`}
      </p>
    );
  }

  // Declared past the guard above, since it measures the unit and there is no
  // pack to measure it against until then.
  const loaded = pack;

  /**
   * Put the unit's aim point somewhere, or hand it back to the bounding box.
   *
   * Shared by the aim panel's fields and by the viewport's drag handles: moving
   * the point drags two other things with it, and neither caller should be the
   * one that has to remember that.
   */
  function setAimPoint(mid: [number, number, number] | null) {
    edit((project) => {
      const bounds = unitBounds(project, loaded, raw);
      const from = aimPoint(project, bounds);
      const to = mid ?? bounds.mid;
      // A volume somebody fitted to the geometry is measured from the aim
      // point, so moving the point would drag it off. Its offsets absorb the
      // move instead.
      const held = project.collisionVolume
        ? {
            ...project,
            collisionVolume: reanchorCollisionVolume(
              project.collisionVolume,
              from,
              to,
            ),
          }
        : project;
      // A pinned radius came out of an imported header and was measured from
      // that header's own mid, so deciding the aim point here makes it stale.
      // Dropping it has the export measure a sphere round the point instead.
      const { radius: _stale, mid: _replaced, ...rest } = held;
      return mid ? { ...rest, mid } : rest;
    });
  }

  // What the drawers below draw parts and compounds with, so picking one is
  // not a guess about how it will actually look once it is on the unit.
  const drawAtlas = unitAtlas(draft, pack.library.atlases).drawWith;

  const selected = draft.pieces.find((piece) => piece.id === selectedId);
  // Empty pieces have no part, so no bounding box to offer pivots from. They
  // are already a bare point, which is its own pivot.
  const selectedPart = selected?.partId
    ? (pack.byId.get(selected.partId) ?? null)
    : null;
  // What the pivot choices are measured from: the part's box, a shape's, or for
  // a lifted piece the box of its mesh.
  const selectedBox = selected ? pieceOwnBox(pack, selected) : undefined;
  const turnsAbout =
    selected && selectedBox ? pivotMenu({ bbox: selectedBox }, selected) : null;
  // A tool that takes clicks on the selected piece is on only while all of this
  // holds, and once one part fails it is forgotten, so it does not come back by
  // itself.
  const canHaveTool = (pieceId: string) =>
    selectedIds.length === 1 &&
    selectedIds[0] === pieceId &&
    selected?.id === pieceId &&
    !isEffectivelyHidden(draft, pieceId) &&
    asideOpen &&
    aside === "pieces" &&
    !playing &&
    !posing &&
    !placingPart &&
    !placingAnchor;
  const pivotPieceId =
    turnsAbout && pivotToolId !== null && canHaveTool(pivotToolId)
      ? pivotToolId
      : null;
  if (pivotToolId !== null && pivotPieceId === null) setPivotTool(null);
  const splitGroups =
    splitting &&
    raw &&
    canHaveTool(splitting.pieceId) &&
    selected?.meshId === splitting.meshId
      ? meshGroups(raw, splitting.meshId)
      : null;
  if (splitting && !splitGroups) setSplitting(null);
  // The texture view ends for anything that needs the 3D view.
  const showTexture =
    textureOpen &&
    imported !== null &&
    (aside === "texture" || aside === "pieces") &&
    !playing &&
    !posing &&
    !placingPart &&
    !placingAnchor &&
    pivotPieceId === null &&
    splitting === null;
  if (textureOpen && !showTexture) setTextureOpen(false);
  function openTexture() {
    stopPlayback();
    setPosingMode(false);
    setPlacingPart(null);
    setPlacingAnchor(false);
    setPivotTool(null);
    setSplitting(null);
    // The Timeline tab holds the unit in a pose, which needs the 3D view.
    if (strip === "timeline") setStrip("script");
    setTextureOpen(true);
  }
  // Whether "whole model" flip, mirror and recalculate normals have anything
  // to reach: an imported unit with every geometry piece deleted has none,
  // same as a unit built out of parts.
  const hasImportedGeometry = draft.pieces.some(
    (piece) => piece.meshId !== undefined,
  );

  const undoShortcut = shortcutLabel("undo");
  const redoShortcut = shortcutLabel("redo");
  const pieceCount = draft.pieces.length;
  const ringCount = selected?.ring?.count ?? 0;

  return (
    // The side panel collapses for the same reason the parts drawer does: a
    // large unit is hard to see with 288px of panel beside it. It leaves no
    // rail behind, so the button that brings it back rides in the chrome
    // already floating over the view.
    <Collapsible asChild open={asideOpen} onOpenChange={setAsideOpen}>
      <div className="flex h-full flex-col">
        <ExportDrawer
          open={exporting}
          onOpenChange={setExporting}
          project={draft}
          pack={pack}
          raw={raw}
          onRemember={(settings) =>
            edit((project) => ({ ...project, ...settings }))
          }
          onStale={setStaleExports}
          onAdopt={(receipts) =>
            edit((project) => ({ ...project, ...receipts }))
          }
          onRememberLoadout={(id, settings, next, written) =>
            edit((project) =>
              recordLoadoutExport(
                { ...project, ...settings },
                id,
                next,
                written,
              ),
            )
          }
          onAdoptLoadout={(id, dir, file) =>
            edit((project) => adoptLoadoutFile(project, id, dir, file))
          }
          onLoadoutUnitName={(id, name) =>
            edit((project) => setLoadoutUnitName(project, id, name))
          }
        />

        <ImportDrawer
          open={importing}
          onOpenChange={setImporting}
          onOpened={(project) => {
            setImporting(false);
            openNewProject(project, navigate).catch((error) =>
              notify({
                title: t`Import a model file`,
                body: describeError(error),
                level: "error",
              }),
            );
          }}
        />

        <BuildPictureDrawer
          open={picturing}
          onOpenChange={setPicturing}
          project={draft}
          capture={doc.capture}
          onTaken={(picture) => edit((project) => ({ ...project, picture }))}
        />

        {selected && selectedPart ? (
          <SwapPartDrawer
            open={swapping}
            onOpenChange={setSwapping}
            pack={pack}
            current={selectedPart}
            atlas={drawAtlas}
            onPick={(part) => changePart(selected.id, part)}
          />
        ) : null}

        {selected?.module ? (
          <SwapModuleDrawer
            open={swappingModule}
            onOpenChange={setSwappingModule}
            modules={swapCandidates(
              compounds,
              selected.module.id,
              compounds.find((c) => c.id === selected.module?.id)?.category,
            )}
            category={
              compounds.find((c) => c.id === selected.module?.id)?.category
            }
            onPick={(module) => changeModule(selected.id, module)}
          />
        ) : null}

        {fitting ? (
          <FitPlanDrawer
            key={proposals}
            project={draft}
            selectedId={selectedId}
            onSelect={setSelectedId}
            proposal={proposal}
            onOpenChange={(open) => {
              setFitting(open);
              if (!open) setProposal(null);
            }}
            onFit={(plan, counts, picks) =>
              edit((project) => fitPlan(project, plan, counts, picks).project)
            }
          />
        ) : null}

        <TestDrawer
          open={testing}
          onOpenChange={setTesting}
          project={draft}
          pack={pack}
          raw={raw}
        />

        <div ref={rowRef} className="flex min-h-0 flex-1">
          {/* min-w-0: a flex child will not shrink below its content otherwise,
            and the Script drawer's toolbar would hold this column wide and
            push the side panel off the window. */}
          <div ref={columnRef} className="flex min-h-0 min-w-0 flex-1 flex-col">
            {/* The unit's chrome floats over the view rather than taking a strip
              off the top of it. The 3D is the point of this screen.

              Hidden rather than unmounted while the drawer covers it, so the
              renderer keeps its context and the camera is where you left it.
              `useCanvas3D` ignores a host with no size, so nothing redraws
              until it comes back. */}
            <div
              className={cn(
                "relative min-h-0 flex-1",
                (showTexture || (stripOpen && stripFull)) && "hidden",
              )}
            >
              <ModelViewport
                showFreeFaces={showFreeFaces}
                onReferenceUnit={setReferenceUnit}
                ground={ground}
                chrome={(banded, corner) => (
                  <>
                    <div className="pointer-events-none flex flex-wrap items-start justify-between gap-3">
                      {/* In bands, in four views (#5410) or a one view too small
                          to hold the chrome (#5414), the card is one line in
                          the band along the top: the unit's name, with the rest
                          of the card a click away. */}
                      <UnitCard
                        compact={banded}
                        name={draft.name}
                        nameField={
                          <Input
                            value={draft.name}
                            onChange={(event) => renameUnit(event.target.value)}
                            aria-label={t`Unit name`}
                            className="h-6 min-w-0 border-transparent bg-transparent px-1 text-sm font-semibold hover:border-border focus-visible:border-border"
                          />
                        }
                      >
                        <div className="min-w-0">
                          <p className="flex items-center gap-1 px-1 text-xs text-muted-foreground">
                            <span className="min-w-0 truncate">
                              {plural(pieceCount, {
                                one: "# piece",
                                other: "# pieces",
                              })}{" "}
                              · <Trans>exports as</Trans>
                            </span>
                            <NameInput
                              value={draft.unitName}
                              onCommit={renameExport}
                              aria-label={t`Export name`}
                              className="h-5 w-40 min-w-0 border-transparent bg-transparent px-1 text-xs hover:border-border focus-visible:border-border"
                            />
                          </p>
                          {/* An imported unit's two textures are in the
                              Texture tab. */}
                          {imported ? null : (
                            <AtlasPicker
                              project={draft}
                              pack={pack}
                              onChange={setAtlas}
                            />
                          )}
                          <UnitGamePicker project={draft} onChange={setGame} />
                          <LoadoutPicker
                            project={draft}
                            selectedId={selectedId}
                            onEdit={edit}
                            pack={pack}
                            raw={raw}
                            capture={doc.capture}
                            moduleNames={moduleNames}
                          />
                        </div>
                      </UnitCard>

                      {/* Icons only, and no card behind them: the same viewport
                    chrome as the toolbars in the other corners, rather than a
                    panel of labelled buttons sitting on top of the model.
                    The view's corner controls hang just under it. */}
                      <div className="ml-auto flex flex-col items-end gap-3">
                        <TooltipProvider delayDuration={300}>
                          <div className="pointer-events-auto ml-auto flex items-center gap-2">
                            <ButtonGroup>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <TipButton
                                    size="icon"
                                    variant="outline"
                                    onClick={undo}
                                    disabled={!canUndo}
                                    aria-label={t`Undo`}
                                  >
                                    <Undo size={14} />
                                  </TipButton>
                                </TooltipTrigger>
                                <TooltipContent side="bottom">
                                  <Trans>Undo ({undoShortcut})</Trans>
                                </TooltipContent>
                              </Tooltip>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <TipButton
                                    size="icon"
                                    variant="outline"
                                    onClick={redo}
                                    disabled={!canRedo}
                                    aria-label={t`Redo`}
                                  >
                                    <Redo size={14} />
                                  </TipButton>
                                </TooltipTrigger>
                                <TooltipContent side="bottom">
                                  <Trans>Redo ({redoShortcut})</Trans>
                                </TooltipContent>
                              </Tooltip>
                            </ButtonGroup>
                            <ButtonGroup>
                              {/* The save status was a word beside this button and is
                          now a dot on it: a mark while there is work not yet on
                          disk, gone once there isn't. The word itself survives
                          in the tooltip, which is where the difference between
                          saving and saved belongs. */}
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <TipButton
                                    size="icon"
                                    variant="outline"
                                    onClick={() => doc.save()}
                                    disabled={doc.saving}
                                    className="relative"
                                    aria-label={t`Save`}
                                  >
                                    <Save size={14} />
                                    {doc.dirty || doc.saving ? (
                                      <span
                                        aria-hidden
                                        className={cn(
                                          "absolute right-1 top-1 size-2 rounded-full bg-amber-500",
                                          doc.saving &&
                                            "motion-safe:animate-pulse",
                                        )}
                                      />
                                    ) : null}
                                  </TipButton>
                                </TooltipTrigger>
                                <TooltipContent side="bottom">
                                  {doc.saving
                                    ? t`Saving`
                                    : doc.dirty
                                      ? t`Unsaved changes - save now`
                                      : t`Saved`}
                                </TooltipContent>
                              </Tooltip>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    size="icon"
                                    variant="outline"
                                    onClick={() => setImporting(true)}
                                    aria-label={t`Import a model file`}
                                  >
                                    <FileUp size={14} />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent side="bottom">
                                  <Trans>Import a model file</Trans>
                                </TooltipContent>
                              </Tooltip>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    size="icon"
                                    variant="outline"
                                    onClick={() => setTesting(true)}
                                    aria-label={t`Test in game`}
                                  >
                                    <Rocket size={14} />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent side="bottom">
                                  <Trans>Test in game</Trans>
                                </TooltipContent>
                              </Tooltip>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    size="icon"
                                    variant="outline"
                                    onClick={() => {
                                      // A selection made after this picks a
                                      // piece, so none is left over from before.
                                      setSelectedId(null);
                                      setProposal(null);
                                      setFitting(true);
                                    }}
                                    aria-label={t`Fit a body plan`}
                                  >
                                    <PersonStanding size={14} />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent side="bottom">
                                  <Trans>Fit a body plan</Trans>
                                </TooltipContent>
                              </Tooltip>
                              {draft.script ? (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button
                                      size="icon"
                                      variant="outline"
                                      disabled={proposing}
                                      onClick={() => void proposeSkeleton()}
                                      aria-label={t`Propose a skeleton`}
                                    >
                                      <Bone size={14} />
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent side="bottom">
                                    <Trans>Propose a skeleton</Trans>
                                  </TooltipContent>
                                </Tooltip>
                              ) : null}
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    size="icon"
                                    variant="outline"
                                    className="relative"
                                    onClick={() => setPicturing(true)}
                                    aria-label={t`Build picture`}
                                  >
                                    <ImageIcon size={14} />
                                    {pictureIsStale(draft) ? (
                                      <span
                                        aria-hidden="true"
                                        className="absolute top-1 right-1 size-2 rounded-full bg-primary"
                                      />
                                    ) : null}
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent side="bottom">
                                  {pictureIsStale(draft)
                                    ? t`Build picture - the unit has changed since it was taken`
                                    : t`Build picture`}
                                </TooltipContent>
                              </Tooltip>
                              {/* Only a unit that came from a file has a model to save
                          back to. One built out of parts has no such file, and
                          Export is the only way it ever leaves the builder. */}
                              {imported ? (
                                <SaveModelPopover
                                  project={draft}
                                  imported={imported}
                                  pack={pack}
                                  raw={raw}
                                />
                              ) : null}
                              {/* The one filled button here, as it was the one filled
                          button before: without its label, colour is what still
                          says this is the thing you are working towards. */}
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    size="icon"
                                    onClick={() => setExporting(true)}
                                    aria-label={t`Export`}
                                  >
                                    <Upload size={14} />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent side="bottom">
                                  <Trans>Export</Trans>
                                </TooltipContent>
                              </Tooltip>
                            </ButtonGroup>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <CollapsibleTrigger asChild>
                                  <Button
                                    size="icon"
                                    variant="outline"
                                    aria-label={
                                      asideOpen
                                        ? t`Hide the side panel`
                                        : t`Show the side panel`
                                    }
                                  >
                                    {asideOpen ? (
                                      <PanelRightClose size={16} />
                                    ) : (
                                      <PanelRightOpen size={16} />
                                    )}
                                  </Button>
                                </CollapsibleTrigger>
                              </TooltipTrigger>
                              <TooltipContent side="bottom">
                                {asideOpen
                                  ? t`Hide the side panel`
                                  : t`Show the side panel`}
                              </TooltipContent>
                            </Tooltip>
                          </div>
                        </TooltipProvider>
                        {corner}
                      </div>
                    </div>

                    {moduleOffers &&
                    (moduleOffers.outdated.length > 0 ||
                      moduleOffers.untracked.length > 0) &&
                    dismissedUpdates !== offerKey ? (
                      <ModuleUpdateBanner
                        updates={moduleOffers.outdated}
                        untracked={moduleOffers.untracked}
                        onUpdate={updateInstance}
                        onMark={markInstanceCurrent}
                        onDismiss={() => setDismissedUpdates(offerKey)}
                      />
                    ) : null}

                    <ProblemErrors problems={problems} />
                  </>
                )}
                document={{
                  pack,
                  raw,
                  project: shown ?? draft,
                  balance,
                  overlap,
                }}
                footprint={{
                  result: footprint,
                  leaveOut: footprintLeaveOut,
                  onLeaveOutChange: setFootprintLeaveOut,
                }}
                problems={{
                  items: problems,
                  statuses: checkStatuses,
                  onSelect: selectProblem,
                }}
                selection={{
                  selectedIds,
                  onSelect: selectPiece,
                  onTransform: transformPiece,
                  onTransformMany: transformPieces,
                  hover,
                }}
                scriptPlayback={{
                  playing,
                  scriptTimeline,
                  scriptPaused,
                  scriptFrame,
                  onScriptFrame: setScriptFrame,
                  standIn: { ...standIn, show: true },
                }}
                effectsAtlas={effectBitmaps.atlas}
                uniformScale={uniformScale}
                onGround={() =>
                  edit((project) => sitOnGround(project, pack, raw))
                }
                canGround={canGround}
                onReady={doc.onCapture}
                pieceActions={{
                  onDuplicate: duplicateSelection,
                  canDuplicate: transformRoots(draft, selectedIds).length > 0,
                  onPaste: () => void pasteClipboard(),
                  // Not for a unit opened from somebody else's model, whose
                  // meshes record nowhere they came from. One imported from
                  // the game maker's own file can (#4360).
                  onSaveAsCompound:
                    imported && !draft?.pieces.some((piece) => piece.ownMesh)
                      ? undefined
                      : (mount, labels) =>
                          void saveSelectionAsCompound(mount, labels),
                  compoundMounts,
                  // A selection holding meshes saves them in a file of its
                  // own. A mesh must record a game or be the maker's own,
                  // since otherwise the module could not be held to a rule.
                  canSaveAsCompound:
                    selectedIds.length > 0 &&
                    !selectedIds
                      .flatMap((pieceId) => descendantIds(draft, pieceId))
                      .some((pieceId) => {
                        const held = pieceById(draft, pieceId);
                        return held?.meshId && !held.lifted && !held.ownMesh;
                      }),
                  onDelete: removeSelected,
                  canDelete: transformRoots(draft, selectedIds).length > 0,
                }}
                symmetry={{
                  on: symmetry.on,
                  onChange: symmetry.setOn,
                  mode: symmetry.mode,
                  onModeChange: symmetry.setMode,
                  count: symmetry.count,
                  // A selected piece that is in a ring has the ring resized too.
                  onCountChange: (count) =>
                    symmetry.setCount(count, selectedId ?? undefined),
                }}
                anchorPlacement={{
                  placingAnchor,
                  onPlaceAnchor: placeAnchor,
                  onCancelAnchor: () => setPlacingAnchor(false),
                }}
                partPlacement={{
                  placing: placingPart,
                  onPlace: placeOnFace,
                  dragView,
                }}
                collisionEditing={{
                  // The panel is where a volume is read and changed, so
                  // opening it is what puts the handles on the volume.
                  // Nothing else has to be switched on, and closing it gives
                  // them back to the pieces. Putting the whole side panel
                  // away closes it too, so the handles never outlive the
                  // thing that explains them.
                  editCollision: collisionOpen,
                  onCollisionChange: (collisionVolume) =>
                    edit((project) => ({ ...project, collisionVolume })),
                  // The selected piece while this panel is open, and null
                  // the rest of the time, which leaves the handles on the
                  // unit's own volume. See `collisionPieceId`.
                  editPieceCollisionId: collisionPieceId,
                  onPieceCollisionVolumeChange: (pieceId, volume) =>
                    edit((project) => ({
                      ...project,
                      pieces: project.pieces.map((piece) =>
                        piece.id === pieceId
                          ? {
                              ...piece,
                              // A dragged box keeps whether anything hits the
                              // piece, which is the switch above it in the
                              // panel and not something a drag has an
                              // opinion about.
                              collision: {
                                hit: piece.collision?.hit !== false,
                                volume,
                              },
                            }
                          : piece,
                      ),
                    })),
                }}
                proportions={
                  asideOpen && aside === "skeleton" && skeletonPlan
                    ? {
                        plan: skeletonPlan,
                        onDrag: (id, value) =>
                          setProportionPreview({ id, value }),
                        onDragEnd: (id, value) =>
                          changeProportions({ [id]: value }),
                      }
                    : undefined
                }
                posing={{
                  on: posing,
                  offsets: poseDraft.offsets,
                  onPose: (pieceId, offset) =>
                    dispatchPose({ type: "set", pieceId, offset }),
                  control: (
                    <PosesPopover
                      project={draft}
                      posing={posing}
                      onPosingChange={setPosingMode}
                      changed={Object.keys(poseDraft.offsets).length > 0}
                      onSave={(name) =>
                        edit(
                          (project) =>
                            savePose(project, {
                              id: crypto.randomUUID(),
                              name,
                              offsets: poseDraft.offsets,
                            }),
                          { alone: true },
                        )
                      }
                      onApply={applyPose}
                      onOverwrite={(poseId) =>
                        edit(
                          (project) =>
                            overwritePose(project, poseId, poseDraft.offsets),
                          { alone: true },
                        )
                      }
                      onRename={(poseId, name) =>
                        edit((project) => renamePose(project, poseId, name), {
                          alone: true,
                        })
                      }
                      onDuplicate={(poseId) =>
                        edit(
                          (project) =>
                            duplicatePose(project, poseId, crypto.randomUUID()),
                          { alone: true },
                        )
                      }
                      onDelete={(poseId) =>
                        edit((project) => deletePose(project, poseId), {
                          alone: true,
                        })
                      }
                      onReset={() =>
                        dispatchPose({ type: "load", offsets: {} })
                      }
                      onAnimate={() => {
                        setAside("animation");
                        setAsideOpen(true);
                        setScrollToActions(true);
                      }}
                    />
                  ),
                }}
                aimPoint={{
                  // The same reasoning, for the marker the aim point panel
                  // is about: opening the panel draws the point it is
                  // describing.
                  showAimPoint: asideOpen && aside === "aim",
                  onAimChange: setAimPoint,
                }}
                pivotTool={{
                  pieceId: pivotPieceId,
                  onChange: movePivot,
                  onStop: () => setPivotTool(null),
                }}
                splitTool={
                  splitting && splitGroups && splitGroups.triangles.length > 1
                    ? {
                        pieceId: splitting.pieceId,
                        groups: splitGroups,
                        picked: splitting.picked,
                        hover: groupHover,
                        onToggle: toggleGroup,
                        onStop: () => setSplitting(null),
                      }
                    : null
                }
                guides={{ onEdit: edit }}
                packResize={
                  imported
                    ? undefined
                    : { onResize: resizeBlock, onResizeShape: resizeShapeBox }
                }
              />
            </div>

            {showTexture && imported ? (
              <div
                className={cn(
                  "relative min-h-0 flex-1",
                  stripOpen && stripFull && "hidden",
                )}
              >
                <TextureView
                  imported={imported}
                  project={draft}
                  raw={raw}
                  selectedIds={selectedIds}
                  onClose={() => setTextureOpen(false)}
                />
              </div>
            ) : null}

            {/* Parts and Compounds are hidden for an imported unit, which has no
              parts to reach for: its UVs point onto its own texture rather than
              onto the pack's sheet, so a part dropped into it would sample the
              wrong image and nothing here could put that right. See
              https://github.com/tomjn/coilbox/issues/712. Script stays, since
              an imported unit is usually the one carrying its game's own.

              Collapsible otherwise: most of a session is spent moving what is
              already there, not reaching for another part. */}
            <div
              id="lego-strip"
              className={cn(
                "relative flex flex-col border-t border-border",
                stripOpen && stripFull ? "min-h-0 flex-1" : "shrink-0",
              )}
              style={
                stripOpen && !stripFull ? { height: stripHeight } : undefined
              }
            >
              {/* On the top edge, over the border, out of the layout. Whatever
                the tabs put in the row below stays where it is. */}
              {stripOpen && !stripFull ? (
                <StripResizer
                  height={stripHeight}
                  onHeight={setStripHeight}
                  columnRef={columnRef}
                  controls="lego-strip"
                />
              ) : null}

              <div className="flex items-center gap-2 px-2 py-1">
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => {
                    setStripOpen(!stripOpen);
                    // Reopening to a drawer still covering the whole window
                    // would read as the model having gone missing.
                    setStripFull(false);
                  }}
                  aria-expanded={stripOpen}
                  aria-label={
                    stripOpen
                      ? effectiveStrip === "script"
                        ? t`Hide the script`
                        : effectiveStrip === "timeline"
                          ? t`Hide the timeline`
                          : t`Hide the parts`
                      : effectiveStrip === "script"
                        ? t`Show the script`
                        : effectiveStrip === "timeline"
                          ? t`Show the timeline`
                          : t`Show the parts`
                  }
                >
                  {stripOpen ? (
                    <ChevronDown size={16} />
                  ) : (
                    <ChevronUp size={16} />
                  )}
                </Button>

                <ButtonGroup>
                  {imported ? null : (
                    <Button
                      size="sm"
                      variant={strip === "inventory" ? "default" : "outline"}
                      onClick={() => {
                        setStrip("inventory");
                        setStripOpen(true);
                      }}
                      aria-pressed={strip === "inventory"}
                    >
                      <Trans>Inventory</Trans>
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant={
                      effectiveStrip === "script" ? "default" : "outline"
                    }
                    onClick={() => {
                      setStrip("script");
                      setStripOpen(true);
                    }}
                    aria-pressed={effectiveStrip === "script"}
                  >
                    <Trans>Script</Trans>
                  </Button>
                  <TooltipProvider delayDuration={300}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <TipButton
                          size="sm"
                          variant={
                            effectiveStrip === "timeline"
                              ? "default"
                              : "outline"
                          }
                          disabled={timelineOff}
                          onClick={() => {
                            setStrip("timeline");
                            setStripOpen(true);
                          }}
                          aria-pressed={effectiveStrip === "timeline"}
                        >
                          <Trans>Timeline</Trans>
                        </TipButton>
                      </TooltipTrigger>
                      {timelineOff ? (
                        <TooltipContent side="top">
                          <Trans>
                            This unit runs its own script, so it has no actions
                            to show. Its motion is in the Script tab.
                          </Trans>
                        </TooltipContent>
                      ) : null}
                    </Tooltip>
                  </TooltipProvider>
                </ButtonGroup>

                {stripOpen && effectiveStrip === "inventory" && pack ? (
                  <InventoryFilters
                    onLoadModuleFile={moduleFiles.loadFile}
                    view={inventoryView}
                    pack={pack}
                    compounds={compounds}
                    showGameUnits
                    className="flex-1"
                  />
                ) : null}

                {stripOpen ? (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="ml-auto"
                    onClick={() => setStripFull(!stripFull)}
                    aria-pressed={stripFull}
                    aria-label={
                      stripFull
                        ? t`Bring the model back`
                        : t`Fill the window with this panel`
                    }
                  >
                    {stripFull ? (
                      <Minimize2 size={16} />
                    ) : (
                      <Maximize2 size={16} />
                    )}
                  </Button>
                ) : null}
              </div>

              {/* Flex, not block: the picker sizes itself with flex-1 and its contents
                are absolutely positioned, so in a block parent it collapses to
                nothing and the panel looks empty. */}
              {stripOpen ? (
                <div className="flex min-h-0 flex-1 border-t border-border">
                  {effectiveStrip === "script" ? (
                    <ScriptTab
                      project={draft}
                      onScriptChange={changeScript}
                      onScriptRelease={releaseScript}
                      onCompiledReload={reloadCompiled}
                      onScriptImport={(lua) => importUnitScript(lua)}
                      lastRun={lastScriptRun}
                    />
                  ) : effectiveStrip === "timeline" ? (
                    <TimelineTab
                      project={draft}
                      actionId={timelineActionId}
                      onActionChange={setTimelineActionId}
                      onEdit={edit}
                      playing={playing}
                      onPlayingChange={setPlaying}
                      scriptTimeline={scriptTimeline}
                      onScriptTimeline={setScriptTimeline}
                      scriptPaused={scriptPaused}
                      onScriptPausedChange={setScriptPaused}
                      scriptFrame={scriptFrame}
                      onScriptFrameChange={setScriptFrame}
                      onRunReplaced={() => {
                        // What the Animation panel's run put beside the unit
                        // describes a run that is no longer on screen.
                        setLastScriptRun(null);
                        setStandIn({ track: null, attachPieces: new Map() });
                      }}
                      pose={{ offsets: poseDraft.offsets, onHold: holdPose }}
                    />
                  ) : pack ? (
                    <InventoryGrids
                      view={inventoryView}
                      pack={pack}
                      compounds={compounds}
                      atlas={drawAtlas}
                      selectedPartId={
                        placingPart && "part" in placingPart
                          ? placingPart.part.id
                          : undefined
                      }
                      onSelectPart={startPlacing}
                      drag={tileDrag}
                      onSwitchPlacingPart={(part) =>
                        setPlacingPart((was) =>
                          was && "part" in was ? { ...was, part } : was,
                        )
                      }
                      onSelectShape={(info) => addStripShape(info)}
                      onInsertModule={startPlacingModule}
                      placingModuleId={
                        placingPart && "module" in placingPart
                          ? placingPart.module.id
                          : undefined
                      }
                      onDeleteModule={(compoundId) =>
                        void deleteCompound(compoundId)
                      }
                      onRenameModule={(compound, name) =>
                        void changeCompound(compound, (now) => ({
                          ...now,
                          name,
                        }))
                      }
                      onCopyModule={saveCompound}
                      onSaveModuleFile={moduleFiles.saveFile}
                      onShareModule={shareModule}
                      onLabelsModule={(compound, labels) =>
                        void changeCompound(compound, (now) =>
                          withLabels(now, labels),
                        )
                      }
                      gameUnits={
                        <GameUnitBrowser
                          project={draft}
                          query={inventoryView.query}
                          onLift={async (module) => {
                            await saveCompound(module);
                          }}
                          onUseScript={importUnitScript}
                        />
                      }
                    />
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          <CollapsibleContent asChild>
            <aside
              id="lego-aside"
              // Never wider than the row and clipped at its own edge, so whatever
              // is inside follows the width the panel gets, not the stored one.
              className="relative flex min-w-0 max-w-full shrink-0 flex-col overflow-x-clip border-l border-border"
              style={{ width: asideWidth }}
            >
              <StripResizer
                orientation="vertical"
                label={t`Resize the side panel`}
                height={asideWidth}
                onHeight={setAsideWidth}
                columnRef={rowRef}
                controls="lego-aside"
                min={MIN_ASIDE_WIDTH}
                max={maxAsideWidth}
                clamp={clampAsideWidth}
              />
              {/* Separate buttons that wrap, not one joined group: up to seven
                  tabs do not fit a panel of an ordinary width, and a joined
                  group can only run off its edge. */}
              {/* biome-ignore lint/a11y/useSemanticElements: a group of buttons that switch the panel, as ButtonGroup is, not a form fieldset */}
              <div
                role="group"
                aria-label={t`Side panel`}
                className="m-2 flex flex-wrap gap-1"
              >
                <Button
                  size="sm"
                  variant={aside === "pieces" ? "default" : "outline"}
                  onClick={() => setAside("pieces")}
                  aria-pressed={aside === "pieces"}
                >
                  <Trans>Pieces</Trans>
                </Button>
                <Button
                  size="sm"
                  variant={aside === "animation" ? "default" : "outline"}
                  onClick={() => setAside("animation")}
                  aria-pressed={aside === "animation"}
                >
                  <Trans>Animation</Trans>
                </Button>
                <Button
                  size="sm"
                  variant={aside === "game" ? "default" : "outline"}
                  onClick={() => setAside("game")}
                  aria-pressed={aside === "game"}
                >
                  <Trans>Game</Trans>
                </Button>
                <Button
                  size="sm"
                  variant={aside === "collision" ? "default" : "outline"}
                  onClick={() => setAside("collision")}
                  aria-pressed={aside === "collision"}
                >
                  <Trans>Collision</Trans>
                </Button>
                <Button
                  size="sm"
                  variant={aside === "aim" ? "default" : "outline"}
                  onClick={() => setAside("aim")}
                  aria-pressed={aside === "aim"}
                >
                  <Trans>Aim</Trans>
                </Button>
                {draft.skeleton ? (
                  <Button
                    size="sm"
                    variant={aside === "skeleton" ? "default" : "outline"}
                    onClick={() => setAside("skeleton")}
                    aria-pressed={aside === "skeleton"}
                  >
                    <Trans>Skeleton</Trans>
                  </Button>
                ) : null}
                {/* Only for a unit imported whole: a parts-pack unit draws
                  with a shared atlas rather than its own two textures, and
                  there is nothing here for it to build. See #2574. */}
                {imported ? (
                  <Button
                    size="sm"
                    variant={aside === "texture" ? "default" : "outline"}
                    onClick={() => setAside("texture")}
                    aria-pressed={aside === "texture"}
                  >
                    <Trans>Texture</Trans>
                  </Button>
                ) : null}
              </div>

              {aside === "texture" && imported ? (
                <TextureBuilderPanel
                  imported={imported}
                  unitName={draft.unitName}
                  onChange={changeTextures}
                  viewing={showTexture}
                  onView={() =>
                    showTexture ? setTextureOpen(false) : openTexture()
                  }
                />
              ) : aside === "skeleton" && skeletonPlan ? (
                <ProportionsPanel
                  project={draft}
                  plan={skeletonPlan}
                  onChange={changeProportions}
                  onTarget={changeTarget}
                  onRemove={removeSkeleton}
                  onReset={resetSkeleton}
                  onPreview={setProportionPreview}
                  preview={proportionPreview}
                />
              ) : aside === "game" ? (
                <GamePanel
                  project={draft}
                  pack={loaded}
                  raw={raw}
                  referenceUnit={referenceUnit}
                  footprint={footprint}
                  onMovementChange={(movement) =>
                    edit(({ movement: _old, ...project }) =>
                      movement ? { ...project, movement } : project,
                    )
                  }
                  onBuiltByChange={(builtBy) =>
                    edit(({ builtBy: _old, ...project }) =>
                      builtBy.length > 0 ? { ...project, builtBy } : project,
                    )
                  }
                  onWorthChange={(worth) =>
                    edit((project) => ({ ...project, worth }))
                  }
                  onBudgetChange={(budget) =>
                    edit(({ budget: _old, ...project }) =>
                      budget === undefined ? project : { ...project, budget },
                    )
                  }
                  onWeaponChange={(pieceId, weapon) =>
                    edit((project) => ({
                      ...project,
                      pieces: project.pieces.map((piece) =>
                        piece.id === pieceId ? { ...piece, weapon } : piece,
                      ),
                    }))
                  }
                />
              ) : aside === "aim" ? (
                <AimPointPanel
                  project={draft}
                  pack={pack}
                  raw={raw}
                  onChange={setAimPoint}
                />
              ) : aside === "collision" ? (
                <CollisionPanel
                  project={draft}
                  pack={pack}
                  raw={raw}
                  onChange={(collisionVolume) =>
                    edit((project) => {
                      if (collisionVolume)
                        return { ...project, collisionVolume };
                      // Back on the derived volume, which is the absence of the key
                      // rather than a stored copy of what was derived.
                      const { collisionVolume: _dropped, ...rest } = project;
                      return rest;
                    })
                  }
                  onPieceCollisionChange={(on) =>
                    edit((project) => {
                      if (on) return { ...project, pieceCollision: true };
                      // Off is the engine's own default, so it is the absence
                      // of the key rather than a stored false.
                      const { pieceCollision: _off, ...rest } = project;
                      return rest;
                    })
                  }
                  onPieceSelectionChange={(on) =>
                    edit((project) => {
                      if (on) return { ...project, pieceSelection: true };
                      const { pieceSelection: _off, ...rest } = project;
                      return rest;
                    })
                  }
                  selectedId={selectedId}
                  onSelectPiece={(pieceId) => setSelectedId(pieceId)}
                  onPieceVolumeChange={(pieceId, collision) =>
                    edit((project) => ({
                      ...project,
                      pieces: project.pieces.map((piece) => {
                        if (piece.id !== pieceId) return piece;
                        if (collision) return { ...piece, collision };
                        // Back on the box the engine measures, which is the
                        // absence of the key rather than a stored copy of it.
                        const { collision: _dropped, ...rest } = piece;
                        return rest;
                      }),
                    }))
                  }
                  pieceScript={pieceCollisionLua}
                />
              ) : aside === "animation" ? (
                <AnimationPanel
                  project={draft}
                  playing={playing}
                  onPlayingChange={setPlaying}
                  onChange={(animations) =>
                    edit((project) => ({ ...project, animations }))
                  }
                  onActionsEdit={edit}
                  timelineRun={scriptTimeline?.action !== undefined}
                  onOpenAction={(id) => {
                    setTimelineActionId(id);
                    setStrip("timeline");
                    setStripOpen(true);
                  }}
                  onScriptTimeline={setScriptTimeline}
                  onScriptRun={setLastScriptRun}
                  pack={loaded}
                  raw={raw}
                  onStandIn={setStandIn}
                  ground={ground}
                  scriptPaused={scriptPaused}
                  onScriptPausedChange={setScriptPaused}
                  scriptFrame={scriptFrame}
                  onScriptFrameChange={setScriptFrame}
                  onShowScript={() => {
                    setStrip("script");
                    setStripOpen(true);
                  }}
                  onBuilderChange={(builder) =>
                    edit((project) => ({ ...project, builder }))
                  }
                  effectsNote={effectBitmaps.note}
                />
              ) : (
                <>
                  <div className="flex items-center gap-1 border-b border-border px-3 py-2">
                    <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      <Trans>Pieces</Trans>
                    </h2>
                    {pack ? (
                      <StyleButton
                        refusal={styleRefusal(draft, pack)}
                        onCreate={createStyle}
                      />
                    ) : null}
                    {pack && draft.generated ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={reroll}
                        aria-label={t`Reroll`}
                        title={t`Reroll the parts that are not locked. Seed ${rerollSeed}`}
                      >
                        <Dices size={14} />
                      </Button>
                    ) : null}
                    {pack && draft.generated ? (
                      <VariantMenu
                        project={draft}
                        pack={pack}
                        projects={projects}
                        ready={!projectsLoading && projectsError === null}
                      />
                    ) : null}
                    {pack && !draft.imported ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={addArm}
                        aria-label={t`Add a build arm`}
                        title={t`Add a build arm with its nozzle and nano point, and the build presets`}
                      >
                        <Wrench size={14} />
                      </Button>
                    ) : null}
                    {pack && !draft.imported ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={addWeapon}
                        aria-label={t`Add a weapon`}
                        title={t`Add a turret with its barrel and muzzle flare, and the aiming and recoil presets`}
                      >
                        <Crosshair size={14} />
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      className={pack ? undefined : "ml-auto"}
                      onClick={addEmpty}
                      title={t`Add an empty piece, which is how flares and aim points are made`}
                    >
                      <Plus size={14} />
                    </Button>
                  </div>

                  <div ref={splitRef} className="flex min-h-0 flex-1 flex-col">
                    <div className="relative min-h-32 flex-1">
                      <div
                        ref={treeScrollRef}
                        className="h-full overflow-y-auto py-1"
                      >
                        <PieceTree
                          project={draft}
                          raw={raw}
                          selectedIds={selectedIds}
                          onSelect={selectPiece}
                          onReparent={reparent}
                          joins={joins}
                          onToggleHidden={toggleHidden}
                          locks={rerollLocks}
                          onToggleLocked={toggleLocked}
                          hover={hover}
                          collapsedIds={collapsedIds}
                          onToggleCollapsed={(pieceId) =>
                            setCollapsedIds((was) => {
                              const next = new Set(was);
                              if (!next.delete(pieceId)) next.add(pieceId);
                              return next;
                            })
                          }
                        />
                      </div>
                      {/* Fades the last row rather than clipping it mid-line, so a
                    partly visible row reads as "more below" rather than a
                    rendering fault. Gone at the end of the list, where there
                    is nothing below and it only dimmed the last row. */}
                      {treeMoreBelow ? (
                        <div
                          aria-hidden
                          className="pointer-events-none absolute inset-x-0 bottom-0 h-7 bg-gradient-to-t from-background to-transparent"
                        />
                      ) : null}
                    </div>

                    {selectedIds.length > 1 ? (
                      <SetPanel
                        project={draft}
                        selectedIds={selectedIds}
                        onSelect={setSelectedId}
                        onReparent={(parentId, pieceIds) =>
                          reparentAll(pieceIds, parentId)
                        }
                        onAlign={(axis, edge) =>
                          arrangeSet({ kind: "align", axis, edge })
                        }
                        onDistribute={(axis) =>
                          arrangeSet({ kind: "distribute", axis })
                        }
                        merging={
                          pack && raw
                            ? {
                                pack,
                                raw,
                                disabled: playing || posing,
                                busy: writingMerge,
                                onMerge: (pieceIds, keptId) =>
                                  void merge(pieceIds, keptId),
                              }
                            : undefined
                        }
                      />
                    ) : selected ? (
                      // The height is the one dragged to, scrolling inside it, and
                      // free to shrink so a stored height never pushes past the
                      // aside's own box over the parts drawer.
                      <div
                        id="lego-details"
                        className="relative flex min-h-0 flex-col border-t border-border"
                        style={
                          detailsOpen ? { height: detailsHeight } : undefined
                        }
                      >
                        {detailsOpen ? (
                          <StripResizer
                            label={t`Resize the details panel`}
                            height={detailsHeight}
                            onHeight={setDetailsHeight}
                            columnRef={splitRef}
                            controls="lego-details"
                            min={MIN_DETAILS_HEIGHT}
                            max={maxDetailsHeight}
                            clamp={clampDetailsHeight}
                          />
                        ) : null}
                        {/* Folds away to give the tree the room, and closes by
                        clearing the selection, which is what the panel is
                        about. */}
                        <div className="flex items-center gap-1 px-1 py-1">
                          <button
                            type="button"
                            onClick={() => setDetailsOpen((open) => !open)}
                            aria-expanded={detailsOpen}
                            className="flex min-w-0 flex-1 items-center gap-1 rounded px-2 py-1 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {detailsOpen ? (
                              <ChevronDown size={14} className="shrink-0" />
                            ) : (
                              <ChevronRight size={14} className="shrink-0" />
                            )}
                            <span className="truncate">{selected.name}</span>
                          </button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-6 w-6 shrink-0"
                            onClick={() => setSelectedId(null)}
                            aria-label={t`Close and deselect`}
                            title={t`Close and deselect`}
                          >
                            <X size={14} />
                          </Button>
                        </div>
                        {detailsOpen ? (
                          <div
                            ref={detailsScrollRef}
                            className="min-h-0 overflow-y-auto px-3 pb-2"
                          >
                            <label
                              className="text-xs text-muted-foreground"
                              htmlFor="lego-piece-name"
                            >
                              <Trans>Name</Trans>
                            </label>
                            <NameInput
                              id="lego-piece-name"
                              value={selected.name}
                              onCommit={renameSelected}
                              className="mt-1"
                            />
                            {selected.lifted ? (
                              <p className="mt-1 text-xs text-muted-foreground">
                                {liftCredit(selected.lifted)}
                              </p>
                            ) : null}

                            <TransformFields
                              piece={selected}
                              onChange={(change) =>
                                transformPiece(selected.id, change)
                              }
                              uniformScale={uniformScale}
                              onUniformScaleChange={setUniformScale}
                            />
                            <PieceSize
                              project={draft}
                              pack={pack}
                              raw={raw}
                              pieceId={selected.id}
                            />
                            <JointLimitFields
                              piece={selected}
                              onChange={(limits) =>
                                edit((project) =>
                                  withLimits(project, selected.id, limits),
                                )
                              }
                            />
                            {selected.shape &&
                            isKnownShapeKind(selected.shape.kind) ? (
                              <ShapeFields
                                key={selected.id}
                                shape={selected.shape}
                                pack={pack}
                                onChange={reshapeSelected}
                              />
                            ) : null}
                            {selected.meshBox ? (
                              <Button
                                size="sm"
                                variant="outline"
                                className="mt-2 w-full"
                                onClick={() =>
                                  edit((project) =>
                                    fitToSteps(
                                      project,
                                      pack,
                                      raw,
                                      selected.id,
                                      partUnit(pack),
                                    ),
                                  )
                                }
                              >
                                <Trans>Fit to steps</Trans>
                              </Button>
                            ) : null}
                            {canMirror(draft, selected.id) ? (
                              <div className="mt-2">
                                <div className="flex items-center gap-1">
                                  <span className="text-xs text-muted-foreground">
                                    <Trans>Mirror</Trans>
                                  </span>
                                  <HelpPopover label={t`About mirroring`}>
                                    <p>
                                      <Trans>
                                        Across the unit's centre line, taking
                                        everything under this piece with it. A
                                        copy is how one leg becomes the other.
                                      </Trans>
                                    </p>
                                  </HelpPopover>
                                </div>
                                <ButtonGroup className="mt-1 flex w-full">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="flex-1"
                                    onClick={mirrorSelection}
                                  >
                                    <FlipHorizontal2 size={14} />{" "}
                                    <Trans>In place</Trans>
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="flex-1"
                                    onClick={mirrorCopyOfSelection}
                                  >
                                    <Copy size={14} /> <Trans>As a copy</Trans>
                                  </Button>
                                </ButtonGroup>
                              </div>
                            ) : null}

                            {/* Only for a unit imported whole: a part from the pack
                        arrives mapped, so there is nothing here for it to fix,
                        and this whole section would be a question with no
                        honest answer for it. See #2575. */}
                            {imported ? (
                              <div className="mt-2">
                                <div className="flex items-center gap-1">
                                  <span className="text-xs text-muted-foreground">
                                    <Trans>Fix UVs and normals</Trans>
                                  </span>
                                  <HelpPopover
                                    label={t`About fixing UVs and normals`}
                                  >
                                    <p>
                                      <Trans>
                                        For a model imported from somewhere
                                        else, whose UVs or lighting arrived
                                        wrong.
                                      </Trans>
                                    </p>
                                  </HelpPopover>
                                </div>
                                <div className="mt-1 grid grid-cols-[1fr_auto_auto] items-center gap-x-1.5 gap-y-1.5">
                                  <span />
                                  <span className="text-center text-[10px] uppercase text-muted-foreground">
                                    <Trans>This piece</Trans>
                                  </span>
                                  <span className="text-center text-[10px] uppercase text-muted-foreground">
                                    <Trans>Whole model</Trans>
                                  </span>

                                  <span className="flex items-center gap-1 text-xs">
                                    <FlipVertical2 size={12} />{" "}
                                    <Trans>Flip UVs</Trans>
                                  </span>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={!canFixMesh(selected)}
                                    onClick={() =>
                                      fixSelectedUv("flip", "piece")
                                    }
                                  >
                                    <Trans>Flip</Trans>
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={!hasImportedGeometry}
                                    onClick={() =>
                                      fixSelectedUv("flip", "model")
                                    }
                                  >
                                    <Trans>Flip</Trans>
                                  </Button>

                                  <span className="flex items-center gap-1 text-xs">
                                    <FlipHorizontal2 size={12} />{" "}
                                    <Trans>Mirror UVs</Trans>
                                  </span>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={!canFixMesh(selected)}
                                    onClick={() =>
                                      fixSelectedUv("mirror", "piece")
                                    }
                                  >
                                    <Trans>Mirror</Trans>
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={!hasImportedGeometry}
                                    onClick={() =>
                                      fixSelectedUv("mirror", "model")
                                    }
                                  >
                                    <Trans>Mirror</Trans>
                                  </Button>

                                  <span className="flex items-center gap-1 text-xs">
                                    <Sparkles size={12} />{" "}
                                    <Trans>Recalc normals</Trans>
                                  </span>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={!canFixMesh(selected)}
                                    onClick={() =>
                                      recalcSelectedNormals("piece")
                                    }
                                  >
                                    <Trans>Fix</Trans>
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={!hasImportedGeometry}
                                    onClick={() =>
                                      recalcSelectedNormals("model")
                                    }
                                  >
                                    <Trans>Fix</Trans>
                                  </Button>
                                </div>
                                <SmoothingAngleField
                                  value={normalsAngle}
                                  onCommit={setNormalsAngle}
                                />
                              </div>
                            ) : null}

                            {selected.id === draft.rootPieceId ? null : (
                              // The same move as dragging a row onto another, for anyone not
                              // using a pointer.
                              <div className="mt-2">
                                <span className="text-xs text-muted-foreground">
                                  <Trans>Hangs off</Trans>
                                </span>
                                <Select
                                  value={selected.parentId ?? draft.rootPieceId}
                                  onValueChange={(parentId) =>
                                    reparent(selected.id, parentId)
                                  }
                                >
                                  <SelectTrigger
                                    size="sm"
                                    className="mt-1 w-full"
                                    aria-label={t`Parent piece`}
                                  >
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {parentOptions(draft, [selected.id]).map(
                                      ({ piece, depth }) => (
                                        <SelectItem
                                          key={piece.id}
                                          value={piece.id}
                                          // Indent on the item, not inside its text: Radix
                                          // mirrors the text into the trigger, and the
                                          // padding would come with it.
                                          style={{
                                            paddingLeft: 8 + depth * 12,
                                          }}
                                        >
                                          {piece.name}
                                        </SelectItem>
                                      ),
                                    )}
                                  </SelectContent>
                                </Select>
                              </div>
                            )}

                            {selected.id === draft.rootPieceId ? null : (
                              <JoinedTo
                                join={joins.get(selected.id) ?? null}
                                onDetach={() => detach(selected.id)}
                                onPlace={(change) =>
                                  placeJoin(selected.id, change)
                                }
                                onBreak={
                                  (draft.animations ?? []).some(
                                    (applied) =>
                                      applied.presetId === BREAK_APART.id,
                                  )
                                    ? (change) => breakJoin(selected.id, change)
                                    : undefined
                                }
                                notice={
                                  joinNotice?.pieceId === selected.id
                                    ? joinNotice.text
                                    : null
                                }
                                showFree={showFreeFaces}
                                onShowFreeChange={setShowFreeFaces}
                              />
                            )}

                            {selected.twin &&
                            pieceById(draft, selected.twin) ? (
                              <div className="mt-2 flex items-center gap-2 text-xs">
                                <span className="text-muted-foreground">
                                  <Trans>Twin</Trans>
                                </span>
                                <span className="min-w-0 flex-1 truncate">
                                  {pieceById(draft, selected.twin)?.name}
                                </span>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-6 px-2 text-xs"
                                  onClick={() =>
                                    edit((project) =>
                                      unpairPiece(project, selected.id),
                                    )
                                  }
                                >
                                  <Trans>Break</Trans>
                                </Button>
                              </div>
                            ) : null}
                            {selected.ring &&
                            ringMembers(draft.pieces, selected.id) ? (
                              <div className="mt-2 flex items-center gap-2 text-xs">
                                <span className="text-muted-foreground">
                                  <Trans>Ring</Trans>
                                </span>
                                <span className="min-w-0 flex-1 truncate">
                                  {plural(ringCount, {
                                    one: "# copy",
                                    other: "# copies",
                                  })}
                                </span>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-6 px-2 text-xs"
                                  onClick={() =>
                                    edit((project) =>
                                      unringPiece(project, selected.id),
                                    )
                                  }
                                >
                                  <Trans>Break</Trans>
                                </Button>
                              </div>
                            ) : null}

                            {selectedPart ? (
                              <div className="mt-2">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="w-full"
                                  onClick={() => {
                                    setSwapNote(null);
                                    setSwapping(true);
                                  }}
                                >
                                  <Trans>Change part</Trans>
                                </Button>
                                {swapNote ? (
                                  <p className="mt-1 text-xs text-muted-foreground">
                                    {swapNote}
                                  </p>
                                ) : null}
                              </div>
                            ) : null}

                            {pack &&
                            rerollRefusal(
                              draft,
                              pack,
                              selected.id,
                              compounds,
                            ) === null ? (
                              <div className="mt-2 flex items-center gap-2">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="flex-1"
                                  onClick={rerollSelected}
                                  title={
                                    selected.module
                                      ? t`Put in another compound part of the same category`
                                      : t`Put in another part of the same shape, colour and size`
                                  }
                                >
                                  <Dices size={14} />
                                  {selected.module ? (
                                    <Trans>Reroll compound part</Trans>
                                  ) : (
                                    <Trans>Reroll part</Trans>
                                  )}
                                </Button>
                                <Input
                                  type="number"
                                  inputMode="numeric"
                                  className="h-8 w-28 text-xs"
                                  aria-label={t`Seed`}
                                  placeholder={t`Seed`}
                                  value={
                                    seedEntry?.id === selected.id
                                      ? seedEntry.text
                                      : (
                                          rerolledSeed(draft, selected.id) ?? ""
                                        ).toString()
                                  }
                                  onChange={(event) =>
                                    setSeedEntry({
                                      id: selected.id,
                                      text: event.target.value,
                                    })
                                  }
                                />
                              </div>
                            ) : null}

                            {selected.module ? (
                              <div className="mt-2">
                                {missingModuleIds.has(selected.module.id) ? (
                                  <p className="mb-1 text-xs text-muted-foreground">
                                    <Trans>Compound part missing</Trans>
                                  </p>
                                ) : null}
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="w-full"
                                  onClick={() => setSwappingModule(true)}
                                >
                                  <Trans>Swap compound part</Trans>
                                </Button>
                              </div>
                            ) : null}

                            {turnsAbout ? (
                              <TurningPoint
                                menu={turnsAbout}
                                pivot={selected.pivot ?? [0, 0, 0]}
                                moving={pivotPieceId === selected.id}
                                disabled={playing || posing}
                                onMovingChange={(moving) => {
                                  if (moving) {
                                    setPlacingAnchor(false);
                                    setPlacingPart(null);
                                    setSplitting(null);
                                  }
                                  setPivotTool(moving ? selected.id : null);
                                }}
                                onChange={(pivot) =>
                                  movePivot(selected.id, pivot)
                                }
                              />
                            ) : null}

                            {selected.meshId &&
                            raw?.byId.has(selected.meshId) ? (
                              <SplitPiece
                                triangles={splitGroups?.triangles ?? null}
                                picked={splitting?.picked ?? NO_GROUPS}
                                hover={groupHover}
                                disabled={playing || posing}
                                busy={writingSplit}
                                onActiveChange={(active) => {
                                  groupHover.set(null);
                                  if (!active || !selected.meshId) {
                                    setSplitting(null);
                                    return;
                                  }
                                  setPlacingAnchor(false);
                                  setPlacingPart(null);
                                  setPivotTool(null);
                                  setSplitting({
                                    pieceId: selected.id,
                                    meshId: selected.meshId,
                                    picked: NO_GROUPS,
                                  });
                                }}
                                onToggle={toggleGroup}
                                onSplit={() => void splitPicked()}
                              />
                            ) : null}

                            <AnchorList
                              piece={selected}
                              connectors={
                                pack ? pieceConnectors(pack, selected) : []
                              }
                              placing={placingAnchor}
                              onPlacingChange={setPlacingAnchor}
                              onAddAtOrigin={() =>
                                edit((project) =>
                                  addAnchor(
                                    project,
                                    selected.id,
                                    selected.pivot ?? [0, 0, 0],
                                    crypto.randomUUID(),
                                  ),
                                )
                              }
                              onChange={(anchorId, change) =>
                                edit((project) =>
                                  updateAnchor(
                                    project,
                                    selected.id,
                                    anchorId,
                                    change,
                                  ),
                                )
                              }
                              onRemove={(anchorId) =>
                                edit((project) =>
                                  removeAnchor(project, selected.id, anchorId),
                                )
                              }
                            />

                            <MountPointList
                              piece={selected}
                              project={draft}
                              connectors={
                                pack
                                  ? pieceConnectors(pack, selected).map(
                                      (c) => ({
                                        id: c.id,
                                        label: faceName(pack, selected, c.id),
                                      }),
                                    )
                                  : []
                              }
                              onMark={(connector) =>
                                pack &&
                                edit((project) =>
                                  markMountPoint(
                                    project,
                                    pack,
                                    selected.id,
                                    connector,
                                  ),
                                )
                              }
                              onChange={(connector, change) =>
                                edit((project) =>
                                  updateMountPoint(
                                    project,
                                    selected.id,
                                    connector,
                                    change,
                                  ),
                                )
                              }
                              onRemove={(connector) =>
                                edit((project) =>
                                  unmarkMountPoint(
                                    project,
                                    selected.id,
                                    connector,
                                  ),
                                )
                              }
                            />

                            <div className="mt-2">
                              <div className="flex items-center gap-1">
                                <span className="text-xs text-muted-foreground">
                                  <Trans>Role</Trans>
                                </span>
                                <HelpPopover label={t`About roles`}>
                                  <p>
                                    <Trans>
                                      What this piece is, so the animation
                                      presets know what to move.
                                    </Trans>
                                  </p>
                                </HelpPopover>
                              </div>
                              <Select
                                value={selected.role ?? NO_ROLE}
                                onValueChange={(role) =>
                                  setRole(
                                    selected.id,
                                    role === NO_ROLE ? undefined : role,
                                  )
                                }
                              >
                                <SelectTrigger
                                  size="sm"
                                  className="mt-1 w-full"
                                  aria-label={t`Animation role`}
                                >
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem
                                    value={NO_ROLE}
                                  >{t`None`}</SelectItem>
                                  {pickerRoles(draft.pieces).map((role) => (
                                    <SelectItem key={role.id} value={role.id}>
                                      {role.label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              {restAngleWarnings(selected).map((warning) => (
                                <p
                                  key={warning}
                                  className="mt-1 text-xs text-amber-500"
                                >
                                  {warning}
                                </p>
                              ))}
                            </div>

                            {pieceKind(selected, raw) === "geometry" ? null : (
                              <div className="mt-2 flex items-center gap-1 text-xs text-muted-foreground">
                                <span>
                                  <Trans>Empty</Trans>
                                </span>
                                <HelpPopover label={t`About empty pieces`}>
                                  <p>{t`Empty, so it carries other pieces and can be an emit point.`}</p>
                                </HelpPopover>
                              </div>
                            )}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </>
              )}
            </aside>
          </CollapsibleContent>
        </div>
      </div>
    </Collapsible>
  );
}
