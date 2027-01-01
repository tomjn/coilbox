import { i18n } from "@lingui/core";
import { msg, plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input, useSetting } from "@picoframe/frame";
import { Channel } from "@tauri-apps/api/core";
import {
  Activity,
  AlertCircle,
  Archive,
  Blend,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  FlipHorizontal2,
  FolderOpen,
  FolderOutput,
  FolderTree,
  Gamepad2,
  Gem,
  Grid3x3,
  Hammer,
  ImageIcon,
  Info,
  Layers,
  ListChecks,
  Loader2,
  MapPin,
  MapPinned,
  Mountain,
  Package,
  PackageCheck,
  Palette,
  Pickaxe,
  Play,
  Scaling,
  Shapes,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Sun,
  Sunrise,
  SwatchBook,
  TreePine,
  Trees,
  VectorSquare,
  Waves,
} from "lucide-react";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { RunLog } from "@/components/RunLog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useWriteRoot } from "@/downloads/config";
import { pieceOfFeature } from "@/lego/indoorPieces";
import { StripResizer } from "@/lego/pages/components/StripResizer";
import { useMoreBelow } from "@/lego/pages/components/useMoreBelow";
import { usePanelHeight, usePanelWidth } from "@/lego/panels";
import { onBeforeExit } from "@/lib/beforeExit";
import { formatList, formatNumber, formatTime } from "@/lib/format";
import { basename, dirname, errorText } from "@/lib/helpers";
import type { MapScene3D } from "@/lib/mapScene";
import { settingsWritten } from "@/lib/storedSetting";
import { useClientSize } from "@/lib/useClientSize";
import { cn } from "@/lib/utils";
import { focusCamera, focusDistance, worldToScene } from "@/placement/scene";
import { describeExit } from "@/play/crash";
import { useUndoRedoKeys } from "@/workshop/history";
import { hasWet, workingRules } from "../autoGround";
import {
  type CompileOpts,
  type CompressionType,
  type DetailMaterials,
  type DetailTiles,
  type FeaturePlacerResult,
  type GroundConverting,
  type LogLine,
  type MapAppearance,
  type MapinfoRead,
  type MapinfoSetting,
  type MapSkybox,
  mcCancel,
  mcCompile,
  mcFileStamps,
  mcInspectProject,
  mcInstallMap,
  mcOpenPath,
  mcPackMap,
  mcProbe,
  mcReadMapinfo,
  mcReadMapinfoForm,
  mcReadMapinfoSettings,
  mcReadMetalLayout,
  mcReadOverlays,
  mcReadSkybox,
  mcReadTeams,
  mcRemoveFeaturePlacer,
  mcRemoveMetalLayout,
  mcRemoveStartBoxes,
  mcSuggestSources,
  mcWriteFeaturePlacer,
  mcWriteFeatures,
  mcWriteMapinfo,
  mcWriteMapOptions,
  mcWriteMetalLayout,
  mcWriteMinimap,
  mcWriteOverlays,
  mcWriteSkybox,
  mcWriteSplats,
  mcWriteStartBoxes,
  type SeaFloor,
} from "../bindings";
import {
  type BeforeStep,
  changeLook,
  type FilledForm,
  type GivenLook,
  isGiven,
  type LookFills,
  mayHaveLava,
  putLook,
  redoLook,
  swapRows,
  typesFor,
  typesOfLook,
  undoLook,
  writtenLook,
} from "../changeLook";
import { hasOwnSky } from "../coilboxSky";
import {
  endsGroup,
  OPEN_AT_FIRST,
  readOpenSections,
  type SectionKey,
  sectionId,
} from "../compileSections";
import { setCompileTitle } from "../compileTitle";
import { CT_OPTIONS } from "../compression";
import { useMapconvConfig } from "../config";
import {
  type CompileDraft,
  type FileHeights,
  type FormDraft,
  useCompileDraft,
} from "../drafts";
import { seaPaint } from "../engineSea";
import { extendDoc, extendStartRows } from "../extendPlaced";
import { NO_FAULTS, placeKey } from "../extractorSpots";
import { plainVents } from "../featureEdits";
import { readPieceModels } from "../featureModels";
import { MANY_FEATURES, MOST_FEATURES } from "../featureRules";
import { middlesOf } from "../floorSnap";
import { isFolderGone, useFolderGone } from "../folderGone";
import {
  defaultGroundDetail,
  type GroundDetail,
  groundChoices,
  groundFiles,
  groundReads,
  readSavedGroundDetail,
} from "../groundDetail";
import { isPainted } from "../groundPaint";
import { useCleanGround } from "../groundPictures";
import { groundUnder } from "../groundUnder";
import { useHeightSource } from "../heightSource";
import { getImageInfo, invalidateImage } from "../imageCache";
import { refreshImages, useImageVersion } from "../imageFiles";
import { featuresOfRooms, withBlocks } from "../indoorFeatures";
import {
  groundSpots,
  indoorSpots,
  outdoorDoc,
  spotPieces,
} from "../indoorSpots";
import { landformsOf, raiseLandforms } from "../landformEdits";
import { landformMaterials } from "../landformPaint";
import { type LayerId, useCompileLayers } from "../layers";
import { withLogLine } from "../logLines";
import {
  kindsOf,
  type Look,
  lookOfSky,
  shownLook,
  skyOf,
  withGroundLook,
} from "../looks";
import {
  featuresOutput,
  groundMarks,
  type Landform,
  type MapDoc,
  type MapFeature,
  type MapPatch,
  type MapPoint,
  type Material,
  type MetalSpot,
  marksOf,
  metalImageOutput,
  type PlacedTile,
  placedMarks,
  placesFeatures,
  type TileLook,
} from "../mapDoc";
import {
  defaultMapinfoDraft,
  fromMapinfoForm,
  type MapinfoDraft,
  NUMBER_DEFAULTS,
  readSavedMapinfo,
  sectionColours,
  toMapinfoForm,
  withFormAppearance,
} from "../mapinfoForm";
import { LOOKUP_PATHS, toSettingEdits } from "../mapinfoSettings";
import { mapNameFromDir } from "../mapName";
import {
  coverMaterials,
  coverOf,
  detailMaterials,
  followsWalls,
  groundMaterials,
  laidMaterials,
  strokesOnto,
  withRemade,
} from "../materialEdits";
import { materialName } from "../materialText";
import {
  copiesOfSpot,
  deleteSpot,
  docSpots,
  type MirrorRule,
  moveSpot,
  placeSpot,
} from "../metalEdits";
import { useImageMetalGrid } from "../metalGrid";
import {
  drawMetalImage,
  metalCells,
  SPOTS_EXTRACTOR_RADIUS,
  SPOTS_MAX_METAL,
  type UnfitSpot,
  type WideSpot,
} from "../metalImage";
import { ENGINE_EXTRACTOR_RADIUS, findSpots, METAL_CELL } from "../metalSpots";
import { makeMinimap } from "../minimapRender";
import { mirrorDoc, mirrorStartRows, rowPoint } from "../mirrorPlaced";
import { useNoFog } from "../noFog";
import { outputFolderProblems } from "../outputFolder";
import {
  isWaiting,
  type LeftOverlay,
  overlaysToWrite,
  removedText,
  skippedText,
  whyLeft,
} from "../overlayFiles";
import { planOverlays, withoutUsedAnswers } from "../overlayPlan";
import {
  copiedPaint,
  mirroredPaint as mirrorPaint,
  movedPaint,
} from "../paintEdits";
import { hasPatchHeights, patchesOf, raisePatches } from "../patchEdits";
import { type Heights, heightsOf } from "../playability";
import { pointFeatures } from "../pointKinds";
import {
  effectiveStarts,
  featuresFaultText,
  groundFaultText,
  type Problem,
  type ProblemPlace,
  unfitSpotText,
} from "../problems";
import { homeOf } from "../projectHome";
import { useProjectMapinfo } from "../projectMapinfo";
import { useMapProjects } from "../projects";
import type { PackageFormat } from "../publishName";
import {
  clearedForRecompile,
  fillSources,
  MIP_KEYS,
  SOURCE_KEYS,
  settleNoclamp,
} from "../recompile";
import {
  DETAIL_PICTURES,
  FORM_FILES,
  grownForm,
  type SizedForm,
  STEP_FIELDS,
  wholeMapFiles,
  withDetail,
} from "../resizeForm";
import {
  isCutOff,
  NOTHING_LOST,
  needsFileStarts,
  resizeDoc,
  resizedBy,
  resizeStartRows,
} from "../resizePlaced";
import { gridOf } from "../roomDraw";
import { floorsOf, placedFloors } from "../roomFloors";
import {
  belowOf,
  chosenBelow,
  hasDrop,
  hasLaidRooms,
  type PlacedRooms,
  piecesOf,
  placedRooms,
  type RoomStyle,
  styleOf,
} from "../roomGround";
import { dropBottom, groundWithRooms, lowestOf } from "../roomHeights";
import { roomLights } from "../roomLights";
import {
  copiedChanges,
  mirroredChanges as mirrorChanges,
  movedChanges,
} from "../sculptedEdits";
import { hasSea, seaFloorOf, withSeaFloor } from "../seaFloor";
import { panoramaJpeg } from "../skyPanorama";
import { compiledHeightGrid, useSourceHeights } from "../sourceHeights";
import { spaceJpeg } from "../spaceSky";
import { START_HIGH, START_LOW, startHeights } from "../startHeights";
import { samplesOf, strokesOf } from "../strokeHeights";
import {
  choseLight,
  choseSky,
  hasStyleLight,
  roomFog,
  STYLE_NAMES,
  styleLook,
  styleOfSky,
} from "../styleLight";
import { PREVIEW_SUN_DIR } from "../sunAngles";
import { asSymmetry, effective } from "../symmetry";
import { symmetryNote } from "../symmetryText";
import { TestPlayStopped, type TestStepId } from "../testPlay";
import { DEFAULT_BLEND } from "../tileBlend";
import { type CutMap, deadlyKind } from "../tileCut";
import { raiseTiles, withAuthorsFeatures, withTiles } from "../tileEdits";
import {
  canCross,
  deadlyType,
  type LookSettings,
  lookMismatches,
  lookSettings,
  mapLook,
  type PageInfo,
  sameJson,
  skyBoxIn,
  withOwnSky,
  withoutSky,
} from "../tileLook";
import { type FeatureSplit, splitFeatures } from "../turnedFeatures";
import {
  type CompileFeatures,
  useCompileFeatures,
} from "../useCompileFeatures";
import { useExtendNotes } from "../useExtendNotes";
import { useFeatureRules } from "../useFeatureRules";
import { useFlatHeights } from "../useFlatHeights";
import { useImportFloor } from "../useImportFloor";
import { useLandformPaint } from "../useLandformPaint";
import { useMakeSymmetric } from "../useMakeSymmetric";
import { useMapDoc } from "../useMapDoc";
import { useMapFileProblems } from "../useMapFileProblems";
import { useMapResize } from "../useMapResize";
import { useMaterials } from "../useMaterials";
import { MIRROR_SETTING, MirrorProvider } from "../useMirror";
import { useMirrorPreview } from "../useMirrorPreview";
import { useProblems } from "../useProblems";
import { useProjectTiles } from "../useProjectTiles";
import { liftOf, useRoomHeights } from "../useRoomHeights";
import { useShore } from "../useShore";
import { hasAny, useStrokes } from "../useStrokes";
import { useTileGround, useTileHeightFile } from "../useTileGround";
import { shownWorld, type World, worldOf } from "../worlds";
import {
  type AdvancedCompileOpts,
  advancedOf,
  CompressionOptions,
  defaultAdvanced,
  HeightmapField,
  HeightRangeOptions,
  MetalmapField,
  MinimapField,
  MipTextureOptions,
  SourceMapsOptions,
  useImageFilters,
} from "./components/AdvancedOptions";
import { AutoGroundSection } from "./components/AutoGroundSection";
import { BarLabel, BarTip } from "./components/BarTip";
import { BoxToolProvider } from "./components/boxToolContext";
import { FeatureGameButton } from "./components/FeatureGameButton";
import { FeatureRulesSection } from "./components/FeatureRulesSection";
import { FilesSection } from "./components/FilesSection";
import { FeatureToolProvider } from "./components/featureToolContext";
import { GroundDetailSection } from "./components/GroundDetailSection";
import { FieldHelp, WIKI } from "./components/Help";
import { LayerSwitches } from "./components/LayerSwitches";
import { LookPicker } from "./components/LookPicker";
import { MakeSymmetricFields } from "./components/MakeSymmetricFields";
import {
  GameplayOptions,
  IdentityOptions,
  MetalOptions,
  SkyOptions,
  StartPositionOptions,
  TerrainHardnessField,
  TerrainTypeOptions,
  WaterOptions,
} from "./components/MapinfoOptions";
import { MapOptionsSection } from "./components/MapOptionsSection";
import { MapPreview3D } from "./components/MapPreview3D";
import { tooManyUnits } from "./components/MapSize";
import { MapSizeSection } from "./components/MapSizeSection";
import { MapToolRail } from "./components/MapToolRail";
import { MaterialsSection } from "./components/MaterialsSection";
import { MeasureToolProvider } from "./components/MeasureToolPanel";
import { MetalTotal } from "./components/MetalTotal";
import {
  useFolderDetailTexture,
  useFolderSplats,
} from "./components/mapDetailTexture";
import { MAP_TOOLS, SELECT_TOOL_ID } from "./components/mapTools";
import { MetalToolProvider } from "./components/metalToolContext";
import { OtherSettings } from "./components/OtherSettings";
import { OutputFolderNotice } from "./components/OutputFolderNotice";
import { PathField } from "./components/PathField";
import {
  CompiledPlayability,
  PlayabilityPanel,
} from "./components/PlayabilityPanel";
import { ProblemsButton } from "./components/ProblemsButton";
import {
  PublishItem,
  PublishPopover,
  type PublishState,
  PublishStatus,
} from "./components/PublishButton";
import { PaintToolProvider } from "./components/paintToolContext";
import { PatchToolProvider } from "./components/patchToolContext";
import { PathToolProvider } from "./components/pathToolContext";
import { PointToolProvider } from "./components/pointToolContext";
import {
  clampPanel,
  clampRow,
  MIN_COLUMN,
  MIN_ROW,
  maxPanel,
  maxRow,
  NARROW,
  OUTPUT_HEIGHT,
  PANEL_WIDTH,
} from "./components/previewLayout";
import {
  ProjectPicturesProvider,
  useProjectPictures,
} from "./components/projectPictures";
import { RoomWeatherSwitch } from "./components/RoomWeatherSwitch";
import { RampToolProvider } from "./components/rampToolContext";
import {
  createRoomPiecesLayer,
  type PieceView,
} from "./components/roomPiecesLayer";
import { RoomToolProvider } from "./components/roomToolContext";
import { SeaFloorSwitch } from "./components/SeaFloorSwitch";
import { type HeightPair, SeaLevelControl } from "./components/SeaLevelControl";
import { Section } from "./components/Section";
import { SettingsNotices } from "./components/SettingsNotices";
import { SettingsPanelButton } from "./components/SettingsPanelButton";
import { StartTable } from "./components/StartTable";
import { SunToolProvider } from "./components/SunToolPanel";
import { SymmetrySection } from "./components/SymmetrySection";
import { SculptToolProvider } from "./components/sculptToolContext";
import {
  TestPlayButton,
  type TestPlayState,
} from "./components/TestPlayButton";
import { TileToolProvider } from "./components/tileToolContext";
import { escapeCloses, pressNow } from "./components/toolKeys";
import { useBoxToolState } from "./components/useBoxToolState";
import { useExtendPreview } from "./components/useExtendPreview";
import { useExtractorChoice } from "./components/useExtractorChoice";
import {
  type LeftOut,
  useFeatureToolState,
} from "./components/useFeatureToolState";
import { useGroundMapSwitches } from "./components/useGroundMapSwitches";
import { useGroundPreview } from "./components/useGroundPreview";
import { PROTECTED_LOOK, useKeptOffTint } from "./components/useKeptOffTint";
import { useMeasureTool } from "./components/useMeasureTool";
import { useMetalLayer } from "./components/useMetalLayer";
import { useMetalSpotEditing } from "./components/useMetalSpotEditing";
import { useNewMapView } from "./components/useNewMapView";
import {
  brushMaterial,
  FIRST_CHOICE,
  isOnFeatures,
  isOnGround,
  type PaintChoice,
  usePaintToolState,
} from "./components/usePaintToolState";
import { usePatchToolState } from "./components/usePatchToolState";
import { usePathToolState } from "./components/usePathToolState";
import { usePointToolState } from "./components/usePointToolState";
import { useRampToolState } from "./components/useRampToolState";
import { useRoomGround } from "./components/useRoomGround";
import { useRoomToolState } from "./components/useRoomToolState";
import { useSceneLayer } from "./components/useSceneLayer";
import { useSculptToolState } from "./components/useSculptToolState";
import { useSettingsPanel } from "./components/useSettingsPanel";
import { useSizeOutline } from "./components/useSizeOutline";
import { useStartComparison } from "./components/useStartComparison";
import { useStartPositionDrag } from "./components/useStartPositionDrag";
import type { StartPos } from "./components/useStartPositionMarkers";
import { useStepHistory } from "./components/useStepHistory";
import { useSunTool } from "./components/useSunTool";
import { useSymmetryLayer } from "./components/useSymmetryLayer";
import { useTerrainLayerSwitches } from "./components/useTerrainLayerSwitches";
import { useTileToolState } from "./components/useTileToolState";
import { useToolHotkeys } from "./components/useToolHotkeys";
import { WorldSelect } from "./components/WorldSelect";

/** Where the outcome of writing or removing one kept file is shown. */
interface KeptFileSetters<T> {
  setFile: (file: T | null) => void;
  setError: (error: string | null) => void;
}

/** Why one action in the Output drawer failed. */
function DrawerError({ message }: { message: string | null | undefined }) {
  if (!message) return null;
  return <p className="mt-2 break-words text-sm text-destructive">{message}</p>;
}

/** How many type names the Features chip's tooltip lists before it counts the
 *  rest. */
const MAX_TYPE_NAMES = 10;

/** The Features chip's tooltip while it is on offer: the types the chosen
 *  game has no model for, and the lines that could not be read. */
function FeatureNote({ features }: { features: CompileFeatures }) {
  const { t } = useLingui();
  const { gameName, unmodelled, errors } = features;
  const shownNames = unmodelled.slice(0, MAX_TYPE_NAMES).join(", ");
  const moreNames = unmodelled.length - MAX_TYPE_NAMES;
  const first = errors[0];
  if (unmodelled.length === 0 && errors.length === 0) return null;
  return (
    <div className="space-y-1">
      {unmodelled.length > 0 && (
        <p>
          {moreNames > 0
            ? t`No model in ${gameName}: ${shownNames} and ${moreNames} more`
            : t`No model in ${gameName}: ${shownNames}`}
        </p>
      )}
      {errors.length > 0 && (
        <p>
          {plural(errors.length, {
            one: `# line or row could not be read: ${first}`,
            other: `# lines or rows could not be read. The first: ${first}`,
          })}
        </p>
      )}
    </div>
  );
}

/** What the mapinfo.lua that a write into `dir` starts from sets: the one in `dir` itself, or
 *  that of `start` while it has none. */
async function readFolderInfo(dir: string, start?: string) {
  // Reading looks in the folder above as well, where a write does not.
  const elsewhere =
    start !== undefined &&
    start !== dir &&
    (await isFolderGone(`${dir}/mapinfo.lua`));
  return mcReadMapinfoForm({ dir: elsewhere ? start : dir });
}

/** What the project's `map_metal_layout.lua` offers before it has been read. */
const NO_LAYOUT = { spots: [] as MetalSpot[], error: null };

/** The amount the Metal tool gives a new spot until another is typed. */
const DEFAULT_METAL_AMOUNT = "2";
/** What `outputs.starrySky` says of stars that took the place of a sky in the map's colours. */
const OVER_SKY = "over sky";

/** Drawn when no spot is. A constant, so the layer is not redrawn for it. */
const NO_SPOTS: MetalSpot[] = [];
const NO_UNFIT: UnfitSpot[] = [];
const NO_WIDE: WideSpot[] = [];

/** What a compile wrote, and from what. */
interface Compiled {
  smfPath: string;
  outDir: string;
  outSuffix: string;
  texture: string;
  /** The terrain tiles in the `.smf`, which the ground detail is written for. */
  tiles?: DetailTiles;
  /** The materials that its ground detail follows. */
  detail: DetailMaterials;
  /** The rooms in it, whose seams are in the ground detail. */
  rooms?: PlacedRooms;
  /** The numbers its spots were drawn for, where the map had no `mapinfo.lua`. */
  spotsMetal?: { maxMetal: number; extractorRadius: number };
  at: Date;
}

/** What the bar says while Test play runs each of its steps. */
const CONVERTING = {
  distribution: msg`Converting the detail distribution.`,
  detailNormals: msg`Converting the normal map.`,
  specular: msg`Converting the specular map.`,
};

const TEST_STEP_RUNNING = {
  compile: msg`Compiling…`,
  write: msg`Writing the map files…`,
  package: msg`Packaging…`,
  install: msg`Installing…`,
  scan: msg`Scanning for the map…`,
  launch: msg`Playing the match…`,
} as const satisfies Record<TestStepId, unknown>;

/** The step a failed Test play is said to have stopped at. */
const TEST_STEP_NAME = {
  compile: msg`Compile`,
  write: msg`Write`,
  package: msg({ message: "Package", context: "package a map" }),
  install: msg`Install`,
  scan: msg`Scan`,
  launch: msg`Start the match`,
} as const satisfies Record<TestStepId, unknown>;

/** A compile. */
interface Run {
  id: string;
  /** Whether it writes what the rules of Automatic features make. */
  forRules: boolean;
  /** Rust knows of it only while it is `in Rust`, and Cancel has no effect after that. */
  phase: "waits" | "begins" | "in Rust" | "ends";
  /** Cancel was pressed, or the page was left. */
  stopped: boolean;
  /** Ends its wait for the rules, which only an open page works out. */
  go: () => void;
}

/** Parse a numeric form string, falling back when empty/invalid. */
function numOr(s: string, fallback: number): number {
  const n = Number(s);
  return s.trim() === "" || Number.isNaN(n) ? fallback : n;
}

const NO_ROADS: Landform[] = [];
const NO_PIECES: MapFeature[] = [];
const NO_PATCHES: MapPatch[] = [];

/** Build a `.smf`/`.smt` from source images via the `mapcompile` sidecar. */
export default function CompilePage() {
  const { t, i18n } = useLingui();
  const TEXTURE_FILTERS = useImageFilters();
  const [cfg, setCfg] = useMapconvConfig();
  const [draft, setDraft] = useCompileDraft();
  const { projects, upsertProject } = useMapProjects();
  const location = useLocation();
  const navigate = useNavigate();

  // Seed from the persisted draft so the form (and its path-driven preview)
  // survives navigation and restarts. The debounced effect below writes it back.
  const [maintexture, setMaintexture] = useState(() => draft.maintexture);
  const [outDir, setOutDir] = useState(() => draft.outDir);
  // The folder the settings are kept for. Not `outDir` once the author chooses
  // a folder that has settings of its own, which a compile there replaces.
  const [home, setHome] = useState(() => draft.home ?? draft.outDir);
  const [outSuffix, setOutSuffix] = useState(() => draft.outSuffix);
  const [ct, setCt] = useState(
    () => draft.ct ?? String(cfg.defaultCompressionType),
  );
  const [advanced, setAdvanced] = useState<AdvancedCompileOpts>(() => ({
    ...defaultAdvanced,
    ...draft.advanced,
  }));
  const [mapinfo, setMapinfo] = useState<MapinfoDraft>(() =>
    readSavedMapinfo(draft.mapinfo),
  );
  // Undefined until changed or written, and the view then shows the map
  // folder's own textures.
  const [groundDetail, setGroundDetail] = useState<GroundDetail | undefined>(
    () => readSavedGroundDetail(draft.ground),
  );
  const [groundAfterCompile, setGroundAfterCompile] = useState(
    () => draft.groundAfterCompile,
  );
  // What the look that the map has took the place of, for the next one to go under it.
  const [givenLook, setGivenLook] = useState(() => draft.givenLook ?? null);
  const [openSections, setOpenSections] = useState(() =>
    readOpenSections(draft.openSections),
  );
  const setSectionOpen = (key: SectionKey, open: boolean) =>
    setOpenSections((now) =>
      now.includes(key) === open
        ? now
        : open
          ? [...now, key]
          : now.filter((one) => one !== key),
    );
  const gridRef = useRef<HTMLDivElement>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const [panelWidth, setPanelWidth] = usePanelWidth(
    "mapconv.compile.panel",
    PANEL_WIDTH,
  );
  // The page's own width, because coilbox's sidebar takes a share of the window.
  const pageWidth = useClientSize(gridRef, true).width;
  const narrow = pageWidth > 0 && pageWidth < NARROW;
  const panelRef = useRef<HTMLElement>(null);
  const [railRef, railMore] = useMoreBelow();
  const settings = useSettingsPanel(narrow, panelRef);
  const beside = settings.open && !narrow;
  const shownPanelWidth =
    pageWidth > 0 ? clampPanel(panelWidth, pageWidth) : panelWidth;
  const [outputOpen, setOutputOpen] = useState(false);
  /** Whether the output was opened by what runs now, and not by the author. */
  const openedForRun = useRef(false);
  const [writeMenuOpen, setWriteMenuOpen] = useState(false);
  const [packageMenuOpen, setPackageMenuOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  // Publish and the Replace prompt open over Package once its menu has shut.
  const packageGroup = useRef<HTMLDivElement>(null);
  const packageArrow = useRef<HTMLButtonElement>(null);
  const [toolId, setToolId] = useState(SELECT_TOOL_ID);
  // The Metal tool's selection, the amount a new spot is given, and the spots
  // the project's own layout file offers.
  const [selectedSpot, setSelectedSpot] = useState<number | null>(null);
  const [amount, setAmount] = useState(DEFAULT_METAL_AMOUNT);
  const [newMark, setNewMark] = useState<string | null>(null);
  const [askedForAmount, setAskedForAmount] = useState(0);
  const [layout, setLayout] = useState<{
    spots: MetalSpot[];
    error: string | null;
  }>(NO_LAYOUT);
  const tool = MAP_TOOLS.find((x) => x.id === toolId) ?? MAP_TOOLS[0];
  const [outputHeight, setOutputHeight] = usePanelHeight(
    "mapconv.compile.output",
    OUTPUT_HEIGHT,
  );
  const [textureInfo, setTextureInfo] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [appearance, setAppearance] = useState<MapAppearance | null>(null);
  /** The picture of the sky that the map's own mapinfo.lua names. */
  const [skybox, setSkybox] = useState<MapSkybox | null>(null);
  const detailSrc = useFolderDetailTexture(maintexture || undefined);
  const splats = useFolderSplats(maintexture || undefined);

  const [running, setRunning] = useState(false);
  const [logLines, setLogLines] = useState<LogLine[]>([]);
  // The folder and name the compile used, kept apart from the form, which stays
  // editable. The mapinfo.lua written afterwards describes this compile.
  const [result, setResult] = useState<Compiled | null>(null);
  // What `result` was compiled from, and whether its vents were left for Lua, so Test play
  // knows when to compile again.
  const compiledFrom = useRef<{ inputs: string; ventsLeft: boolean } | null>(
    null,
  );
  // The features that the last compile left for Lua, with the map file holding the rest.
  // `wrote` says that one since the page opened left some, which undo does not take back.
  const besideFile = useRef<{
    outDir: string;
    features: MapFeature[];
    wrote: boolean;
  } | null>(null);
  const [test, setTest] = useState<TestPlayState>({ state: "idle" });
  // Test play is changing the map's files or the installed archive.
  const testing = test.state === "running" && test.step !== "launch";
  const [publish, setPublish] = useState<PublishState>({ state: "idle" });
  const publishStopping = useRef(false);
  // Publish is changing the map's files or the installed archive, until the
  // upload, which only reads the installed one.
  const publishing = publish.state === "running" && publish.step !== "upload";
  const uploading = publish.state === "running";
  // The archives a test play installed, which it replaces without asking.
  const [testInstalls, setTestInstalls] = useSetting<string[]>(
    "mapconv.testInstalls",
    [],
  );
  const [runError, setRunError] = useState<string | null>(null);
  const [writingMapinfo, setWritingMapinfo] = useState(false);
  /** How often mapinfo.lua has been written since the page opened. */
  const infoWrites = useRef(0);
  /** What undo and redo of a look filled in, for the steps that are left. */
  const lookFills = useRef<LookFills>(new Map());
  const [mapinfoResult, setMapinfoResult] = useState<{
    path: string;
    created: boolean;
    changed: boolean;
  } | null>(null);
  const [mapinfoError, setMapinfoError] = useState<string | null>(null);
  const [mapinfoReadError, setMapinfoReadError] = useState<string | null>(null);
  const [writingSky, setWritingSky] = useState(false);
  const [skyResult, setSkyResult] = useState<{ path: string } | null>(null);
  const [skyError, setSkyError] = useState<string | null>(null);
  // Whether the sky in a folder is the stars that Compile put there, as `outputs.starrySky` has it.
  // That goes with an undo to before the compile.
  const [starsIn, setStarsIn] = useState<Record<string, boolean | string>>({});
  const [writingSplats, setWritingSplats] = useState(false);
  const [splatResult, setSplatResult] = useState<{
    files: string[];
  } | null>(null);
  const [splatError, setSplatError] = useState<string | null>(null);
  const [converting, setConverting] = useState<GroundConverting | null>(null);
  const [writingPlacer, setWritingPlacer] = useState(false);
  const [placer, setPlacer] = useState<FeaturePlacerResult | null>(null);
  const [placerError, setPlacerError] = useState<string | null>(null);
  const [writingLayout, setWritingLayout] = useState(false);
  const [layoutFile, setLayoutFile] = useState<Awaited<
    ReturnType<typeof mcWriteMetalLayout>
  > | null>(null);
  const [layoutFileError, setLayoutFileError] = useState<string | null>(null);
  const [writingBoxes, setWritingBoxes] = useState(false);
  const [boxFile, setBoxFile] = useState<FeaturePlacerResult | null>(null);
  const [boxError, setBoxError] = useState<string | null>(null);
  const [writingOptions, setWritingOptions] = useState(false);
  const [optionsFile, setOptionsFile] = useState<FeaturePlacerResult | null>(
    null,
  );
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [writingOverlays, setWritingOverlays] = useState(false);
  const [overlayFiles, setOverlayFiles] = useState<{
    written: string[];
    removed: string[];
    skipped: LeftOverlay[];
  } | null>(null);
  const [overlaysError, setOverlaysError] = useState<string | null>(null);
  const [packaging, setPackaging] = useState(false);
  const [packageFormat, setPackageFormat] = useSetting<PackageFormat>(
    "mapconv.packageFormat",
    "sd7",
  );
  const [packResult, setPackResult] = useState<{
    path: string;
    files: string[];
  } | null>(null);
  const [packError, setPackError] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installResult, setInstallResult] = useState<{
    path: string;
    replaced: boolean;
    /** Test play has had the engine scan it. */
    scanned?: boolean;
  } | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  // Opens when the maps folder already holds an archive with this name.
  const [replaceOpen, setReplaceOpen] = useState(false);
  // Set while Test play is waiting on that prompt.
  const replaceAnswer = useRef<((replace: boolean) => void) | null>(null);
  // Moves after each thing that writes into the map's folder, so the Files
  // section reads its list again.
  const [filesVersion, setFilesVersion] = useState(0);
  const filesChanged = () => setFilesVersion((v) => v + 1);
  // The sky the output folder's mapinfo.lua names, read again after a write.
  const [outSky, setOutSky] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filesVersion is the trigger to read again
  useEffect(() => {
    setOutSky(null);
    if (!outDir) return;
    let live = true;
    mcReadMapinfo({ path: outDir })
      .then((info) => {
        if (live) setOutSky(info.skyBox ?? null);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [outDir, filesVersion]);
  const mapsRoot = useWriteRoot("maps");
  const [probe, setProbe] = useState<{
    available: boolean;
    compile: boolean;
    decompile: boolean;
  } | null>(null);

  // The decompiled folder Recompile came from. Write mapinfo.lua starts from
  // that map's own mapinfo.lua, so its sky, fog and water survive the recompile.
  const [mapinfoSeed, setMapinfoSeed] = useState<string | null>(
    () => draft.mapinfoSeed ?? null,
  );
  // The decompiled heightmap that Recompile turned no-clamp on for.
  const autoNoclampFor = useRef<string | null>(draft.noclampFor ?? null);
  // The heights read from the map's own files. They follow those files until
  // the author types others.
  const fileHeights = useRef<FileHeights | undefined>(draft.fileHeights);
  // Recompile has not found the folder's images, so the form is not kept.
  const [filling, setFilling] = useState(false);
  const pickCount = useRef(0);
  const [pickId, setPickId] = useState(0);
  /** Takes what the author changed on the form. A field that Map size or Make symmetric
   *  changes too is a step, for undo to take back before it takes back theirs. */
  function changeAdvanced(next: AdvancedCompileOpts) {
    const from = advancedRef.current;
    const noclampFor = autoNoclampFor.current;
    const filled = { ...next, ...startHeights(from, next) };
    const r = settleNoclamp(from, filled, noclampFor);
    autoNoclampFor.current = r.autoFor;
    setAdvanced(r.opts);
    const changed = STEP_FIELDS.filter((key) => r.opts[key] !== from[key]);
    if (changed.length === 0) return;
    const place = (opts: AdvancedCompileOpts, autoFor: string | null) => {
      autoNoclampFor.current = autoFor;
      const fields = Object.fromEntries(changed.map((key) => [key, opts[key]]));
      setAdvanced((a) => ({ ...a, ...fields }));
    };
    const [only] = changed;
    history.push(
      {
        undo: () => place(from, noclampFor),
        redo: () => place(r.opts, r.autoFor),
      },
      changed.length === 1 && (only === "minh" || only === "maxh")
        ? only
        : undefined,
    );
  }
  /** The same for Ground detail, where that is so of the pictures over the whole map. */
  function changeGroundDetail(next: GroundDetail) {
    const from = groundDetail;
    setGroundDetail(next);
    const changed = DETAIL_PICTURES.filter(
      (key) => next[key].file !== (from?.[key].file ?? ""),
    );
    if (changed.length === 0) return;
    const place = (ground: GroundDetail | undefined) =>
      setGroundDetail((now) =>
        withDetail(
          now ?? defaultGroundDetail,
          Object.fromEntries(
            changed.map((key) => [key, ground?.[key].file ?? ""]),
          ),
        ),
      );
    history.push({ undo: () => place(from), redo: () => place(next) });
  }

  /** The compile that was started last. */
  const lastRun = useRef<Run | null>(null);
  const logEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    mcProbe(undefined)
      .then(setProbe)
      .catch(() => {});
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: logLines is the trigger that should re-run the scroll, not read in the body
  useEffect(() => {
    logEndRef.current?.scrollIntoView({ block: "end" });
  }, [logLines]);

  const form = useMemo<FormDraft>(
    () => ({
      maintexture,
      outSuffix,
      ct,
      advanced,
      groundAfterCompile,
      mapinfoSeed,
      givenLook: givenLook ?? undefined,
      openSections,
      // Both refs are written before the fields that go with them.
      noclampFor: autoNoclampFor.current,
      fileHeights: fileHeights.current,
    }),
    [
      maintexture,
      outSuffix,
      ct,
      advanced,
      groundAfterCompile,
      mapinfoSeed,
      givenLook,
      openSections,
    ],
  );
  const keptForm = useMemo(
    () => (outDir === home ? form : { ...form, outDir }),
    [form, outDir, home],
  );
  const kept = useProjectMapinfo(
    home,
    mapinfo,
    groundDetail,
    filling ? undefined : keptForm,
  );
  // Where the settings that the form leaves empty come from while the output folder has no
  // mapinfo.lua: the one written last, or the project's own.
  const seedFrom =
    mapinfoSeed ?? (home !== "" && home !== outDir ? home : undefined);

  // Persist the working draft (debounced — one write after typing settles, not
  // per keystroke). Transient run state (logs, result, probe) is intentionally
  // not persisted. A change still waiting when the page closes is written then.
  const pendingDraft = useRef<CompileDraft | null>(null);
  const saveDraft = useRef(setDraft);
  saveDraft.current = setDraft;
  useEffect(() => {
    const next: CompileDraft = {
      ...form,
      outDir,
      home: home === outDir ? undefined : home,
      mapinfo,
      ground: groundDetail,
    };
    pendingDraft.current = next;
    const id = setTimeout(() => {
      pendingDraft.current = null;
      saveDraft.current(next);
    }, 400);
    return () => clearTimeout(id);
  }, [form, outDir, home, mapinfo, groundDetail]);
  useEffect(() => {
    const flush = () => {
      if (pendingDraft.current) saveDraft.current(pendingDraft.current);
    };
    const stop = onBeforeExit(() => {
      flush();
      return settingsWritten();
    });
    return () => {
      stop();
      flush();
    };
  }, []);

  // The map's name as mapinfo.lua will have it: the Name field, or the output
  // name the writer falls back to.
  const title = mapinfo.name.trim() || outSuffix.trim();
  useEffect(() => setCompileTitle(title), [title]);

  function buildOpts(): CompileOpts {
    const num = (s: string) => (s.trim() === "" ? undefined : Number(s));
    const str = (s: string) => (s.trim() === "" ? undefined : s.trim());
    return {
      maintexture,
      outSuffix: outSuffix.trim(),
      compressionType: Number(ct) as CompressionType,
      noclamp: advanced.noclamp,
      smooth: advanced.smooth,
      heightmap: str(advanced.heightmap),
      // Left out at its default, as the field is only offered for a larger one.
      heightFilter:
        advanced.heightFilter === "nearest" ? undefined : advanced.heightFilter,
      metalmap: str(advanced.metalmap),
      typemap: str(advanced.typemap),
      minimap: str(advanced.minimap),
      vegmap: str(advanced.vegmap),
      shinemap: str(advanced.shinemap),
      features: str(advanced.features),
      mip1: str(advanced.mip1),
      mip2: str(advanced.mip2),
      mip3: str(advanced.mip3),
      maxh: num(advanced.maxh),
      minh: num(advanced.minh),
      th: num(advanced.th),
      ccount: num(advanced.ccount),
    };
  }

  /** How the features go into the map file, and what Lua places besides. */
  async function featureSplit(): Promise<FeatureSplit | null> {
    return featureWay === "smf"
      ? splitFeatures(writtenFeatures, outDir, docFolder, features.readTypes)
      : null;
  }

  /**
   * What a compile reads: the form, the placed features and the source files
   * as they are on disk, since a repainted image keeps its name. Null when the
   * files cannot be looked at.
   */
  async function compileInputs(
    ground: ReturnType<typeof placedGround>,
    split: FeatureSplit | null,
  ): Promise<string | null> {
    const opts = buildOpts();
    const { ventMark, tiles, patches, materials, tileLook } = ground;
    const { tileFeatures, rooms, protectedGround } = ground;
    const paths = [
      ...SOURCE_KEYS.map((k) => opts[k]),
      ...MIP_KEYS.map((k) => opts[k]),
      opts.maintexture,
      ventMark?.picture,
      ...new Set(ventMark?.marks.map((m) => `${docFolder}/${m.picture}`)),
      ...new Set(
        // The names that coilbox gives the pictures of a project's own copy.
        tiles?.tiles.flatMap(({ set, tile }) =>
          ["tileset.json", `${tile}.png`, `${tile}.height.png`].map(
            (file) => `${docFolder}/.tiles/${set}/${file}`,
          ),
        ),
      ),
      ...new Set(
        patches?.patches.flatMap(({ picture, heights }) =>
          [picture, heights].flatMap((path) =>
            path === undefined ? [] : `${docFolder}/${path}`,
          ),
        ),
      ),
      ...new Set(
        [...(materials?.list ?? []), ...(patches?.materials ?? [])].map(
          ({ picture }) => `${docFolder}/${picture}`,
        ),
      ),
    ].filter((p): p is string => !!p);
    try {
      const { stamps } = await mcFileStamps({ paths });
      // The compile itself can change whether LuaGaia runs.
      const placed = split && { ...split, runsGaia: undefined };
      const metalPlaced = drawnMetal ? metalCells(drawnMetal.grid) : null;
      return JSON.stringify([
        opts,
        outDir,
        featureWay,
        placed,
        metalPlaced,
        ventMark,
        tiles,
        patches,
        materials,
        tileLook,
        tileFeatures,
        rooms,
        protectedGround,
        starry,
        stamps,
      ]);
    } catch {
      return null;
    }
  }

  /** The last compile, or null when a new one would not give the same map. */
  async function upToDate(): Promise<Compiled | null> {
    if (!result || compiledFrom.current === null) return null;
    const { inputs, ventsLeft } = compiledFrom.current;
    const split = await featureSplit();
    if ((await compileInputs(placedGround(), split)) !== inputs) return null;
    // Lua that was added or deleted since.
    if (split && split.vents.length > 0 && split.runsGaia !== ventsLeft)
      return null;
    const { stamps } = await mcFileStamps({ paths: [result.smfPath] });
    return stamps[0] ? result : null;
  }

  /** The metal map to compile in place of the form's, when the project has
   *  its spots written as one. Throws when a spot cannot be written. */
  function placedMetalImage() {
    if (!metalFromSpots) return undefined;
    if (!drawnMetal)
      throw new Error(
        t`The texture has not been read yet, so the metal map cannot be drawn.`,
      );
    const [bad] = drawnMetal.unfit;
    if (bad)
      throw new Error(unfitSpotText(mapDoc.doc.metalSpots[bad.index], bad));
    const { grid } = drawnMetal;
    return {
      folder: docFolder,
      width: grid.width,
      height: grid.height,
      cells: metalCells(grid),
    };
  }

  /** The marks Compile stamps on a copy of the texture, when the project has
   *  any: the picked vent mark at each vent with none of its own, and those the
   *  spots and vents carry. */
  function ventStamp() {
    const doc = outdoorDoc(mapDoc.doc, textureInfo);
    const picture = doc.ventMark || undefined;
    const vents = picture
      ? plainVents(doc.features).map(({ x, z }) => ({ x, z }))
      : [];
    const marks = placedMarks(doc);
    if (!docFolder || vents.length + marks.length === 0) return undefined;
    return { folder: docFolder, picture, vents, marks };
  }

  /** What Compile puts on the ground: its cover, the rules over that, the tiles, the patches, the marks, the look and the
   *  names of the features. */
  function placedGround() {
    const tiles = placedTiles();
    const tileLook = placedLook();
    const ventMark = ventStamp();
    // The ground of an imported map with neither is painted already.
    const paint = tiles || tileLook ? seaPaint(look) : undefined;
    return {
      tiles: tiles && {
        ...{ ...tiles, paint },
        ...(mapDoc.doc.tileLook?.shine && { shine: true as const }),
      },
      patches: placedPatches(),
      materials: coverMaterials(mapDoc.doc, docFolder, rules),
      ventMark: ventMark && { ...ventMark, ...(paint && { paint }) },
      tileLook,
      tileFeatures: placedNames(),
      rooms: roomsWithFloors(),
      protectedGround: placedProtected(),
    };
  }

  /** The ground that is painted as protected. */
  function placedProtected() {
    const squares = mapDoc.doc.strokes?.protected;
    return docFolder && squares && hasAny(squares)
      ? { folder: docFolder, squares }
      : undefined;
  }

  /** The names of the features on the map. Compile writes the definitions of those that
   *  came with a tile. */
  function placedNames() {
    if (!docFolder) return undefined;
    // Those on the overlays' points too, which the game puts on the map.
    const { overlays = [] } = mapDoc.doc;
    const names = new Set(
      [...writtenFeatures, ...pointFeatures(overlays)].map(({ name }) => name),
    );
    return {
      ...{ folder: docFolder, names: [...names].sort() },
      ...(rooms && { style: styleOf(rooms) }),
    };
  }

  /** The map as it is now, to cut a terrain tile from. */
  function cutMap(): CutMap {
    const { doc } = mapDoc;
    const opts = buildOpts();
    return {
      source: {
        opts,
        heightConvert: { folder: docFolder, filter: advanced.heightFilter },
        outDir,
        folder: docFolder,
        tiles: doc.tiles ?? [],
        materials: groundMaterials(doc, docFolder, rules),
        patches: patchesOf(doc),
        strokes: placedStrokes(doc),
        ...(doc.landforms && { landforms: doc.landforms }),
        blend: tileBlend,
        distribution: groundDetail?.distribution.file || undefined,
        paint: seaPaint(look),
        ...(seaFloor && { seaFloor }),
        matched: !!doc.tileLook,
        marks: groundMarks(doc),
        features: allFeatures,
        markPictures: doc.markPictures ?? {},
      },
      name: title || basename(docFolder),
      author: mapinfo.author.trim() || (folderInfo?.author ?? ""),
      damage: typedInfo.waterDamage ?? folderInfo?.waterDamage ?? 0,
      deadly: deadlyKind(mapinfo.terrainRows, folderInfo?.terrainTypes),
    };
  }

  /** The terrain tiles Compile puts on copies of the heightmap and texture. */
  function placedTiles() {
    const tiles = mapDoc.doc.tiles ?? [];
    if (!docFolder || tiles.length === 0) return undefined;
    return { folder: docFolder, tiles, blend: tileBlend };
  }

  /** The patches Compile puts on a copy of the texture, what was sculpted and the ramps and
   *  paths, which are laid on the same heights, and the paint over all of it. A sea floor that an import painted has to
   *  be painted for under them too. */
  function placedPatches() {
    const patches = patchesOf(mapDoc.doc);
    const strokes = placedStrokes(mapDoc.doc);
    const landforms = landformsOf(mapDoc.doc);
    const materials = laidMaterials(mapDoc.doc).map((one) => ({
      ...one,
      name: materialName(one),
      ...(followsWalls(one) && { turns: true }),
    }));
    if (!docFolder || (patches.length + landforms.length === 0 && !strokes))
      return undefined;
    return {
      ...{ folder: docFolder, patches, paint: seaPaint(look) },
      ...(strokes && { strokes }),
      ...(landforms.length > 0 && { landforms }),
      ...(materials.length > 0 && { materials }),
    };
  }

  /** What was sculpted and painted, by the names of its files. */
  function placedStrokes(doc: MapDoc) {
    return strokesOf(doc) || isPainted(doc) ? doc.strokes : undefined;
  }

  /** The look the author gave the map, for its tiles or in Sky and light. */
  function placedLook() {
    const { tileLook } = mapDoc.doc;
    const settings = lookSettings(tileLook?.settings);
    if (!docFolder || !settings) return undefined;
    const uncrossable = tileLook?.uncrossable ?? null;
    const ownGround = tileLook?.ownGround;
    return {
      ...{ folder: docFolder, ...settings, uncrossable, ownGround },
      ...(seaFloor && { seaFloor }),
    };
  }

  /** Compiles the map. Resolves to null when it failed or was stopped. */
  async function run(): Promise<Compiled | null> {
    setTest((s) => (s.state === "running" ? s : { state: "idle" }));
    setPublish((s) => (s.state === "running" ? s : { state: "idle" }));
    setRunning(true);
    openedForRun.current = !outputOpen;
    setOutputOpen(true);
    setResult(null);
    setRunError(null);
    setMapinfoResult(null);
    setMapinfoError(null);
    setSkyResult(null);
    setSkyError(null);
    setSplatResult(null);
    setSplatError(null);
    setPlacer(null);
    setPlacerError(null);
    setBoxFile(null);
    setBoxError(null);
    setOptionsFile(null);
    setOptionsError(null);
    setOverlayFiles(null);
    setOverlaysError(null);
    setLayoutFile(null);
    setLayoutFileError(null);
    clearPackage();
    setLogLines([]);
    const job: Run = {
      ...{ id: crypto.randomUUID(), forRules: writesRules },
      ...{ phase: "waits", stopped: false, go: () => {} },
    };
    lastRun.current = job;
    // A compile makes a folder that is not there, which would be a new one in place of the
    // author's drive.
    // What was placed is in the project's own folder.
    const gone = !writesElsewhere
      ? null
      : (await isFolderGone(docFolder))
        ? projectGoneText
        : (await isFolderGone(outDir))
          ? goneText
          : null;
    if (gone !== null) {
      job.phase = "ends";
      if (!job.stopped) setRunError(gone);
      setRunning(false);
      filesChanged();
      return null;
    }
    // Saved now, so that the overlays are still written if the author leaves the page
    // during a first compile. If this fails, the write says so.
    if (hasOverlays) void mapDoc.keepProjectId().catch(() => {});
    const onLog = new Channel<LogLine>();
    onLog.onmessage = (line) => setLogLines((prev) => withLogLine(prev, line));
    // A picture changed since it was read is read again for the view and the checks.
    const changed = await refreshImages();
    if (writesRules && !job.stopped) {
      if (changed) filesChanged();
      // The rules make other features of it, and those are of a later render than this one.
      await new Promise<void>((resolve) => {
        job.go = resolve;
        setAsked((n) => n + 1);
      });
    }
    if (!job.stopped) {
      job.phase = "begins";
      return (writesRules ? latestBuild.current : build)(job, onLog);
    }
    job.phase = "ends";
    setRunning(false);
    return null;
  }

  /** The same for Test play and Publish, which end without a failure where the author
   *  stopped it. */
  async function compileForSteps(): Promise<Compiled | null> {
    const made = await run();
    if (!made && lastRun.current?.stopped) throw new TestPlayStopped();
    return made;
  }

  /** Compiles what this render has. */
  async function build(
    job: Run,
    onLog: Channel<LogLine>,
  ): Promise<Compiled | null> {
    try {
      const opts = buildOpts();
      // Read first, so an image saved during the compile is compiled again.
      compiledFrom.current = null;
      const ground = placedGround();
      if (hasRooms && !textureInfo)
        throw new Error(
          t`The texture has not been read yet, so the rooms cannot be laid.`,
        );
      const split = await featureSplit();
      const inputs = await compileInputs(ground, split);
      // Refused before anything is written, so the spot can be put right.
      const metalImage = placedMetalImage();
      if (featuresFromDoc && ruledWhyNot) throw new Error(ruledWhyNot);
      if (roomsWhyNot) throw new Error(roomsWhyNot);
      // Placed features go in the map file through a file written from them,
      // which the author's own features file never stands in for.
      let compileOpts = opts;
      if (featuresFromDoc === "lua") {
        // Lua places them, so the map file holds none.
        compileOpts = { ...opts, features: undefined };
      } else if (split) {
        const placed = split.inFile;
        const written =
          placed.length > 0
            ? (await mcWriteFeatures({ folder: docFolder, features: placed }))
                .path
            : undefined;
        compileOpts = { ...opts, features: written };
      }
      if (job.stopped) return null;
      job.phase = "in Rust";
      const res = await mcCompile({
        opts: compileOpts,
        metalImage,
        ventMark: ground.ventMark,
        heightConvert: opts.heightmap
          ? { folder: docFolder, filter: advanced.heightFilter }
          : undefined,
        tiles: ground.tiles,
        patches: ground.patches,
        materials: ground.materials,
        tileLook: ground.tileLook,
        tileFeatures: ground.tileFeatures,
        rooms: ground.rooms,
        protectedGround: ground.protectedGround,
        withoutVents:
          split && split.vents.length > 0
            ? {
                folder: docFolder,
                features: split.inFile.filter((f) => !split.vents.includes(f)),
              }
            : undefined,
        outDir,
        runId: job.id,
        onLog,
      });
      job.phase = "ends";
      // The rows are filled before the result shows, so Write mapinfo.lua is
      // never pressed while they still describe an earlier folder.
      await loadTeams(outDir);
      const ventsLeft = res.ventsLeft === true;
      const withLua = (ventsLeft ? split?.vents : split?.withLua) ?? [];
      besideFile.current = {
        outDir,
        features: withLua,
        wrote: withLua.length > 0 || leftSomeForLua(outDir),
      };
      // Kept, so that a later compile takes the list away though all features are gone.
      if (withLua.length > 0)
        mapDoc.amend((now) =>
          now.outputs.turnedFeatures === true
            ? now
            : { ...now, outputs: { ...now.outputs, turnedFeatures: true } },
        );
      // A compile carries on past a file that failed, which shows its own error.
      for (const file of keptFiles(outDir)) {
        if (file.wanted) await file.write(outDir);
        else if (file.asked !== undefined) await file.remove?.(outDir);
      }
      const compiled = {
        smfPath: res.smfPath,
        outDir,
        outSuffix: res.outSuffix,
        texture: opts.maintexture,
        tiles: ground.tiles && {
          folder: ground.tiles.folder,
          tiles: ground.tiles.tiles,
          blend: ground.tiles.blend,
        },
        detail: detailMaterials(mapDoc.doc, docFolder, rules),
        rooms: ground.rooms,
        ...(metalImage &&
          spotsChoose && { spotsMetal: { maxMetal, extractorRadius } }),
        at: new Date(),
      };
      setResult(compiled);
      if (home === "") setHome(outDir);
      compiledFrom.current = inputs === null ? null : { inputs, ventsLeft };
      // Record (or refresh) this map as a project, remembering its compile
      // options and the lobby picture that was written beside the map.
      // A new project compiles into a folder inside its own, so it is found
      // by the folder that holds what was placed.
      upsertProject({
        folderPath: docFolder,
        name: outSuffix.trim() || basename(outDir),
        kind: "compile",
        compileOpts: opts,
        previewPath: maintexture || undefined,
        compiledPicture: res.smfPath.replace(/\.smf$/, ".jpg"),
      });
      if (cfg.rememberDirs)
        setCfg({
          ...cfg,
          lastTextureDir: dirname(maintexture),
          lastOutDir: outDir,
        });
      if (groundAfterCompile === named) setGroundAfterCompile(undefined);
      // Without ground detail a room has no seams, because none is painted.
      if (groundAfterCompile === named || compiled.rooms)
        await writeSplats(compiled);
      await writeStars(compiled);
      return compiled;
    } catch (e) {
      // What Rust says of a run that was stopped is no news to who stopped it.
      if (!job.stopped || job.phase === "ends") setRunError(errorText(e));
      return null;
    } finally {
      job.phase = "ends";
      setRunning(false);
      filesChanged();
    }
  }

  /** Writes one of the files coilbox keeps in the map's folder, and shows how
   *  it went. Resolves to whether it ran. */
  async function writeKeptFile<T>(
    shows: KeptFileSetters<T> & { setWriting: (writing: boolean) => void },
    write: () => Promise<T>,
  ): Promise<boolean> {
    // The archive on disk holds the old file, so it is packaged again.
    clearPackage();
    shows.setWriting(true);
    shows.setFile(null);
    shows.setError(null);
    try {
      shows.setFile(await write());
      return true;
    } catch (e) {
      shows.setError(errorText(e));
      return false;
    } finally {
      shows.setWriting(false);
      filesChanged();
    }
  }

  /** Takes away one of those files, where coilbox wrote it. */
  async function removeKeptFile<T>(
    shows: KeptFileSetters<T>,
    remove: () => Promise<{ removed: string[] }>,
  ) {
    shows.setFile(null);
    shows.setError(null);
    try {
      const done = await remove();
      if (done.removed.length > 0) {
        clearPackage();
        filesChanged();
      }
    } catch (e) {
      shows.setError(errorText(e));
    }
  }

  function writeFeatureLua(dir: string) {
    return writeKeptFile(
      {
        setWriting: setWritingPlacer,
        setFile: setPlacer,
        setError: setPlacerError,
      },
      () => mcWriteFeaturePlacer({ outDir: dir, features: writtenFeatures }),
    );
  }

  /** What the last compile into `dir` left out of the map file, for Lua to place. */
  function leftForLua(dir: string): MapFeature[] {
    const { current } = besideFile;
    return current?.outDir === dir ? current.features : [];
  }

  /** Whether any compile into `dir` did since the page opened. */
  const leftSomeForLua = (dir: string) =>
    besideFile.current?.outDir === dir && besideFile.current.wrote;

  /** Writes those. They are nowhere else in the map, so a list that stays unwritten is a
   *  failure. */
  function writeLeftForLua(dir: string) {
    return writeKeptFile(
      {
        setWriting: setWritingPlacer,
        setFile: setPlacer,
        setError: setPlacerError,
      },
      async () => {
        const done = await mcWriteFeaturePlacer({
          outDir: dir,
          features: leftForLua(dir),
        });
        if (done.kept) throw new Error(done.kept);
        return done;
      },
    );
  }

  function removeFeatureLua(dir: string) {
    return removeKeptFile(
      { setFile: setPlacer, setError: setPlacerError },
      () => mcRemoveFeaturePlacer({ outDir: dir }),
    );
  }

  function writeMetalLayout(dir: string) {
    return writeKeptFile(
      {
        setWriting: setWritingLayout,
        setFile: setLayoutFile,
        setError: setLayoutFileError,
      },
      () => mcWriteMetalLayout({ outDir: dir, spots: mapDoc.doc.metalSpots }),
    );
  }

  function removeMetalLayout(dir: string) {
    return removeKeptFile(
      { setFile: setLayoutFile, setError: setLayoutFileError },
      () => mcRemoveMetalLayout({ outDir: dir }),
    );
  }

  function writeStartBoxes(dir: string) {
    return writeKeptFile(
      {
        setWriting: setWritingBoxes,
        setFile: setBoxFile,
        setError: setBoxError,
      },
      () => mcWriteStartBoxes({ outDir: dir, boxes: mapDoc.doc.startBoxes }),
    );
  }

  function removeStartBoxes(dir: string) {
    return removeKeptFile({ setFile: setBoxFile, setError: setBoxError }, () =>
      mcRemoveStartBoxes({ outDir: dir }),
    );
  }

  /** With `takeOver`, a file coilbox did not write is replaced. */
  function writeMapOptions(
    dir: string,
    options = mapDoc.doc.mapOptions ?? [],
    takeOver = false,
  ) {
    return writeKeptFile(
      {
        setWriting: setWritingOptions,
        setFile: setOptionsFile,
        setError: setOptionsError,
      },
      () => mcWriteMapOptions({ outDir: dir, options, takeOver }),
    );
  }

  /** Writes the point overlays, and takes away the files of those that were renamed or
   *  deleted. `overlayPlan.ts` has the rules. */
  function writeOverlays(dir: string) {
    const { doc, projectId, keepProjectId, amend } = mapDoc;
    const overlays = doc.overlays ?? [];
    return writeKeptFile(
      {
        setWriting: setWritingOverlays,
        setFile: setOverlayFiles,
        setError: setOverlaysError,
      },
      async () => {
        // Asked for before the plan: the document here can be older than the id.
        const id = overlays.length > 0 ? await keepProjectId() : projectId;
        const { files: before } = await mcReadOverlays({ outDir: dir });
        const plan = planOverlays(doc, before, id);
        /** What is there now is shown, and an answer that was used up is dropped. */
        const readAgain = async () => {
          const { files: after } = await mcReadOverlays({ outDir: dir });
          pointTool.setFiles(dir, after);
          amend((now) => withoutUsedAnswers(now, before, after));
        };
        let done: Awaited<ReturnType<typeof mcWriteOverlays>>;
        try {
          done = await mcWriteOverlays({
            outDir: dir,
            project: id ?? "",
            overlays: overlaysToWrite(plan.write),
            removed: plan.remove,
          });
        } catch (e) {
          // A write that failed can have written some of them.
          await readAgain().catch(() => {});
          throw e;
        }
        await readAgain();
        const left = [...plan.inWay].flatMap(([index, file]): LeftOverlay[] =>
          isWaiting(overlays[index], file)
            ? []
            : [{ key: overlays[index].key, why: whyLeft(file, before) }],
        );
        return { ...done, skipped: [...left, ...done.skipped] };
      },
    );
  }

  /** The kept files, in the order they are written. `asked` is what the project
   *  says about the file, so only a project that has chosen can have one to take
   *  away. */
  function keptFiles(dir: string) {
    const { outputs } = mapDoc.doc;
    return [
      {
        wanted: featureWay === "lua" || leftForLua(dir).length > 0,
        asked:
          outputs.features ??
          outputs.turnedFeatures ??
          (leftSomeForLua(dir) || undefined),
        write: featureWay === "lua" ? writeFeatureLua : writeLeftForLua,
        remove: removeFeatureLua,
      },
      {
        wanted: writesLayout,
        asked: outputs.metalLayout,
        write: writeMetalLayout,
        remove: removeMetalLayout,
      },
      {
        wanted: writesBoxes,
        asked: outputs.startBoxes,
        write: writeStartBoxes,
        remove: removeStartBoxes,
      },
      { wanted: writesOptions, write: writeMapOptions },
      {
        wanted:
          hasOverlays ||
          (mapDoc.ready &&
            docFolder !== "" &&
            (mapDoc.doc.deletedOverlays?.length ?? 0) > 0),
        write: writeOverlays,
      },
    ];
  }

  /** Writes every kept file the project wants, stopping at the first that
   *  fails. Resolves to whether they all ran. */
  async function writeKeptFiles(dir: string): Promise<boolean> {
    for (const file of keptFiles(dir))
      if (file.wanted && !(await file.write(dir))) return false;
    return true;
  }

  /**
   * Fills the start position rows from the mapinfo.lua already in the folder, so
   * a team the mapper then removes is told apart from a list never filled in.
   * Rows the user already has are kept. A file that cannot be read leaves the
   * rows as they are and says so, because the page then cannot tell which teams
   * it would be removing.
   */
  async function loadTeams(dir: string) {
    try {
      const { teams } = await mcReadTeams({ outDir: dir });
      if (teams.length === 0) return;
      setMapinfo((m) =>
        m.startRows !== null
          ? m
          : {
              ...m,
              startRows: teams.map((t) => ({
                x: t ? String(t.x) : "",
                z: t ? String(t.z) : "",
              })),
            },
      );
    } catch (e) {
      setMapinfoError(errorText(e));
    }
  }

  /**
   * Recompile: the map info fields become what the decompiled map's
   * mapinfo.lua sets, whatever an earlier map left in them.
   */
  async function loadMapinfo(dir: string, start = dir) {
    const pick = pickCount.current;
    setMapinfo(defaultMapinfoDraft);
    setGroundDetail(undefined);
    setGivenLook(null);
    try {
      const { form } = await readFolderInfo(dir, start);
      if (pick === pickCount.current) setMapinfo(fromMapinfoForm(form));
    } catch (e) {
      if (pick === pickCount.current) setMapinfoReadError(errorText(e));
    }
  }

  /**
   * A project opened from its card: the form gets that project's own map info
   * and ground detail. The draft already holds them for the map last worked on. `given` is
   * what was kept of its look, which is never another project's.
   */
  function openMapinfo(
    dir: string,
    writtenTo = dir,
    given: GivenLook | null = null,
  ) {
    if (dir === (draft.home ?? draft.outDir)) return;
    const own = kept(dir);
    if (!own?.mapinfo) {
      void loadMapinfo(writtenTo, dir);
      return;
    }
    setMapinfo(own.mapinfo);
    setGroundDetail(own.ground);
    setGivenLook(given);
  }

  /** Another output folder chosen by the author, which changes where the map is written and
   *  nothing else. A page that is no project yet becomes one, unless the folder is another
   *  project's. That one keeps its settings until a compile replaces them. */
  function chooseOutDir(dir: string) {
    setOutDir(dir);
    if (home === "" && ownerOf(dir) === null) setHome(dir);
    // The mapinfo.lua written last can be gone with its folder. The next is then started
    // from the project's own.
    const seed = mapinfoSeed;
    if (!seed || seed === home) return;
    mcFileStamps({
      paths: [`${seed}/mapinfo.lua`, `${dirname(seed)}/mapinfo.lua`],
    })
      .then(({ stamps }) => {
        if (stamps.every((stamp) => stamp === null))
          setMapinfoSeed((now) => (now === seed ? null : now));
      })
      .catch(() => {});
  }

  /** The name of the project whose own folder `dir` is, or null for none. One that is off
   *  the list can still have settings kept here. */
  function ownerOf(dir: string): string | null {
    if (dir === "") return null;
    const listed = projects.find(
      (p) => p.folderPath === dir || p.outDir === dir,
    );
    const own = kept(dir);
    return listed?.name ?? (own ? own.form?.outSuffix || basename(dir) : null);
  }

  /**
   * A project opened from its card, as the author left it, compiled or not.
   * Answers false when nothing was kept for its folder, or only what Recompile
   * had not finished filling in.
   */
  function openKept(dir: string, recompiled: boolean): boolean {
    // An older coilbox kept no form, but its draft may hold this map's.
    const last =
      dir === (draft.home ?? draft.outDir) &&
      draft.maintexture !== "" &&
      (!recompiled || draft.advanced.heightmap !== "")
        ? draft
        : undefined;
    const own = kept(dir)?.form ?? last;
    if (!own) return false;
    // As it was chosen, also when it is not there now.
    const writtenTo = own.outDir ?? dir;
    setOutDir(writtenTo);
    setHome(dir);
    setMaintexture(own.maintexture);
    setOutSuffix(own.outSuffix);
    setOpenSections(readOpenSections(own.openSections));
    if (own.ct) setCt(own.ct);
    if (own.groundAfterCompile === dir) setGroundAfterCompile(dir);
    autoNoclampFor.current = own.noclampFor ?? null;
    fileHeights.current = own.fileHeights;
    setAdvanced({ ...defaultAdvanced, ...own.advanced });
    setMapinfoSeed(
      own.mapinfoSeed === undefined && recompiled
        ? dir
        : (own.mapinfoSeed ?? null),
    );
    openMapinfo(dir, writtenTo, own.givenLook);
    return true;
  }

  /** Writes mapinfo.lua. Resolves to whether it was written. */
  async function writeMapinfo(
    compiled: Compiled | null = result,
    info = mapinfo,
  ): Promise<boolean> {
    if (!compiled) return false;
    // The archive on disk holds the old mapinfo.lua, so it is packaged again.
    clearPackage();
    infoWrites.current += 1;
    setGivenLook(writtenLook);
    setWritingMapinfo(true);
    setMapinfoResult(null);
    setMapinfoError(null);
    try {
      // No heights: the writer reads them from the .smf the compile wrote.
      const form = {
        ...toMapinfoForm(info),
        ...(laidRooms && roomFog({ ...pageInfo, draft: info })),
      };
      // The writer's own defaults are not what the spots were drawn for.
      if (folderInfo === null) {
        form.maxMetal ??= compiled.spotsMetal?.maxMetal;
        form.extractorRadius ??= compiled.spotsMetal?.extractorRadius;
      }
      setMapinfoResult(
        await mcWriteMapinfo({
          opts: {
            outDir: compiled.outDir,
            outSuffix: compiled.outSuffix,
            info: form,
            seedFrom,
            other: toSettingEdits(info.other),
          },
        }),
      );
      // The next folder starts from this one.
      if (compiled.outDir !== home || mapinfoSeed)
        setMapinfoSeed(compiled.outDir);
      // The file names the map's picture of the sky, which a new project has
      // had no file to name until now.
      mcReadSkybox({ path: compiled.outDir })
        .then(setSkybox)
        .catch(() => {});
      return true;
    } catch (e) {
      setMapinfoError(errorText(e));
      return false;
    } finally {
      setWritingMapinfo(false);
      filesChanged();
    }
  }

  /**
   * Writes the sky the preview shows into the compiled map as
   * `maps/generated_sky.dds` (#5089). It is built from the compiled map's own
   * `mapinfo.lua`, written from the form first, so its horizon is the fog
   * colour the engine will draw. A map in space gets its stars.
   */
  async function writeSky() {
    if (!result) return;
    clearPackage();
    setWritingSky(true);
    setSkyResult(null);
    setSkyError(null);
    try {
      // Always written first, so the sky follows the form as it is now.
      if (!(await writeMapinfo())) return;
      await putSky(result.outDir, await mcReadMapinfo({ path: result.outDir }));
    } catch (e) {
      setSkyError(errorText(e));
    } finally {
      setWritingSky(false);
      filesChanged();
    }
  }

  /** Writes the stars or the sky of the map's colours. `info` is what `mapinfo.lua` says. */
  async function putSky(dir: string, info: MapAppearance) {
    const jpeg = await (starry ? spaceJpeg() : panoramaJpeg(info));
    setSkyResult(await mcWriteSkybox({ outDir: dir, jpeg: Array.from(jpeg) }));
    setMapinfo(withOwnSky);
    // mapinfo.lua now names the sky, so its earlier status is out of date.
    setMapinfoResult(null);
    keepStars(dir, starry && (stars || (info.skyBox ? OVER_SKY : true)));
  }

  /** Remembers whether the sky in a folder is the stars. */
  function keepStars(dir: string, now: boolean | string) {
    setStarsIn((all) => ({ ...all, [dir]: now }));
    mapDoc.amend((doc) => {
      const { starrySky: last = false, ...outputs } = doc.outputs;
      if (last === now) return doc;
      return {
        ...doc,
        outputs: now ? { ...outputs, starrySky: now } : outputs,
      };
    });
  }

  /** Gives a map in space its stars, and takes them out of one that no longer is. A sky that
   *  the author had coilbox write before the stars comes back. */
  async function writeStars(compiled: Compiled) {
    const { outDir: dir } = compiled;
    if (!starry && !stars) return;
    setWritingSky(true);
    setSkyResult(null);
    setSkyError(null);
    try {
      const old = await mcReadMapinfo({ path: dir });
      const isOurs = !!old.skyBox && !hasOwnSky(old.skyBox);
      const goes = !starry && isOurs && stars !== OVER_SKY;
      if (starry || isOurs) {
        const next = goes ? withoutSky(mapinfo) : mapinfo;
        if (!(await writeMapinfo(compiled, next))) return;
      }
      const info = await mcReadMapinfo({ path: dir });
      if (hasOwnSky(info.skyBox) || goes || !(starry || isOurs))
        keepStars(dir, false);
      else await putSky(dir, info);
    } catch (e) {
      setSkyError(errorText(e));
    } finally {
      setWritingSky(false);
      filesChanged();
    }
  }

  /**
   * Generates splat detail from the compiled heightmap into `maps/` and names
   * it in mapinfo.lua (#5090). mapinfo.lua is written from the form first, as
   * the sky does, so there is a file to name it in.
   */
  async function writeSplats(compiled: Compiled | null = result) {
    if (!compiled) return;
    const chosen = groundDetail ?? defaultGroundDetail;
    clearPackage();
    setSplatResult(null);
    setSplatError(null);
    if (!groundReads(chosen)) {
      setOutputOpen(true);
      setSplatError(
        t`A number in the Ground detail section does not read, so nothing was written.`,
      );
      return;
    }
    setWritingSplats(true);
    setConverting(null);
    // The author's images can take minutes, so the drawer says which.
    if (
      chosen.distribution.file ||
      chosen.detailNormals.file ||
      chosen.specular.file
    )
      setOutputOpen(true);
    try {
      if (!(await writeMapinfo(compiled))) return;
      const onProgress = new Channel<GroundConverting>();
      onProgress.onmessage = setConverting;
      setSplatResult(
        await mcWriteSplats({
          outDir: compiled.outDir,
          outSuffix: compiled.outSuffix,
          texture: compiled.texture || undefined,
          choices: groundChoices(chosen),
          // The author's own distribution replaces what the tiles and the materials carry.
          ...(!chosen.distribution.file && {
            tiles: compiled.tiles,
            ...compiled.detail,
          }),
          rooms: compiled.rooms,
          onProgress,
        }),
      );
      // The view now shows what was written.
      setGroundDetail(chosen);
      setMapinfoResult(null);
    } catch (e) {
      setSplatError(errorText(e));
    } finally {
      setWritingSplats(false);
      filesChanged();
    }
  }

  /** Answers the Replace prompt for Test play, if it is the one asking. */
  function answerReplace(replace: boolean) {
    const answer = replaceAnswer.current;
    replaceAnswer.current = null;
    setReplaceOpen(false);
    answer?.(replace);
  }

  function clearPackage() {
    setPackResult(null);
    setPackError(null);
    setInstallResult(null);
    setInstallError(null);
    answerReplace(false);
  }

  // An archive without mapinfo.lua cannot be loaded, so a compile that has had
  // none written this session gets one first. A mapinfo.lua the user already
  // wrote with the button beside this one is packaged as it is.
  async function packageMap() {
    if (!result) return;
    clearPackage();
    setPackaging(true);
    try {
      // The files are written again, so features moved since the compile are
      // packaged where they are now.
      if (!(await writeKeptFiles(result.outDir))) return;
      if (!mapinfoResult && !(await writeMapinfo())) return;
      await packArchive(result);
    } catch (e) {
      setPackError(errorText(e));
    } finally {
      setPackaging(false);
      filesChanged();
    }
  }

  async function packArchive(compiled: Compiled): Promise<string> {
    const packed = await mcPackMap({
      outDir: compiled.outDir,
      outSuffix: compiled.outSuffix,
      format: packageFormat,
    });
    setPackResult(packed);
    return packed.path;
  }

  /** Test play's Write step: every file coilbox keeps in the map's folder. */
  async function writeForTest(compiled: Compiled): Promise<boolean> {
    const { outDir: dir } = compiled;
    if (!(await writeKeptFiles(dir))) return false;
    return writeMapinfo(compiled);
  }

  async function packForTest(compiled: Compiled): Promise<string | null> {
    setPackaging(true);
    try {
      return await packArchive(compiled);
    } catch (e) {
      setPackError(errorText(e));
      return null;
    } finally {
      setPackaging(false);
      filesChanged();
    }
  }

  /**
   * Test play's Install step. An archive it did not install is replaced only
   * once the author says so. Resolves to null when they do not.
   */
  async function installForTest(
    sdzPath: string,
    own: string[],
  ): Promise<string | null> {
    const rootPath = mapsRoot.path;
    if (!rootPath) {
      throw new Error(
        t`No maps folder is set, so there is nowhere to install to. Add a content folder in Settings.`,
      );
    }
    const opts = { sdzPath, rootPath, own };
    let done = await mcInstallMap({ ...opts, replace: false });
    if (!done.installed) {
      if (!own.includes(done.path)) {
        const replace = await new Promise<boolean>((resolve) => {
          replaceAnswer.current = resolve;
          setReplaceOpen(true);
        });
        if (!replace) return null;
      }
      done = await mcInstallMap({ ...opts, replace: true });
    }
    setInstallResult(done);
    return done.path;
  }

  async function installMap(replace: boolean) {
    if (!packResult || !mapsRoot.path) return;
    setInstalling(true);
    setInstallError(null);
    try {
      const r = await mcInstallMap({
        sdzPath: packResult.path,
        rootPath: mapsRoot.path,
        replace,
      });
      setReplaceOpen(!r.installed);
      if (r.installed) {
        setInstallResult(r);
        // The author has now installed it themselves.
        if (testInstalls.includes(r.path)) {
          setTestInstalls(testInstalls.filter((p) => p !== r.path));
        }
      }
    } catch (e) {
      setReplaceOpen(false);
      setInstallError(errorText(e));
    } finally {
      setInstalling(false);
    }
  }

  async function cancel() {
    const job = lastRun.current;
    if (!job || job.phase === "ends") return;
    job.stopped = true;
    job.go();
    // It can get there before the compile does, and is then asked again.
    while (job.phase === "in Rust") {
      try {
        if ((await mcCancel({ runId: job.id })).cancelled) return;
      } catch {
        // the run promise settles with its own error
        return;
      }
      await new Promise((resolve) => setTimeout(resolve));
    }
  }

  // On texture pick, auto-prefill any empty optional fields from conventional
  // siblings in the same folder (heightmap.png, metalmap.png, …). Never
  // overwrites a field the user already set.
  // `fromDecompile` (Recompile) replaces the sources and height range instead,
  // and leaves clamping off for the decompiled heightmap.
  async function pickTexture(path: string, fromDecompile = false) {
    // The lookups below settle later. A newer pick makes their answers stale.
    const pick = ++pickCount.current;
    const stale = () => pick !== pickCount.current;
    setPickId(pick);
    setMaintexture(path);
    setTextureInfo(null);
    setMapinfoSeed(fromDecompile ? dirname(path) : null);
    setMapinfoReadError(null);
    if (fromDecompile) {
      autoNoclampFor.current = null;
      setAdvanced(clearedForRecompile);
    }
    setFilling(fromDecompile && path !== "");
    if (!path) return;
    try {
      const s = await mcSuggestSources({ texturePath: path });
      if (stale()) return;
      if (fromDecompile && s.heightmap) autoNoclampFor.current = s.heightmap;
      // A decompiled map has its heights in its own files. Any that are beside
      // another texture still go before these.
      if (
        !fromDecompile &&
        s.heightmap &&
        fileHeights.current?.texture !== path
      ) {
        const heights = { minh: String(START_LOW), maxh: String(START_HIGH) };
        fileHeights.current = { texture: path, ...heights };
      }
      setAdvanced((a) => {
        const next = fillSources(a, s, fromDecompile);
        return fromDecompile ? next : { ...next, ...startHeights(a, next) };
      });
      setFilling(false);
    } catch {
      // best-effort; leave fields as-is
    }
  }

  // The map's own look for the preview: mapinfo.lua (or the .smf header) and
  // any skybox DDS beside it. Keyed on the texture rather than run on a pick, so
  // a texture restored from the saved draft or a project gets its look too.
  // Empty height fields are filled from it. So are heights that came from it
  // before, since the file may have been edited.
  const advancedRef = useRef(advanced);
  advancedRef.current = advanced;
  // biome-ignore lint/correctness/useExhaustiveDependencies: pickId reads the look again when the same file is picked twice, as Recompile does after clearing the height fields
  useEffect(() => {
    setAppearance(null);
    setSkybox(null);
    if (!maintexture) return;
    let live = true;
    mcReadSkybox({ path: maintexture })
      .then(async (r) => {
        // A project has its mapinfo.lua in the output folder.
        const found =
          r.dataUrl || !outDir ? r : await mcReadSkybox({ path: outDir });
        if (live) setSkybox(found);
      })
      .catch(() => {});
    mcReadMapinfo({ path: maintexture })
      .then((info) => {
        if (!live) return;
        setAppearance(info);
        const read = fileHeights.current;
        const last = read?.texture === maintexture ? read : undefined;
        const next: FileHeights = { ...last, texture: maintexture };
        const a = advancedRef.current;
        const found: Partial<AdvancedCompileOpts> = {};
        const take = (key: "minh" | "maxh", height?: number | null) => {
          if (height == null) return;
          const typed = a[key].trim() !== "" && a[key] !== last?.[key];
          if (typed || a[key] === String(height)) return;
          found[key] = String(height);
          next[key] = String(height);
        };
        take("minh", info.minHeight);
        take("maxh", info.maxHeight);
        if (Object.keys(found).length === 0) return;
        fileHeights.current = next;
        setAdvanced((cur) => ({ ...cur, ...found }));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [maintexture, pickId]);

  // Seed from incoming navigation state (once, on mount):
  // - `seedOpts`: a project opened from Mapping projects, or just made there. The
  //   form is what was kept for it, or its remembered options where nothing was.
  // - `recompileDir`: the Decompile page's "Recompile" (or a decompiled
  //   project) — seed the texture (+ siblings via pickTexture) and output folder.
  // biome-ignore lint/correctness/useExhaustiveDependencies: run once on mount for the incoming navigation state
  useEffect(() => {
    const st = location.state as {
      recompileDir?: string;
      seedOpts?: CompileOpts;
      seedOutDir?: string;
      openProject?: boolean;
    } | null;
    const opened = st?.seedOpts ? st.seedOutDir : st?.recompileDir;
    if (st?.recompileDir && !st.openProject) {
      // Coming back to this history entry opens the project as it was left,
      // where starting it again would undo the work done since.
      navigate(".", {
        replace: true,
        state: { openProject: true, recompileDir: st.recompileDir },
      });
    }
    if (st?.openProject && opened && openKept(opened, !st.seedOpts)) return;
    // The draft holds what was open in the project that was here before.
    if (opened || st?.seedOpts) setOpenSections(OPEN_AT_FIRST);
    if (st?.seedOpts) {
      const o = st.seedOpts;
      // Setting the texture re-renders the PathField preview, which re-fetches
      // the dimensions the 3D preview needs — no pickTexture (it would clobber
      // the remembered sibling paths by re-prefilling).
      setMaintexture(o.maintexture);
      setOutSuffix(o.outSuffix);
      if (st.seedOutDir) {
        setOutDir(st.seedOutDir);
        setHome(st.seedOutDir);
      }
      if (st.openProject && st.seedOutDir) openMapinfo(st.seedOutDir);
      setMapinfoSeed(null);
      autoNoclampFor.current = null;
      fileHeights.current = undefined;
      if (o.compressionType) setCt(String(o.compressionType));
      setAdvanced(advancedOf(o));
      return;
    }
    const dir = st?.recompileDir;
    if (!dir) return;
    const sep = dir.includes("\\") ? "\\" : "/";
    setOutDir(dir);
    setHome(dir);
    setOutSuffix(mapNameFromDir(dir));
    void pickTexture(`${dir}${sep}texture.png`, true);
    if (st?.openProject) openMapinfo(dir);
    else void loadMapinfo(dir);
  }, []);

  const showPreview = maintexture !== "";

  // What the author places is kept in the project's folder. A project started
  // from New project compiles into a maps folder inside it, and any project can
  // write its map somewhere else.
  const named = home || outDir;
  const docFolder =
    projects.find((p) => homeOf(p) === named)?.folderPath ?? named;
  const mapDoc = useMapDoc(docFolder || undefined);
  /** The author has chosen another folder for the map than the project's own. */
  const writesElsewhere = home !== "" && outDir !== "" && outDir !== home;
  const outDirGone = useFolderGone(outDir, filesVersion);
  const projectGone = useFolderGone(docFolder, filesVersion);
  const projectGoneText = t`The project's folder ${docFolder} is not there, so what you placed on the map cannot be read. It may have been moved, or be on a drive that is not connected.`;
  // It is back, for example on a drive that was connected.
  const { missing: docMissing, readAgain: readDocAgain } = mapDoc;
  useEffect(() => {
    if (docMissing && !projectGone) readDocAgain();
  }, [docMissing, projectGone, readDocAgain]);
  const goneText = t`The output folder ${outDir} is not there, so the map is not compiled. Connect its drive, or choose another folder.`;
  // The others that have this output folder, as their own or by choice.
  const sharedWith =
    home === "" || outDir === ""
      ? []
      : projects
          .filter((p) => homeOf(p) !== home)
          .filter((p) =>
            [p.folderPath, homeOf(p), kept(homeOf(p))?.form?.outDir].includes(
              outDir,
            ),
          )
          .map((p) => p.name);

  // While the spots are written as the metal map, it is drawn at the texture's
  // size.
  const metalFromSpots =
    mapDoc.ready && docFolder !== "" && metalImageOutput(mapDoc.doc);
  const { tiles } = mapDoc.doc;
  const cover = coverOf(mapDoc.doc);
  const hasTiles = (tiles?.length ?? 0) > 0;
  const patchesRaise = hasPatchHeights(mapDoc.doc);
  const strokes = strokesOf(mapDoc.doc);
  const landforms = landformsOf(mapDoc.doc);
  // Whether the ground has other heights than the author's own.
  const reshaped = strokes !== undefined || landforms.length > 0;
  const raised = hasTiles || patchesRaise || reshaped;
  // These tools work on heights that are put together as if there were some already.
  const reshapes = ["sculpt", "ramp", "path"].includes(tool.id);
  const laysHeights = raised || reshapes;
  // What the author sculpted, over the patches.
  const samples = useMemo(
    () => textureInfo && samplesOf(textureInfo),
    [textureInfo],
  );
  const sculpted = useStrokes({
    folder: docFolder,
    ready: mapDoc.ready,
    revision: `${pickId}|${filesVersion}`,
    strokes: mapDoc.doc.strokes,
    samples,
    change: (next) => changeDoc(strokesOnto(mapDoc.doc, next)),
    leave: mapDoc.leave,
  });
  // A stroke is in the document only once its files are written, which takes a while for a whole
  // map. The app stays open until then.
  const { settled } = sculpted;
  const { written } = mapDoc;
  useEffect(
    () =>
      onBeforeExit(async () => {
        await settled();
        await written();
      }),
    [settled, written],
  );
  // What the Paint tool lays down.
  const [paintChoice, setPaintChoice] = useState<PaintChoice>(FIRST_CHOICE);
  // Whether the Sculpt tool lays that material down too.
  const [paintsAsWell, setPaintsAsWell] = useState(false);
  const paintMaterial = brushMaterial(
    paintChoice,
    mapDoc.doc,
    sculpted.painted.order,
  );
  const tileBlend = mapDoc.doc.tileBlend ?? DEFAULT_BLEND;
  // Both are drawn at the size of the texture.
  const hasRules = (mapDoc.doc.featureRules?.length ?? 0) > 0;
  const { rooms } = mapDoc.doc;
  const hasRooms = hasLaidRooms(rooms);
  const laidRooms = useMemo(
    () =>
      textureInfo && docFolder
        ? placedRooms(rooms, docFolder, textureInfo)
        : undefined,
    [rooms, docFolder, textureInfo],
  );
  // The walls, doors and all else that stands on the edges of the rooms.
  const madePieces = useMemo(
    () =>
      rooms && laidRooms && textureInfo ? piecesOf(rooms, textureInfo) : null,
    [rooms, laidRooms, textureInfo],
  );
  // The metal spots and the vents in rooms, and what stands round them.
  const { metalSpots: ownSpots, features: ownVents } = mapDoc.doc;
  const spotsInRooms = useMemo(
    () =>
      indoorSpots(
        { rooms, metalSpots: ownSpots, features: ownVents },
        textureInfo,
      ),
    [rooms, ownSpots, ownVents, textureInfo],
  );
  const roundSpots = useMemo(
    () => spotPieces(spotsInRooms, { rooms }, textureInfo),
    [spotsInRooms, rooms, textureInfo],
  );
  const pieceFeatures = useMemo(
    () =>
      madePieces
        ? featuresOfRooms({
            pieces: [...madePieces.pieces, ...roundSpots],
            doors: madePieces.doors,
          })
        : NO_PIECES,
    [madePieces, roundSpots],
  );
  const roomsInWay = useMemo(
    () =>
      laidRooms
        ? {
            ...{ across: laidRooms.across, down: laidRooms.down },
            state: Uint8Array.from(laidRooms.state),
            count: pieceFeatures.length,
          }
        : null,
    [laidRooms, pieceFeatures],
  );
  const sizeWanted = metalFromSpots || raised || hasRules || hasRooms;
  // Read here as well as by the texture field, which is not there while its
  // section is shut, as it is at first.
  const [unreadTexture, setUnreadTexture] = useState<string | null>(null);
  const textureVersion = useImageVersion(maintexture);
  // biome-ignore lint/correctness/useExhaustiveDependencies: pickId and textureVersion read the size again for the same path
  useEffect(() => {
    setUnreadTexture(null);
    if (!maintexture) return;
    let live = true;
    Promise.resolve()
      .then(() => getImageInfo(maintexture))
      .then(({ width, height }) => {
        if (!live) return;
        // Not kept because one is known: that can be of the project before.
        setTextureInfo((known) =>
          known?.width === width && known.height === height
            ? known
            : { width, height },
        );
      })
      .catch(() => {
        if (live) setUnreadTexture(maintexture);
      });
    return () => {
      live = false;
    };
  }, [maintexture, pickId, textureVersion]);
  // A texture that cannot be read does not hold Compile back, which then says
  // why it cannot draw the metal map.
  const readingTexture =
    sizeWanted && !textureInfo && unreadTexture !== maintexture;
  // The terrain tiles, on the author's own ground.
  const library = useProjectTiles(docFolder, `${pickId}|${filesVersion}`);
  // The size of map that the tiles' features were last put right for. A larger ground
  // picture uncovers some of them, and a smaller one leaves some off the map.
  const [fitted, setFitted] = useState("");
  const mapSize = textureInfo
    ? `${docFolder}|${textureInfo.width}|${textureInfo.height}`
    : "";
  const fitting =
    hasTiles &&
    mapSize !== "" &&
    fitted !== mapSize &&
    !tiles?.some((tile) => library.faultOf(tile) !== null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the size is the trigger, and an undone step must not be made again
  useEffect(() => {
    if (!textureInfo || !library.ready || !mapDoc.ready || !fitting) return;
    const { width, height } = textureInfo;
    const { find, sizeOf } = library;
    const { doc } = mapDoc;
    changeTiles(
      withTiles(doc, doc.tiles ?? [], { width, height, find, sizeOf }),
    );
    setFitted(mapSize);
  }, [mapSize, library.ready, mapDoc.ready, fitting]);

  // A compile started while the map document is still being read would leave
  // out the placed features, metal spots and terrain tiles. One that could not be
  // read may hold tiles too, and without them the map would have no land.
  const docUnread =
    docFolder !== "" && !mapDoc.loading && !mapDoc.ready && !mapDoc.missing;
  // What a compile needs that only the author can give, and where it is typed.
  const missing: { name: string; problem: Problem }[] = [];
  if (maintexture === "") {
    missing.push({
      name: t`main texture`,
      problem: {
        level: "error",
        text: t`The map has no main texture, so it cannot be compiled.`,
        where: { section: "texture" },
      },
    });
  }
  if (outDir === "") {
    missing.push({
      name: t`output folder`,
      problem: {
        level: "error",
        text: t`The map has no output folder, so it cannot be compiled.`,
        where: { section: "output" },
      },
    });
  }
  if (projectGone && writesElsewhere) {
    missing.push({
      name: t`project folder`,
      problem: {
        level: "error",
        text: projectGoneText,
        where: { section: "output" },
      },
    });
  }
  if (outDirGone && writesElsewhere) {
    missing.push({
      name: t`output folder`,
      problem: {
        level: "error",
        text: goneText,
        where: { section: "output" },
      },
    });
  }
  if (outSuffix.trim() === "") {
    missing.push({
      name: t`output name`,
      problem: {
        level: "error",
        text: t`The map has no output name, so it cannot be compiled.`,
        where: { section: "output" },
      },
    });
  }
  const heightsMissing = [
    advanced.heightmap,
    advanced.minh,
    advanced.maxh,
  ].some((value) => value.trim() === "");
  // Compile reads the heights to tell what ground is under the lava.
  if (
    mapDoc.doc.tileLook?.uncrossable !== undefined &&
    lookSettings(mapDoc.doc.tileLook.settings)?.water?.lava &&
    heightsMissing
  ) {
    missing.push({
      name: t`heightmap`,
      problem: {
        level: "error",
        text: t`The map has lava, so it needs a heightmap, a Min height and a Max height to be compiled.`,
        where: { section: "terrain" },
      },
    });
  }
  const needed = formatList(
    missing.map((m) => m.name),
    "unit",
  );
  /** Why the map cannot be compiled until the author does something. */
  const compileWhyNot = docUnread
    ? t`coilbox-map.json has to be mended first, or the map would be built without what you placed on it.`
    : missing.length > 0
      ? t`Still needed to compile: ${needed}. The problems list in this bar shows where.`
      : undefined;
  // The files of a new map size are being written.
  const [resizing, setResizing] = useState(false);
  // Over by itself in a moment.
  const pageWaits =
    resizing ||
    sculpted.saving ||
    mapDoc.loading ||
    readingTexture ||
    fitting ||
    running ||
    writingMapinfo ||
    writingSky ||
    writingSplats ||
    writingPlacer ||
    writingBoxes ||
    writingOptions ||
    writingLayout ||
    writingOverlays ||
    packaging ||
    installing ||
    testing ||
    publishing;
  const featureWay =
    mapDoc.ready && docFolder !== ""
      ? featuresOutput(mapDoc.doc, hasRooms)
      : undefined;
  // While the placed features are written, one way or the other, they stand in
  // for the Source maps section's features file.
  const featuresFromDoc =
    featureWay === "smf" || featureWay === "lua" ? featureWay : false;
  /** Whether what the rules of Automatic features make goes into the map. */
  const writesRules = hasRules && featuresFromDoc !== false;
  // Whether coilbox's files in the output folder are this project's. In a folder chosen since
  // the last compile they can be another project's, so only a compile takes those away.
  const wroteHere =
    outDir !== "" && (outDir === home || result?.outDir === outDir);
  // Choosing another way takes coilbox's Lua away at once, so a package made
  // before the next compile does not place the features twice.
  const lastWay = useRef({ folder: docFolder, way: featureWay });
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of way is the trigger
  useEffect(() => {
    const last = lastWay.current;
    lastWay.current = { folder: docFolder, way: featureWay };
    const left =
      last.folder === docFolder &&
      last.way === "lua" &&
      featureWay !== undefined &&
      featureWay !== "lua";
    if (!left || !wroteHere) return;
    // The compiled map still counts on Lua for these.
    if (leftForLua(outDir).length > 0) void writeLeftForLua(outDir);
    else void removeFeatureLua(outDir);
  }, [docFolder, featureWay]);
  const writesBoxes =
    mapDoc.ready && docFolder !== "" && mapDoc.doc.outputs.startBoxes === true;
  const writesOptions =
    mapDoc.ready && docFolder !== "" && mapDoc.doc.mapOptions !== undefined;
  const hasOverlays =
    mapDoc.ready && docFolder !== "" && (mapDoc.doc.overlays?.length ?? 0) > 0;
  // Switching the start box file off takes coilbox's away at once, as choosing
  // another way for the features does.
  const lastBoxes = useRef({ folder: docFolder, on: writesBoxes });
  // biome-ignore lint/correctness/useExhaustiveDependencies: the switch is the trigger
  useEffect(() => {
    const last = lastBoxes.current;
    lastBoxes.current = { folder: docFolder, on: writesBoxes };
    if (last.folder === docFolder && last.on && !writesBoxes && wroteHere) {
      void removeStartBoxes(outDir);
    }
  }, [docFolder, writesBoxes]);
  const writesLayout =
    mapDoc.ready && docFolder !== "" && mapDoc.doc.outputs.metalLayout === true;
  const lastLayout = useRef({ folder: docFolder, on: writesLayout });
  // biome-ignore lint/correctness/useExhaustiveDependencies: the switch is the trigger
  useEffect(() => {
    const last = lastLayout.current;
    lastLayout.current = { folder: docFolder, on: writesLayout };
    if (last.folder === docFolder && last.on && !writesLayout && wroteHere) {
      void removeMetalLayout(outDir);
    }
  }, [docFolder, writesLayout]);
  const history = useStepHistory(sculpted);
  /** Changes the document as one step. The Tiles tool looks after its tiles' features
   *  itself. */
  function changeTiles(next: MapDoc): MapDoc {
    const { doc, adds, addType, removeType } = withDeadlyType(next);
    // A key held down is one step. The step that is there takes back all of it, because the
    // document adds to its own last step too.
    const press = pressNow();
    const goesOn = !adds && history.goesOn(press);
    if (!mapDoc.change(doc, goesOn) || goesOn) return doc;
    addType();
    const step = {
      undo: () => {
        mapDoc.undo();
        removeType();
      },
      redo: () => {
        mapDoc.redo();
        addType();
      },
    };
    // With another terrain type in the form it is a step of its own.
    history.push(step, adds ? undefined : press);
    return doc;
  }
  const seaOf = ({ set, tile }: PlacedTile) =>
    library.find(set, tile)?.tile.sea;
  /**
   * `next` with the terrain type for the lava or cloud that its look and its tiles have,
   * and what puts that type in the form and takes the last look's out, with whether that
   * `adds` or takes anything. `next` has another look where `painted` says whether an import
   * painted the sea floor.
   */
  function withDeadlyType(next: MapDoc, painted?: boolean) {
    const { tileLook } = next;
    const { terrainRows } = mapinfo;
    const last = mapDoc.doc.tileLook;
    const inFile = folderInfo?.terrainTypes;
    const typed = () => {
      const name = deadlyType(next, seaOf);
      if (painted !== undefined)
        return typesOfLook(
          name,
          tileLook,
          last,
          terrainRows,
          inFile,
          painted,
          importFloor === true,
        );
      const { from, rows, ...type } = typesFor(name, last, terrainRows, inFile);
      return { from, rows, type };
    };
    const {
      from,
      rows: to,
      type,
    } = tileLook?.uncrossable !== undefined
      ? { from: terrainRows, rows: terrainRows, type: {} }
      : typed();
    const adds = to !== from;
    const swap = (a: typeof from, b: typeof from) =>
      adds &&
      setMapinfo((m) => ({
        ...m,
        terrainRows: swapRows(
          m.terrainRows,
          a,
          b,
          latestInfo.current.file.form?.terrainTypes,
        ),
      }));
    return {
      doc: tileLook ? { ...next, tileLook: { ...tileLook, ...type } } : next,
      adds,
      addType: () => swap(from, to),
      removeType: () => swap(to, from),
    };
  }
  function changeDoc(next: MapDoc) {
    changeTiles(withAuthorsFeatures(mapDoc.doc, next));
  }
  // A step from another map or folder would change this one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder and the picked texture are the triggers
  useEffect(() => {
    history.clear();
    lookFills.current = new Map();
  }, [docFolder, pickId, history.clear]);
  useUndoRedoKeys(history.undo, history.redo);

  // The start positions on the preview, where they can be dragged.
  const [sceneHandle, setSceneHandle] = useState<MapScene3D | null>(null);
  const [groundAt, setGroundAt] = useState<((pos: StartPos) => number) | null>(
    null,
  );
  const [layersOn, setLayer] = useCompileLayers();
  const metalToolOn = tool.id === "metal";
  // The rooms, on with the features and always under the Rooms tool, which changes them.
  const showsRooms =
    tool.id === "rooms" || metalToolOn || layersOn.has("features");
  const roomsDressed = pieceFeatures.length > 0 && showsRooms;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the scene has other heights with each `groundAt`
  const pieceView = useMemo<PieceView | null>(() => {
    if (!rooms || !madePieces || !textureInfo) return null;
    const grid = gridOf(rooms, textureInfo);
    const land = hasDrop(grid) ? sceneHandle?.ground : undefined;
    return {
      ...{ pieces: madePieces.pieces, noBays: madePieces.noBays },
      ...{ grid, shapes: rooms.shapes, spots: roundSpots },
      ...{ height: rooms.height, style: styleOf(rooms), below: belowOf(rooms) },
      bottom: dropBottom(grid, rooms.height, land ? lowestOf(land) : 0),
    };
  }, [rooms, madePieces, textureInfo, roundSpots, sceneHandle, groundAt]);
  // What stands in a room is on the floor that the view shows there, and not on the land under it.
  // A new one moves all of it, so it is the same until the rooms lie elsewhere.
  const { grid, height, bottom, below } = pieceView ?? {};
  const standsAt = useMemo(
    () =>
      groundAt && roomsDressed && grid && below && height !== undefined
        ? groundWithRooms(
            { grid, height, bottom: bottom ?? height, below },
            groundAt,
          )
        : groundAt,
    [groundAt, roomsDressed, grid, height, bottom, below],
  );
  // A field left blank keeps what the folder's mapinfo.lua already sets, and
  // a new file gets the writer's default.
  const [folderInfo, setFolderInfo] = useState<MapinfoRead | null>(null);
  const startRows = mapinfo.startRows;
  const starts = useMemo(() => (startRows ?? []).map(rowPoint), [startRows]);
  const startsInInfo = folderInfo?.startPositions;
  // A team that the form leaves empty starts where mapinfo.lua says.
  const placedStarts = useMemo(
    () =>
      effectiveStarts(startRows, startsInInfo ?? []).filter(
        (s): s is StartPos => s !== null,
      ),
    [startRows, startsInInfo],
  );
  useStartPositionDrag({
    handle: sceneHandle,
    starts,
    worldWidth: textureInfo?.width ?? 0,
    worldHeight: textureInfo?.height ?? 0,
    groundAt: standsAt,
    draggable: tool.id !== "measure" && tool.id !== "sun",
    onMove: (team, pos) => {
      const from = startRows?.[team];
      const to = { x: String(pos.x), z: String(pos.z) };
      if (!from || (from.x === to.x && from.z === to.z)) return;
      const place = (row: typeof to) =>
        setMapinfo((m) => ({
          ...m,
          startRows: (m.startRows ?? []).map((r, i) => (i === team ? row : r)),
        }));
      place(to);
      history.push({ undo: () => place(from), redo: () => place(to) });
    },
  });

  /** Takes the start positions typed in the panel, as steps that undo takes back before it
   *  takes back what was done before them. */
  function typeStarts({ startRows: to }: MapinfoDraft) {
    const from = startRows;
    const set = (rows: typeof from) =>
      setMapinfo((m) => ({ ...m, startRows: rows }));
    const at = to?.findIndex((row, i) => row !== from?.[i]) ?? -1;
    const before = from?.[at];
    const field =
      before && to?.length === from?.length
        ? `start ${at} ${to?.[at].x === before.x ? "z" : "x"}`
        : undefined;
    set(to);
    history.push({ undo: () => set(from), redo: () => set(to) }, field);
  }

  // The metal map the form names, read from the source image as it will be
  // compiled: its red channel at one cell for every METAL_CELL elmos.
  const metalPath = advanced.metalmap.trim();
  const metal = useImageMetalGrid(
    metalPath || undefined,
    textureInfo ? Math.floor(textureInfo.width / METAL_CELL) : undefined,
    textureInfo ? Math.floor(textureInfo.height / METAL_CELL) : undefined,
  );
  const metalSpots = useMemo(
    () => (metal.grid ? findSpots(metal.grid) : []),
    [metal.grid],
  );
  const [formFile, setFormFile] = useState<{
    read: boolean;
    error: string | null;
    /** Which reading the answer is of. */
    of: string | null;
  }>({ read: false, error: null, of: null });
  const reading = JSON.stringify([outDir, seedFrom, filesVersion]);
  // What is known of a folder stays until it has been read again, or the view would be
  // built anew without it each time.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder is the trigger
  useEffect(() => {
    setFolderInfo(null);
    setFormFile({ read: false, error: null, of: null });
  }, [outDir]);
  useEffect(() => {
    if (!outDir) return;
    let live = true;
    readFolderInfo(outDir, seedFrom)
      .then((r) => {
        if (!live) return;
        setFolderInfo(r.form);
        setFormFile({ read: true, error: null, of: reading });
      })
      .catch((e) => {
        if (!live) return;
        setFolderInfo(null);
        setFormFile({ read: false, error: errorText(e), of: reading });
      });
    return () => {
      live = false;
    };
  }, [outDir, seedFrom, reading]);
  // What the file Write mapinfo.lua starts from sets, for Other settings.
  const [otherFile, setOtherFile] = useState<{
    settings: MapinfoSetting[];
    read: boolean;
    error: string | null;
  }>({ settings: [], read: false, error: null });
  // biome-ignore lint/correctness/useExhaustiveDependencies: filesVersion is the trigger to read again
  useEffect(() => {
    setOtherFile({ settings: [], read: false, error: null });
    if (!outDir) return;
    let live = true;
    mcReadMapinfoSettings({
      dir: outDir,
      seedFrom,
      paths: LOOKUP_PATHS,
    })
      .then((r) => {
        if (live)
          setOtherFile({ settings: r.settings, read: true, error: null });
      })
      .catch((e) => {
        if (live)
          setOtherFile({ settings: [], read: false, error: errorText(e) });
      });
    return () => {
      live = false;
    };
  }, [outDir, seedFrom, filesVersion]);
  /** The starts that only mapinfo.lua has are not known yet, or are being read again. What
   *  was read last stays on screen until then. */
  const readingStarts =
    outDir !== "" && needsFileStarts(startRows) && formFile.of !== reading;
  const fileRead = formFile.read && otherFile.read;
  const fileError = otherFile.error ?? formFile.error;
  // Nothing is said of the map's settings until the file has been read, or cannot be.
  const fileKnown = fileRead || fileError !== null;
  // How many looks at the pictures' files are on their way.
  const [looks, setLooks] = useState(0);
  const looking = looks > 0;
  // A picture can be saved again in another program (issue #7288).
  // biome-ignore lint/correctness/useExhaustiveDependencies: docFolder and pickId look when a project is opened, and filesChanged only counts up
  useEffect(() => {
    const look = () => {
      setLooks((n) => n + 1);
      void refreshImages()
        .then((changed) => {
          if (changed) filesChanged();
        })
        .finally(() => setLooks((n) => n - 1));
    };
    look();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [docFolder, pickId]);
  // The author can mend the file in another program.
  // biome-ignore lint/correctness/useExhaustiveDependencies: filesChanged only counts up
  useEffect(() => {
    if (fileError === null) return;
    window.addEventListener("focus", filesChanged);
    return () => window.removeEventListener("focus", filesChanged);
  }, [fileError]);
  const typedInfo = toMapinfoForm(mapinfo);
  const noFog = useNoFog(mapinfo, folderInfo, docFolder, setMapinfo);
  // What the form says of the sky goes before what the files have.
  const formSky = skyBoxIn(mapinfo);
  // The files can still have the picture of the last sky, until the next one is written.
  const isShownSky =
    formSky === undefined ||
    String(formSky).toLowerCase() === skybox?.name?.toLowerCase();
  const ownSky =
    formSky === undefined
      ? hasOwnSky(appearance?.skyBox) || hasOwnSky(outSky)
      : hasOwnSky(formSky === null ? null : String(formSky));
  const stars = starsIn[outDir] ?? mapDoc.doc.outputs.starrySky ?? false;
  // The stars of another choice are not the sky of the map any more.
  const isLeft = !!stars && !ownSky;
  const skyboxSrc = (isShownSky && !isLeft && skybox?.dataUrl) || null;
  // What the 3D view shows is what Compile paints the sea floor for.
  const look = useMemo(
    () => ({
      ...mapLook(appearance, mapinfo, folderInfo),
      ...(laidRooms &&
        roomFog({
          ...{ draft: mapinfo, ground: undefined },
          file: { form: folderInfo, settings: [] },
        })),
    }),
    [appearance, mapinfo, folderInfo, laidRooms],
  );
  // Kept as text, so that it is another one only when something in it is.
  // Compile paints none while it does not know how deep the ground is.
  const seaFloorKey = JSON.stringify(
    heightsMissing ? undefined : seaFloorOf(mapDoc.doc.tileLook, look),
  );
  const seaFloor = useMemo<SeaFloor | null>(
    () => (seaFloorKey === undefined ? null : JSON.parse(seaFloorKey)),
    [seaFloorKey],
  );
  const pageInfo = useMemo<PageInfo>(
    () => ({
      draft: mapinfo,
      ground: groundDetail,
      file: { form: folderInfo, settings: otherFile.settings },
    }),
    [mapinfo, groundDetail, folderInfo, otherFile],
  );
  const latestInfo = useRef(pageInfo);
  latestInfo.current = pageInfo;
  const inSpace =
    !!laidRooms && laidRooms.below === "space" && hasDrop(laidRooms);
  /** The map hangs among stars, which Compile writes. The style alone does not bring them over a
   *  sky that the author chose. */
  const starry =
    !!rooms &&
    inSpace &&
    !ownSky &&
    (chosenBelow(rooms) === "space" || !choseSky(mapDoc.doc, pageInfo));
  // What a metal map of the author's own is read with, also while spots replace it.
  const imageMaxMetal =
    typedInfo.maxMetal ?? folderInfo?.maxMetal ?? NUMBER_DEFAULTS.maxMetal;
  // A map with a mapinfo.lua keeps what that says, or the engine's where it says
  // nothing, because its author may never have it written again.
  const spotsChoose =
    metalFromSpots && folderInfo === null && formFile.error === null;
  const emptyMaxMetal = spotsChoose
    ? SPOTS_MAX_METAL
    : (folderInfo?.maxMetal ?? NUMBER_DEFAULTS.maxMetal);
  const maxMetal = typedInfo.maxMetal ?? emptyMaxMetal;
  const emptyExtractorRadius = spotsChoose
    ? SPOTS_EXTRACTOR_RADIUS
    : folderInfo?.extractorRadius || ENGINE_EXTRACTOR_RADIUS;
  const extractorRadius = typedInfo.extractorRadius || emptyExtractorRadius;
  // While the spots are written as the metal map, what is shown and measured is
  // the map drawn from them, and the form's metal map is left out.
  const placedSpots = mapDoc.doc.metalSpots;
  const drawnWidth = textureInfo?.width ?? 0;
  const drawnHeight = textureInfo?.height ?? 0;
  const drawnMetal = useMemo(
    () =>
      metalFromSpots && drawnWidth > 0 && drawnHeight > 0
        ? drawMetalImage(placedSpots, {
            worldWidth: drawnWidth,
            worldHeight: drawnHeight,
            maxMetal,
            extractorRadius,
          })
        : null,
    [
      metalFromSpots,
      placedSpots,
      drawnWidth,
      drawnHeight,
      maxMetal,
      extractorRadius,
    ],
  );
  const shownGrid = metalFromSpots ? (drawnMetal?.grid ?? null) : metal.grid;
  const shownError = metalFromSpots ? null : metal.error;
  function chooseTool(id: string) {
    setToolId(id);
    // A tool's settings are in the panel.
    if (MAP_TOOLS.find((x) => x.id === id)?.panel) settings.openForTool();
    else settings.toolPutDown();
    // The Metal tool works on what the Metal layer shows.
    if (id === "metal") setLayer("metal", true);
    // The Features tool works on what the Features layer shows.
    if (id === "features") setLayer("features", true);
    // The Points tool works on what the Points layer shows.
    if (id === "points") setLayer("points", true);
  }
  // The tool the author last chose, to scroll to its settings once they are drawn.
  const [pickedTool, setPickedTool] = useState<{ id: string } | null>(null);
  function pickTool(id: string) {
    chooseTool(id);
    setPickedTool({ id });
  }
  // The focus stays where it is, for the keys of the tools.
  useEffect(() => {
    if (!pickedTool) return;
    // Not there for Select, which has no settings.
    const at = document.getElementById("compile-tool");
    at?.scrollIntoView?.({ block: "start" });
  }, [pickedTool]);
  const metalWhyNot =
    !metalFromSpots && !metalPath
      ? t`Choose a metal map to see where the metal is.`
      : !metalFromSpots && metal.error
        ? t`The metal map could not be read: ${metal.error}`
        : !shownGrid
          ? t`Reading the metal map…`
          : (
                metalFromSpots
                  ? !shownGrid.bytes.some((b) => b > 0)
                  : metalSpots.length === 0
              )
            ? t`The metal map has no metal.`
            : undefined;
  const [minimapFeatures, setMinimapFeatures] = useSetting<boolean>(
    "mapconv.compile.minimapFeatures",
    false,
  );
  const pointsOn = layersOn.has("points");
  const standing = useMemo(
    () => (pointsOn ? pointFeatures(mapDoc.doc.overlays ?? []) : []),
    [pointsOn, mapDoc.doc.overlays],
  );
  // The list before stands until a point's place, angle or model changes, so an
  // edit of anything else in an overlay builds nothing on the view again.
  const standingSig = useMemo(() => JSON.stringify(standing), [standing]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `standingSig` says the list changed
  const onPoints = useMemo(() => standing, [standingSig]);
  // The problems list says when one of these is in no game.
  const kindFeatures = (mapDoc.doc.overlays ?? []).some((overlay) =>
    overlay.kinds.some((kind) => kind.feature),
  );
  const metalShown = layersOn.has("metal") && !metalWhyNot;
  const savedSpots = mapDoc.doc.metalSpots;
  const selected =
    selectedSpot !== null && selectedSpot < savedSpots.length
      ? selectedSpot
      : null;
  // With the metal a second, which each spot of the view shows.
  const foundSpots = useMemo(
    () => docSpots(metalSpots, imageMaxMetal),
    [metalSpots, imageMaxMetal],
  );
  // The spots the author has saved are the ones drawn. A project with none shows
  // the metal map's own, except under the Metal tool, which edits the saved ones
  // and so shows exactly those.
  const markedSpots: MetalSpot[] = metalToolOn
    ? savedSpots
    : savedSpots.length > 0
      ? savedSpots
      : foundSpots;
  // The kind the map's shape allows, drawn as an axis and handed to the tools.
  const symmetry = effective(
    asSymmetry(mapDoc.doc.symmetry),
    textureInfo?.width ?? 0,
    textureInfo?.height ?? 0,
  );
  const [mirrorOn] = useSetting<boolean>(MIRROR_SETTING, true);
  const mirrorRule = useMemo<MirrorRule>(
    () => ({
      symmetry,
      worldWidth: textureInfo?.width ?? 0,
      worldHeight: textureInfo?.height ?? 0,
      on: mirrorOn,
    }),
    [symmetry, textureInfo?.width, textureInfo?.height, mirrorOn],
  );
  const markedCopies = useMemo(
    () =>
      metalToolOn && selected !== null
        ? copiesOfSpot(savedSpots, selected, mirrorRule)
        : [],
    [metalToolOn, savedSpots, selected, mirrorRule],
  );
  // Those of the start chosen in Playability, which is worked out further down. They
  // stand alone, except under the Metal tool, which has to show all.
  const [startSpots, setStartSpots] = useState<MetalSpot[] | null>(null);
  const drawnSpots = (!metalToolOn && startSpots) || markedSpots;
  // What `useProblems` found last, which runs further down.
  const [spotFaults, setSpotFaults] = useState(NO_FAULTS);
  // Kept as text, so that an answer that changes nothing does not draw them again.
  const crossedKey = JSON.stringify(
    drawnSpots.flatMap((spot, i) =>
      spotFaults.has(placeKey(spot)) ? [i] : [],
    ),
  );
  const crossedSpots = useMemo<number[]>(
    () => JSON.parse(crossedKey),
    [crossedKey],
  );
  const metalLayer = useMetalLayer({
    handle: sceneHandle,
    worldWidth: textureInfo?.width ?? 0,
    worldHeight: textureInfo?.height ?? 0,
    groundAt: standsAt,
    grid: metalShown ? shownGrid : null,
    spots:
      metalShown || metalToolOn || drawnSpots === startSpots
        ? drawnSpots
        : NO_SPOTS,
    extractorRadius,
    selected: metalToolOn ? selected : null,
    copies: markedCopies,
    crossed: markedSpots === savedSpots ? crossedSpots : undefined,
  });
  useSymmetryLayer({
    handle: sceneHandle,
    worldWidth: textureInfo?.width ?? 0,
    worldHeight: textureInfo?.height ?? 0,
    groundAt,
    symmetry,
    onTurn:
      tool.id === SELECT_TOOL_ID && mapDoc.ready
        ? (line) => changeDoc({ ...mapDoc.doc, symmetry: line })
        : undefined,
  });

  // The author's Water choice for the 3D view. A blank Min height on a new map
  // must not turn it off, so the view's own rule is not used here.
  const [water, setWater] = useSetting<boolean>("mapconv.compile.water", true);
  // Placing, moving and removing metal spots under the Metal tool. Each goes to
  // the document through `changeDoc`, so the rail's undo takes it back.
  const typedAmount = amount.trim() === "" ? Number.NaN : Number(amount);
  const changeSpots = (spots: MetalSpot[], next: number | null) => {
    changeDoc({ ...mapDoc.doc, metalSpots: spots });
    setSelectedSpot(next);
  };
  useMetalSpotEditing({
    handle: sceneHandle,
    layer: metalLayer,
    active: metalToolOn && mapDoc.ready,
    worldWidth: textureInfo?.width ?? 0,
    worldHeight: textureInfo?.height ?? 0,
    groundAt: standsAt,
    spots: savedSpots,
    selected,
    amount: Number.isFinite(typedAmount) ? typedAmount : null,
    onSelect: setSelectedSpot,
    onPlace: (at) => {
      const edit = placeSpot(
        savedSpots,
        at,
        typedAmount,
        mirrorRule,
        marksOf(mapDoc.doc, newMark),
      );
      changeSpots(edit.spots, edit.selected);
    },
    onMove: (index, to) => {
      const edit = moveSpot(savedSpots, index, to, mirrorRule);
      changeSpots(edit.spots, edit.selected);
    },
    onDelete: (index) => {
      const edit = deleteSpot(savedSpots, index, mirrorRule);
      changeSpots(edit.spots, edit.selected);
    },
    onNeedAmount: () => {
      settings.openForTool();
      setAskedForAmount((n) => n + 1);
    },
    onEscape: () => {
      setSelectedSpot(null);
      return selected !== null;
    },
  });
  // The heightmap, or the one converted from it, which the view, the layers
  // and the checks read in its place.
  const heightSource = useHeightSource(
    advanced.heightmap,
    textureInfo,
    advanced.heightFilter,
    docFolder,
    filesVersion,
    filesChanged,
  );
  // The figures and the layers are measured before a compile with the heights
  // the compile will write.
  const readHeights = useSourceHeights(
    heightSource.path,
    advanced.minh,
    advanced.maxh,
    {
      worldWidth: textureInfo?.width ?? 0,
      worldHeight: textureInfo?.height ?? 0,
      noclamp: advanced.noclamp,
      revision: heightSource.revision,
    },
  );
  const flat = useFlatHeights(
    advanced.heightmap,
    textureInfo?.width ?? 0,
    textureInfo?.height ?? 0,
    advanced.minh,
    advanced.maxh,
  );
  const authorHeights = flat
    ? { heights: flat, error: null, words: flat.words }
    : heightSource.error
      ? { heights: null, error: heightSource.error, words: undefined }
      : readHeights;
  // The range is the form's as it is now, so that a change of sea level moves the
  // author's ground and the tiles together.
  const authorWords = authorHeights.words;
  const authorMin = numOr(advanced.minh, Number.NaN);
  const authorMax = numOr(advanced.maxh, Number.NaN);
  const underTiles = useMemo(() => {
    const width = Math.floor((textureInfo?.width ?? 0) / 8) + 1;
    const height = Math.floor((textureInfo?.height ?? 0) / 8) + 1;
    return laysHeights &&
      authorWords?.length === width * height &&
      Number.isFinite(authorMin) &&
      Number.isFinite(authorMax)
      ? heightsOf({ words: authorWords, width, height }, authorMin, authorMax)
      : null;
  }, [laysHeights, authorWords, authorMin, authorMax, textureInfo]);
  const tileGround = useTileGround({
    folder: docFolder,
    tiles,
    library,
    blend: tileBlend,
    author: underTiles,
    worldWidth: textureInfo?.width ?? 0,
    worldHeight: textureInfo?.height ?? 0,
    seaColour: seaFloor?.colour,
  });
  // The pictures the author adds, for patches and for marks on the ground.
  const pictures = useProjectPictures({
    folder: docFolder,
    ready: mapDoc.ready,
    width: textureInfo?.width ?? 0,
    height: textureInfo?.height ?? 0,
  });
  // The rules that show on the ground. They cannot be worked out without its heights.
  const { autoGround, materials: ownMaterials } = mapDoc.doc;
  const floorIsPainted = seaFloor !== null;
  const needsHeights =
    !Number.isFinite(authorMin) || !Number.isFinite(authorMax);
  const rules = useMemo(
    () =>
      needsHeights
        ? undefined
        : workingRules(
            { autoGround, materials: ownMaterials } as MapDoc,
            floorIsPainted,
          ),
    [autoGround, ownMaterials, floorIsPainted, needsHeights],
  );
  // What the ground can be covered with, under the tiles and the patches.
  const materials = useMaterials({
    folder: docFolder,
    ready: mapDoc.ready,
    revision: `${pickId}|${filesVersion}`,
    width: textureInfo?.width ?? 0,
    height: textureInfo?.height ?? 0,
    doc: mapDoc.doc,
    order: sculpted.painted.order,
    rules,
    brush:
      tool.id === "paint" || (tool.id === "sculpt" && paintsAsWell)
        ? paintMaterial
        : null,
    change: changeDoc,
    whyNot: !docFolder
      ? t`Choose an output folder first.`
      : !textureInfo
        ? t`Needs the size of the ground picture, which has not been read.`
        : !mapDoc.ready
          ? t`The project's map file has not been read.`
          : null,
  });
  // The author's own pictures on part of the ground, under the Patches tool.
  const patchTool = usePatchToolState({
    addPicture: pictures.add,
    active: tool.id === "patches" && mapDoc.ready,
    ready: mapDoc.ready,
    handle: sceneHandle,
    worldWidth: textureInfo?.width ?? 0,
    worldHeight: textureInfo?.height ?? 0,
    symmetry: mirrorOn ? symmetry : "none",
    groundAt,
    folder: docFolder,
    revision: `${pickId}|${filesVersion}`,
    doc: mapDoc.doc,
    change: changeDoc,
    whyNot: !docFolder
      ? t`Choose an output folder first.`
      : !textureInfo
        ? t`Patches need the size of the ground picture, which has not been read.`
        : !mapDoc.ready
          ? t`The project's map file has not been read.`
          : null,
    noHeights:
      advanced.heightmap.trim() &&
      Number.isFinite(authorMin) &&
      Number.isFinite(authorMax)
        ? null
        : t`Needs a heightmap, a Min height and a Max height, under Terrain.`,
    ground: hasTiles ? tileGround.heights : underTiles,
    sculpted: {
      ...{ on: strokes !== undefined || reshapes },
      ...{ changes: sculpted.changes, ready: sculpted.ready },
      saving: sculpted.saving,
    },
    range: { minHeight: authorMin, maxHeight: authorMax },
    focusOn,
  });
  const needsMin = !Number.isFinite(authorMin);
  const needsMax = !Number.isFinite(authorMax);
  const groundWhyNot = !docFolder
    ? t`Choose an output folder first.`
    : !textureInfo
      ? t`Needs the size of the ground picture, which has not been read.`
      : !mapDoc.ready
        ? t`The project's map file has not been read.`
        : needsMin && needsMax
          ? t`Needs a Min height and a Max height, under Terrain.`
          : needsMin
            ? t`Needs a Min height, under Terrain.`
            : needsMax
              ? t`Needs a Max height, under Terrain.`
              : authorMax <= authorMin
                ? t`Needs a Max height above the Min height, under Terrain.`
                : null;
  // Without a rule too, or an area that cannot be read could not be painted anew.
  const offersFeatures =
    hasRules || hasAny(mapDoc.doc.strokes?.featuresOff ?? {});
  const keptOffTint = useKeptOffTint(
    sceneHandle,
    tool.id === "paint" && offersFeatures && isOnFeatures(paintChoice, rules)
      ? sculpted.featuresOff
      : null,
    textureInfo?.width ?? 0,
    textureInfo?.height ?? 0,
  );
  // A map can say that for all of its ground.
  const whyNotProtect =
    (typedInfo.notDeformable ?? folderInfo?.notDeformable)
      ? t`The whole map is protected already, because Terrain is not deformable is on.`
      : null;
  const hasProtected = hasAny(mapDoc.doc.strokes?.protected);
  const protectedTint = useKeptOffTint(
    sceneHandle,
    (tool.id === "paint" && isOnGround(paintChoice.way)) ||
      layersOn.has("protected")
      ? sculpted.protected
      : null,
    textureInfo?.width ?? 0,
    textureInfo?.height ?? 0,
    PROTECTED_LOOK,
  );
  const paintTool = usePaintToolState({
    handle: sceneHandle,
    active: tool.id === "paint" && mapDoc.ready,
    worldWidth: textureInfo?.width ?? 0,
    worldHeight: textureInfo?.height ?? 0,
    symmetry: mirrorOn ? symmetry : "none",
    groundAt,
    choice: paintChoice,
    setChoice: setPaintChoice,
    material: paintMaterial,
    materials,
    rules,
    hasFeatureRules: offersFeatures,
    tint: keptOffTint,
    ...{ protectedTint, whyNotProtect },
    ground: sculpted,
    landforms: mapDoc.doc.landforms,
    whyNot: materials.whyNot,
  });
  // The ground with all that is laid on it, as it is now and once it has sat still.
  const { heights: raisedNow, settled: raisedStill } =
    patchesRaise || reshaped || reshapes ? patchTool : tileGround;
  // What is measured, layered and checked is that ground.
  const sourceHeights =
    raised && !authorHeights.error
      ? { heights: raisedStill, error: null, words: raisedStill?.words }
      : authorHeights;
  // The checks and the figures go by that with the rooms on it. What shapes or paints the ground
  // stays on the author's own.
  const walked = useRoomHeights(sourceHeights, laidRooms, textureInfo);
  /** What the 3D view adds to the land for the rules of Automatic ground, as Compile does. */
  const { land: laidOn, heights: laidHeights } = walked;
  const showsMaterials = materials.shown !== null;
  const groundLift = useMemo(
    () =>
      showsMaterials && laidOn && laidHeights
        ? liftOf(laidOn, laidHeights)
        : null,
    [showsMaterials, laidOn, laidHeights],
  );
  // Only asked for where the author is told so.
  const isDry = useMemo(
    () =>
      autoGround?.seaBed.on === true &&
      sourceHeights.heights !== null &&
      !hasWet(sourceHeights.heights),
    [autoGround?.seaBed.on, sourceHeights.heights],
  );
  // The Sea level control is given words and a range of the same ground. With words from
  // before it sat still, its limits are wrong, and a key press jumps to one.
  const seaWords =
    raised && !authorHeights.error ? raisedNow?.words : authorHeights.words;
  const tileFile = useTileHeightFile({
    folder: docFolder,
    tiles,
    blend: tileBlend,
    heightmap: heightSource.path,
    revision: String(heightSource.revision ?? ""),
    worldWidth: textureInfo?.width ?? 0,
    worldHeight: textureInfo?.height ?? 0,
    minHeight: authorMin,
    maxHeight: authorMax,
    noclamp: advanced.noclamp,
    patches: patchesRaise ? mapDoc.doc.patches : undefined,
    strokes,
    landforms: mapDoc.doc.landforms,
    level: flat !== null,
    // A tool that only looks at the ground asks for no file.
    settled: raised ? raisedStill : null,
  });
  // Tiles, patches and strokes are laid on every height of the map, and the Shore rule finds
  // the waterline in all of them.
  const everyHeight = raised || rules?.shore.on === true;
  // Make symmetric: its preview on the view, then the `-sym` copies (#6103).
  const make = useMakeSymmetric({
    symmetry,
    sources: {
      texture: maintexture,
      heightmap: heightSource.path,
      revision: heightSource.revision,
      others: [
        advanced.metalmap,
        advanced.typemap,
        advanced.vegmap,
        advanced.shinemap,
        advanced.minimap,
        advanced.mip1,
        advanced.mip2,
        advanced.mip3,
      ].map((path) => path.trim()),
      kinds: [advanced.typemap, advanced.vegmap].map((path) => path.trim()),
      features: advanced.features.trim(),
    },
    worldWidth: textureInfo?.width ?? 0,
    worldHeight: textureInfo?.height ?? 0,
    everyHeight,
  });
  // Stretched to the full range as the compile will, unless no-clamp is set.
  const mirroredWords = make.preview?.heightWords;
  const mirroredView = useMemo(
    () =>
      mirroredWords &&
      compiledHeightGrid(
        mirroredWords,
        everyHeight ? drawnWidth / 8 + 1 : mirroredWords.width,
        everyHeight ? drawnHeight / 8 + 1 : mirroredWords.height,
        advanced.noclamp,
      ),
    [mirroredWords, everyHeight, drawnWidth, drawnHeight, advanced.noclamp],
  );
  const mirroredDoc = useMemo(
    () => (mirroredWords ? mirrorDoc(mapDoc.doc, make.rule, library) : null),
    [mirroredWords, mapDoc.doc, make.rule, library],
  );
  const mirroredHeights = useMemo(
    () =>
      everyHeight &&
      mirroredView &&
      Number.isFinite(authorMin) &&
      Number.isFinite(authorMax)
        ? heightsOf(mirroredView, authorMin, authorMax)
        : null,
    [everyHeight, mirroredView, authorMin, authorMax],
  );
  const mirroredChanges = useMemo(
    () =>
      mirroredWords && samples && sculpted.changes
        ? mirrorChanges(sculpted.changes, samples, make.rule, make.blendWidth)
        : null,
    [mirroredWords, samples, sculpted.changes, make.rule, make.blendWidth],
  );
  const mirroredGround = useMirrorPreview({
    folder: docFolder,
    revision: `${pickId}|${filesVersion}`,
    doc: mirroredDoc,
    library,
    author: raised ? mirroredHeights : null,
    sculpted: {
      ...{ on: strokes !== undefined, changes: mirroredChanges },
      ...{ ready: sculpted.ready, saving: sculpted.saving },
    },
    worldWidth: drawnWidth,
    worldHeight: drawnHeight,
    seaColour: seaFloor?.colour,
    drawn: () => sceneHandle?.render(),
  });
  const { painted, rulesOff } = sculpted;
  const mirroredPaint = useMemo(
    () => mirroredWords && mirrorPaint(painted.squares, make.rule),
    [mirroredWords, painted.squares, make.rule],
  );
  const mirroredRulesOff = useMemo(
    () => mirroredWords && mirrorPaint(rulesOff, make.rule),
    [mirroredWords, rulesOff, make.rule],
  );
  const landformPaint = useLandformPaint({
    handle: sceneHandle,
    width: textureInfo?.width ?? 0,
    height: textureInfo?.height ?? 0,
    landforms: (mirroredDoc ?? mapDoc.doc).landforms,
  });
  // The sand goes with the water of the ground that the view shows.
  const shoreNear = useShore({
    folder: docFolder,
    heights: mirroredView
      ? (mirroredGround.heights ?? mirroredHeights)
      : walked.heights,
    shore: rules?.shore.on ? rules.shore : null,
  });
  // The preview of Make symmetric shows those of another document.
  const ownLandformPaint = useRef(landformPaint.painted);
  if (!mirroredDoc) ownLandformPaint.current = landformPaint.painted;
  const roughEdges = useMemo(
    () =>
      (ownMaterials?.list ?? []).filter(
        ({ rough, gaps }) => rough || gaps !== undefined,
      ),
    [ownMaterials],
  );
  /** What the author's document has the ground made of, beside the tiles. */
  const ownGround = {
    ...{ cover: coverOf(mapDoc.doc)?.id, rules, rulesOff, floorIsPainted },
    rough: roughEdges,
    patches: mapDoc.doc.patches ?? NO_PATCHES,
    ...{ landforms: ownLandformPaint.current, paint: painted },
  };
  // The 3D view stands on those heights too, and keeps the last ones while new
  // ones are on their way. With none to keep it waits, so it never draws the
  // unstretched heightmap first. It reads the file itself only when the heights
  // cannot be worked out.
  const viewHeights = useRef<Heights | null>(null);
  const viewHeightsPending =
    advanced.heightmap.trim() !== "" &&
    !sourceHeights.heights &&
    !sourceHeights.error;
  if (!viewHeightsPending) viewHeights.current = sourceHeights.heights;
  const [measureGame, setMeasureGame] = useState("");
  const gameChoice = { name: measureGame, onChange: setMeasureGame };
  /** The spots that only a picture has are not known yet. */
  const readingSpots = savedSpots.length === 0 && metal.reading === true;
  const sculptTool = useSculptToolState({
    handle: sceneHandle,
    active: tool.id === "sculpt" && mapDoc.ready,
    worldWidth: textureInfo?.width ?? 0,
    worldHeight: textureInfo?.height ?? 0,
    symmetry: mirrorOn ? symmetry : "none",
    ground: patchTool,
    sculpted,
    landforms: mapDoc.doc.landforms,
    tiles: tileGround.art?.owners ?? null,
    madeOf: ownGround,
    places: [
      ...placedStarts,
      ...(savedSpots.length > 0 ? savedSpots : metalSpots),
    ].map(({ x, z }) => ({ x, z })),
    placesReady: !readingStarts && !readingSpots,
    game: gameChoice,
    flat: !advanced.heightmap.trim(),
    paint: {
      ...{ on: paintsAsWell, setOn: setPaintsAsWell, material: paintMaterial },
      setMaterial: (material) => setPaintChoice({ ...paintChoice, material }),
    },
    materials,
    whyNot: groundWhyNot,
  });
  // Weather the whole map and Decks have a preview too. Only one of the three can be open.
  const { weather, decks } = sculptTool;
  const previewing =
    make.preview !== null || weather.preview !== null || decks.asked;
  const { features: ownFeatures, overlays: ownOverlays } = mapDoc.doc;
  // The game puts features on the points too.
  const allPlaced = useMemo(
    () => [...ownFeatures, ...pointFeatures(ownOverlays ?? [])],
    [ownFeatures, ownOverlays],
  );
  // The features of the rules of Automatic features, which are only worked out and never kept.
  const ruled = useFeatureRules({
    folder: docFolder,
    rules: mapDoc.doc.featureRules,
    heights: sourceHeights.heights,
    waits:
      // Each says so in the same render as what it reads has changed.
      looking ||
      readingTexture ||
      readingStarts ||
      !!heightSource.reading ||
      !!readHeights.reading ||
      tileGround.reading ||
      patchTool.reading ||
      readingSpots ||
      (raised && raisedNow !== raisedStill) ||
      !(sculpted.ready && sculpted.paintReady) ||
      !(sculpted.rulesReady && sculpted.featuresReady) ||
      (groundWhyNot === null && !sourceHeights.heights && !sourceHeights.error),
    ground: { ...ownGround, tiles: tileGround.art?.owners ?? null },
    roads: mapDoc.doc.landforms ?? NO_ROADS,
    off: sculpted.featuresOff,
    metal: savedSpots.length > 0 ? savedSpots : metalSpots,
    starts: placedStarts,
    placed: allPlaced,
    rooms: roomsInWay,
    symmetry,
  });
  // Lets a compile go on that waits for them.
  const latestBuild = useRef(build);
  latestBuild.current = build;
  const [, setAsked] = useState(0);
  useEffect(() => {
    if (!ruled.busy) lastRun.current?.go();
  });
  // Nothing works them out once the page is left, which opening another project does as well.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the page is left
  useEffect(
    () => () => {
      const job = lastRun.current;
      if (!job?.forRules || job.phase !== "waits") return;
      job.stopped = true;
      job.go();
    },
    [],
  );
  // All that stands on the map. What edits features goes by those of the document alone.
  const allFeatures = useMemo(
    () => [...mapDoc.doc.features, ...ruled.all],
    [mapDoc.doc.features, ruled.all],
  );
  /** The project places features of its own, and not only the pieces of its rooms. */
  const ownsFeatures = placesFeatures(mapDoc.doc);
  // Without those squares the features would stand where the author wants none.
  const offFault = hasRules
    ? featuresFaultText(sculpted.featuresDamaged)
    : null;
  /** Why the rules make nothing, though they should. */
  const ruledWhyNot = !hasRules
    ? null
    : ruled.tooMany
      ? t`The rules of Automatic features make more features than the engine has room for, which is ${formatNumber(MOST_FEATURES)} on a map. Raise the Spacing of one or lower its Density.`
      : ruled.error !== null
        ? t`The automatic features could not be worked out: ${ruled.error}`
        : // Known only once the project has been read.
          groundWhyNot !== null && mapDoc.ready && !readingTexture
          ? t`Automatic features: ${groundWhyNot}`
          : offFault;
  const rulesOpen =
    settings.open && openSections.includes("autoFeatures") && mapDoc.ready;
  const features = useCompileFeatures({
    folder: docFolder || undefined,
    featuresFile: advanced.features.trim(),
    docFeatures: allFeatures,
    ownsFeatures,
    refresh: pickId,
    on: layersOn.has("features") || minimapFeatures,
    picking:
      tool.id === "features" ||
      tool.id === "points" ||
      kindFeatures ||
      rulesOpen,
    filesVersion: filesVersion + library.brought,
    pointFeatures: onPoints,
    hasRooms,
    roomStyle: rooms && styleOf(rooms),
    drawsRooms: showsRooms,
  });
  // The pieces of rooms go beside the features of the project's own files, where it has placed
  // none itself. A list that coilbox wrote as Lua has both in it already.
  const besideFiles = !ownsFeatures && pieceFeatures.length > 0;
  const besidePieces = useMemo(
    () =>
      !besideFiles
        ? allFeatures
        : (featuresFromDoc === "lua"
            ? features.inFeaturesFile
            : features.fromFiles
          ).filter(({ name }) => !pieceOfFeature(name)),
    [
      besideFiles,
      allFeatures,
      featuresFromDoc,
      features.inFeaturesFile,
      features.fromFiles,
    ],
  );
  // What goes into the map, where a door has posts that block beside it.
  const writtenFeatures = useMemo(() => {
    // The socket of a vent in a room is the vent.
    const inRooms = new Set<unknown>(spotsInRooms.map(({ of }) => of));
    const others = besidePieces.filter((one) => !inRooms.has(one));
    return [...withBlocks(others), ...pieceFeatures];
  }, [besidePieces, pieceFeatures, spotsInRooms]);
  // Compile would write the features of the land before.
  const compileWaits =
    pageWaits ||
    (featuresFromDoc !== false &&
      (ruled.busy || (besideFiles && features.loading)));
  const canRun = compileWhyNot === undefined && !compileWaits;
  // What stands on the points of overlays and what the author's own Lua places are on the map
  // however the project's features are written. A features file is only where they are not.
  const featureCount =
    (featuresFromDoc === false
      ? features.inFileCount
      : writtenFeatures.length) +
    allPlaced.length -
    mapDoc.doc.features.length +
    features.authorsOwn;
  /** The engine leaves out what is over its limit, which would be walls. */
  const roomsWhyNot =
    featuresFromDoc !== false &&
    pieceFeatures.length > 0 &&
    featureCount > MOST_FEATURES
      ? t`The map has ${formatNumber(featureCount)} features, and the engine has room for ${formatNumber(MOST_FEATURES)}. The rooms have ${formatNumber(pieceFeatures.length)} of them. Make some rooms smaller, or take away features that you placed.`
      : null;
  const manyFeatures =
    roomsWhyNot === null && featureCount > MANY_FEATURES
      ? t`The map has ${formatNumber(featureCount)} features. A match gets slow above ${formatNumber(MANY_FEATURES)}.`
      : null;
  const featuresWhyNot = features.loading
    ? t`Reading the features…`
    : features.placed.length + pieceFeatures.length === 0
      ? features.errors.length > 0
        ? t`The features could not be read: ${features.errors[0]}`
        : t`This project places no features.`
      : undefined;
  const featuresShown = layersOn.has("features") && !featuresWhyNot;
  const onLandforms: Omit<Parameters<typeof useRampToolState>[0], "active"> = {
    handle: sceneHandle,
    worldWidth: textureInfo?.width ?? 0,
    worldHeight: textureInfo?.height ?? 0,
    symmetry: mirrorOn ? symmetry : "none",
    folder: docFolder,
    doc: mapDoc.doc,
    change: changeDoc,
    heights: patchTool.heights,
    live: patchTool.live,
    shown: mirroredDoc && { doc: mirroredDoc, heights: mirroredGround.heights },
    dragLandforms: (dragged) => {
      // First, because the heights draw the frame.
      landformPaint.drag(dragged);
      patchTool.dragLandforms(dragged);
    },
    materials,
    order: painted.order,
    focusOn,
    whyNot: groundWhyNot,
  };
  const rampTool = useRampToolState({
    ...onLandforms,
    active: tool.id === "ramp" && mapDoc.ready,
  });
  const pathTool = usePathToolState({
    ...onLandforms,
    active: tool.id === "path" && mapDoc.ready,
    bare: patchTool.bare,
  });
  /** What the zones and markings of the floors go round. */
  const onFloors = useMemo(
    () => ({ features: besidePieces, metalSpots: ownSpots }),
    [besidePieces, ownSpots],
  );
  /** What Compile puts on the ground for the rooms. The 3D view draws the same. */
  const roomsWithFloors = useCallback(
    (): PlacedRooms | undefined =>
      laidRooms && {
        ...laidRooms,
        ...(rooms && textureInfo && placedFloors(rooms, textureInfo, onFloors)),
        ...(spotsInRooms.length > 0 && { spots: groundSpots(spotsInRooms) }),
        ...(rooms &&
          madePieces &&
          textureInfo &&
          // Without its lamps on the map a floor has no light.
          featuresFromDoc !== false && {
            lights: roomLights(
              gridOf(rooms, textureInfo),
              rooms,
              madePieces,
              besidePieces,
            ),
          }),
      },
    [
      laidRooms,
      rooms,
      textureInfo,
      besidePieces,
      onFloors,
      spotsInRooms,
      madePieces,
      featuresFromDoc,
    ],
  );
  const roomsToDraw = useMemo(
    () => pieceView && { view: pieceView, placed: roomsWithFloors },
    [pieceView, roomsWithFloors],
  );
  const roomGround = useRoomGround(roomsToDraw, {
    ...{ on: roomsDressed, folder: docFolder },
    width: textureInfo?.width ?? 0,
    height: textureInfo?.height ?? 0,
    onError: (error) => {
      const line = t`The 3D view shows plain floors, because their ground could not be drawn: ${error}`;
      setLogLines((all) => [...all, { stream: "err", line }]);
    },
  });
  const pieceLayer = useSceneLayer(createRoomPiecesLayer, {
    ...{ handle: hasRooms ? sceneHandle : null, groundAt },
    worldWidth: textureInfo?.width ?? 0,
    worldHeight: textureInfo?.height ?? 0,
  });
  // Drawing and changing rooms, halls and their doors under the Rooms tool.
  const roomTool = useRoomToolState({
    active: tool.id === "rooms" && mapDoc.ready,
    handle: sceneHandle,
    worldWidth: textureInfo?.width ?? 0,
    worldHeight: textureInfo?.height ?? 0,
    symmetry: mirrorOn ? symmetry : "none",
    groundAt,
    folder: docFolder,
    doc: mapDoc.doc,
    change: changeDoc,
    heights: patchTool.heights,
    focusOn,
    dressed: roomsDressed,
    hidePieces: (shapes) => {
      if (!shapes || !pieceView || !textureInfo)
        return pieceLayer?.hide(shapes);
      const others = pieceView.shapes.filter(({ id }) => !shapes.has(id));
      const grid = gridOf({ shapes: others }, textureInfo);
      pieceLayer?.hide(shapes, { ...pieceView, grid, shapes: others });
    },
    pieceModels: features.pieceModels,
    pieceCount: madePieces?.pieces.length ?? 0,
    starts: placedStarts,
    ...{ onMap: onFloors, roomPieces: madePieces },
    groundPictures: roomGround.pictures,
    changeStyle: pickStyle,
    takeStyleLight:
      rooms && !hasStyleLight(styleOf(rooms), pageInfo) ? takeStyleLight : null,
    lightOff: running || resizing || !docFolder || !mapDoc.ready || !fileRead,
  });
  useEffect(() => {
    pieceLayer?.setPictures(roomGround.pictures);
  }, [pieceLayer, roomGround.pictures]);
  useEffect(() => {
    pieceLayer?.setModels(features.pieceModels, features.light);
  }, [pieceLayer, features.pieceModels, features.light]);
  useEffect(() => {
    pieceLayer?.draw(roomsDressed ? pieceView : null);
  }, [pieceLayer, roomsDressed, pieceView]);
  // The run takes a while, so what it replaces is read when it ends.
  const current = useRef({ doc: mapDoc.doc, mapinfo, advanced, library });
  current.current = { doc: mapDoc.doc, mapinfo, advanced, library };
  async function keepMirrored() {
    // Before any copy is written.
    const fault = groundFaultText({
      heights: sculpted.damaged,
      paint: sculpted.paintDamaged,
      rulesOff: sculpted.rulesDamaged,
      featuresOff: sculpted.featuresDamaged,
      protected: sculpted.protectedDamaged,
    });
    if (fault) {
      make.setError(fault);
      return;
    }
    openedForRun.current = !outputOpen;
    setOutputOpen(true);
    const done = await make.write((rule, blend) =>
      sculpted.remake({
        heights: (changes, map) => ({
          changes: mirrorChanges(changes, map, rule, blend),
          map,
        }),
        bytes: (squares) => mirrorPaint(squares, rule),
      }),
    );
    if (openedForRun.current) {
      openedForRun.current = false;
      setOutputOpen(false);
    }
    if (!done?.own) return;
    const { doc, mapinfo: info, advanced: fields, library } = current.current;
    const copy = (path: string) => done.copies.get(path.trim()) ?? path;
    const heightmap =
      done.copies.get(heightSource.path ?? "") ?? fields.heightmap;
    // Only these, so that undo leaves what is typed in the other fields.
    const copied = ["heightmap", "minimap", ...FORM_FILES] as const;
    const beforeFields = {
      texture: maintexture,
      noclampFor: autoNoclampFor.current,
      advanced: Object.fromEntries(copied.map((key) => [key, fields[key]])),
    };
    const afterFields = {
      texture: copy(maintexture),
      // The copy has the same heights, so No clamp stays on for it.
      noclampFor: autoNoclampFor.current && heightmap,
      advanced: {
        ...Object.fromEntries(copied.map((key) => [key, copy(fields[key])])),
        heightmap,
      },
    };
    const beforeRows = info.startRows;
    const afterRows = beforeRows && mirrorStartRows(beforeRows, done.rule);
    const nextDoc = mapDoc.ready
      ? withRemade(mirrorDoc(doc, done.rule, library), done.own)
      : doc;
    const place = (
      to: typeof beforeFields,
      startRows: MapinfoDraft["startRows"],
    ) => {
      // Before the form, which keeps it.
      autoNoclampFor.current = to.noclampFor;
      setMaintexture(to.texture);
      setAdvanced((a) => ({ ...a, ...to.advanced }));
      setMapinfo((m) => ({ ...m, startRows }));
    };
    place(afterFields, afterRows);
    const docStep = mapDoc.change(nextDoc);
    history.push({
      undo: () => {
        place(beforeFields, beforeRows);
        if (docStep) mapDoc.undo();
      },
      redo: () => {
        place(afterFields, afterRows);
        if (docStep) mapDoc.redo();
      },
    });
    filesChanged();
  }
  // Map size: ground added or cut off at the sides, in new files and in one step (#6656).
  const cleaned = useCleanGround({
    folder: docFolder,
    home: named,
    ready: mapDoc.ready && !filling,
    form: [form, groundDetail],
  });
  const sizeShown = settings.open && openSections.includes("size");
  const resize = useMapResize({
    // The new ground starts at the edge as it is sculpted, so a stroke has to be written first.
    map:
      !sculpted.saving &&
      docFolder &&
      maintexture &&
      advanced.heightmap.trim() &&
      Number.isFinite(authorMin) &&
      Number.isFinite(authorMax)
        ? {
            folder: docFolder,
            texture: maintexture,
            heightmap: advanced.heightmap.trim(),
            heightFilter: advanced.heightFilter,
            minHeight: authorMin,
            maxHeight: authorMax,
            noclamp: advanced.noclamp,
            tiles: placedGround().tiles,
            patches: placedPatches(),
          }
        : null,
    size: textureInfo,
    others: wholeMapFiles(advanced, groundDetail),
    symmetry,
    outDir,
    folder: docFolder,
    revision: filesVersion,
    open: sizeShown,
  });
  // What is typed shows on the stage while its fields do.
  // One of a hundred thousand units would hold up the page for seconds.
  const stageOutline =
    !sizeShown ||
    (resize.next && tooManyUnits(resize.next.width, resize.next.height))
      ? null
      : resize.outline;
  useSizeOutline({
    handle: sceneHandle,
    worldWidth: textureInfo?.width ?? 0,
    worldHeight: textureInfo?.height ?? 0,
    outline: stageOutline,
    groundAt,
  });
  useNewMapView({
    handle: sceneHandle,
    worldWidth: textureInfo?.width ?? 0,
    worldHeight: textureInfo?.height ?? 0,
    outline: stageOutline,
    cleared: resize.cleared || !sizeShown,
    groundAt,
  });
  const edgesApart = useExtendPreview({
    handle: sceneHandle,
    worldWidth: textureInfo?.width ?? 0,
    worldHeight: textureInfo?.height ?? 0,
    extension: stageOutline?.extension ?? null,
    groundAt,
  });
  // What is cut off with the size that is typed.
  const typedUnits = resize.outline?.added;
  const cutLost = useMemo(() => {
    if (!textureInfo || !typedUnits) return NOTHING_LOST;
    const resized = resizedBy(textureInfo, typedUnits);
    const { lost } = resizeDoc(mapDoc.doc, resized, library);
    const starts = resizeStartRows(
      mapinfo.startRows,
      folderInfo?.startPositions ?? [],
      resized,
    );
    // The project's own features take the place of those in the features file.
    const inFile = placesFeatures(mapDoc.doc) ? [] : features.inFeaturesFile;
    return {
      ...lost,
      features:
        lost.features + inFile.filter((at) => isCutOff(at, resized)).length,
      startPositions: starts.lost,
    };
  }, [
    typedUnits,
    textureInfo,
    mapDoc.doc,
    library,
    mapinfo.startRows,
    folderInfo,
    features.inFeaturesFile,
  ]);
  const copyNotes = useExtendNotes({
    extension: resize.outline?.extension ?? null,
    size: textureInfo,
    doc: mapDoc.doc,
    library,
    startRows: mapinfo.startRows,
    inFile: folderInfo?.startPositions ?? undefined,
    paintedLight: resize.left?.paintedLight ?? false,
  });
  const resizeWhyNot = !docFolder
    ? t`Choose an output folder first.`
    : !textureInfo
      ? t`Needs the size of the ground picture, which has not been read.`
      : !advanced.heightmap.trim() ||
          !Number.isFinite(authorMin) ||
          !Number.isFinite(authorMax)
        ? t`Needs a heightmap, a Min height and a Max height, under Terrain.`
        : undefined;
  /** The start positions of mapinfo.lua, which has those that the form leaves empty. */
  async function startsInFile() {
    const { mapinfo: file } = await mcInspectProject({
      opts: {
        outDir,
        seedFrom,
        images: [],
        metalmap: "",
        featuresFile: "",
        folder: docFolder,
      },
    });
    if (!file)
      throw new Error(
        t`The map's mapinfo.lua cannot be read, so its start positions would stay behind. Correct the file first.`,
      );
    return file.teams;
  }
  function placeSized(to: SizedForm) {
    // Before the form, which keeps it.
    autoNoclampFor.current = to.noclampFor;
    setMaintexture(to.texture);
    setTextureInfo(to.size);
    setAdvanced((a) => ({ ...a, ...to.advanced }));
    setGroundDetail((ground) => withDetail(ground, to.detail));
    setMapinfo((m) => ({ ...m, startRows: to.startRows }));
    // The compiled map has the other size, and its package would have these places.
    setResult(null);
    clearPackage();
    resetMeasure();
  }
  async function applySize() {
    const size = textureInfo;
    if (!size) return;
    setResizing(true);
    try {
      let inFile = needsFileStarts(mapinfo.startRows)
        ? await startsInFile()
        : null;
      const mapWasChanged = t`The map was changed while the files were written, so it has its old size. Select Apply again.`;
      const done = await resize.write(mapWasChanged);
      if (!done) return;
      const { grown, added, endsSymmetry, extension } = done;
      const resized = resizedBy(size, added);
      // A row can have been emptied during the run.
      if (!inFile && needsFileStarts(current.current.mapinfo.startRows))
        inFile = await startsInFile();
      const squares = await sculpted.remake({
        heights: (changes, map) => ({
          ...{ map: samplesOf(resized.to), by: resized.by },
          changes: extension
            ? copiedChanges(changes, map, extension, size)
            : movedChanges(changes, map, resized),
        }),
        bytes: (all) =>
          extension
            ? copiedPaint(all, extension, size)
            : movedPaint(all, resized),
      });
      const { doc, mapinfo: info, advanced: fields } = current.current;
      // The new ground does not start at the edge that a stroke has made or painted since.
      if (
        !squares ||
        strokesOf(doc) !== strokes ||
        doc.strokes?.paint !== mapDoc.doc.strokes?.paint
      )
        throw new Error(mapWasChanged);
      for (const path of Object.values(grown.files)) invalidateImage(path);
      const rows = extension
        ? extendStartRows(info.startRows, inFile ?? [], extension, size)
        : resizeStartRows(info.startRows, inFile ?? [], resized).rows;
      const { before, after } = grownForm(
        {
          texture: maintexture,
          size,
          advanced: fields,
          ground: groundDetail,
          noclampFor: autoNoclampFor.current,
        },
        grown,
        {
          before: info.startRows,
          after: rows,
        },
      );
      const { doc: placed } = extension
        ? extendDoc(doc, extension, size, library)
        : resizeDoc(doc, resized, library);
      const moved = withRemade(placed, squares);
      placeSized(after);
      const docStep = mapDoc.change(
        endsSymmetry ? { ...moved, symmetry: "none" } : moved,
      );
      history.push({
        undo: () => {
          placeSized(before);
          if (docStep) mapDoc.undo();
        },
        redo: () => {
          placeSized(after);
          if (docStep) mapDoc.redo();
        },
      });
      resize.reset();
      filesChanged();
    } catch (e) {
      resize.setError(errorText(e));
    } finally {
      setResizing(false);
    }
  }
  // The heights under the Sea level control while it is dragged, shown on the
  // view before they are written.
  const [seaPreview, setSeaPreview] = useState<HeightPair | null>(null);
  const formHeights: HeightPair = {
    minHeight: numOr(advanced.minh, 0),
    maxHeight: numOr(advanced.maxh, 1),
  };
  // The view's range, which the tiles and the patches can make wider than the form's.
  const viewRange: HeightPair = raisedNow ?? formHeights;
  const shownRange =
    seaPreview ??
    (mirroredView ? (mirroredGround.heights ?? formHeights) : viewRange);
  const { minHeight: viewLow, maxHeight: viewHigh } = viewRange;
  // A key press on the slider gives its preview after its commit, and that one would
  // stay over whatever the heights became next.
  // biome-ignore lint/correctness/useExhaustiveDependencies: new heights are the trigger
  useEffect(() => setSeaPreview(null), [viewLow, viewHigh]);
  // What was sculpted lies on the ground and goes with it.
  const landMoves = hasTiles || patchesRaise || landforms.length > 0;
  /** The view's range with the sea where `next` has it, moved by whole elmos so that
   *  the form's heights stay whole. */
  const atSea = (next: HeightPair) => {
    if (!landMoves || !raisedNow) return { ...next, by: 0 };
    const by = Math.round(next.minHeight - viewRange.minHeight);
    return {
      minHeight: viewRange.minHeight + by,
      maxHeight: viewRange.maxHeight + by,
      by,
    };
  };
  /** Writes what the Sea level control was let go at. With tiles or ramps on the map, or
   *  patches with heights, they move as far as the author's ground, or the land would come
   *  apart. */
  function commitSeaLevel(next: HeightPair) {
    if (!landMoves) {
      changeAdvanced({
        ...advanced,
        minh: String(next.minHeight),
        maxh: String(next.maxHeight),
      });
      return;
    }
    const { by } = atSea(next);
    const lifted = raiseLandforms(
      raisePatches(raiseTiles(mapDoc.doc, by), by),
      by,
    );
    if (by === 0 || !mapDoc.change(lifted)) return;
    const before = { minh: advanced.minh, maxh: advanced.maxh };
    const moved = (height: number) =>
      String(Math.round((height + by) * 1000) / 1000);
    const after = { minh: moved(authorMin), maxh: moved(authorMax) };
    const place = (range: typeof before) =>
      setAdvanced((a) => ({ ...a, ...range }));
    place(after);
    history.push({
      undo: () => {
        place(before);
        mapDoc.undo();
      },
      redo: () => {
        place(after);
        mapDoc.redo();
      },
    });
  }
  const { strokes: allStrokes, materials: allMaterials } = mapDoc.doc;
  // Plain ones have no part in it.
  const madeOf =
    landformMaterials(landforms).length > 0 ? landforms : undefined;
  const detailOf = useMemo(
    () =>
      detailMaterials(
        {
          ...{ strokes: allStrokes, materials: allMaterials },
          landforms: madeOf,
        } as MapDoc,
        docFolder,
        rules,
      ),
    [allStrokes, allMaterials, madeOf, docFolder, rules],
  );
  const groundPreview = useGroundPreview(groundDetail, {
    heightmap: raised ? tileFile?.path : heightSource.path,
    revision: tileFile?.revision ?? heightSource.revision,
    minHeight: tileFile?.minHeight ?? formHeights.minHeight,
    maxHeight: tileFile?.maxHeight ?? formHeights.maxHeight,
    texture: maintexture,
    outDir,
    filesVersion,
    tiles: raised && tileFile ? tileFile : undefined,
    materials: detailOf,
  });

  const measureTool = useMeasureTool({
    handle: sceneHandle,
    active: tool.id === "measure",
    worldWidth: textureInfo?.width ?? 0,
    worldHeight: textureInfo?.height ?? 0,
    groundAt: standsAt,
  });
  const resetMeasure = measureTool.reset;
  // Points from another map mean nothing on this one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder and the picked texture are the triggers
  useEffect(() => resetMeasure(), [docFolder, pickId, resetMeasure]);
  // The sun, dragged or typed under the Sun tool. One step for undo.
  const viewSwitches = useRef<HTMLDivElement>(null);
  const sunTool = useSunTool({
    over: viewSwitches,
    handle: sceneHandle,
    active: tool.id === "sun",
    sunDir: withFormAppearance(appearance, typedInfo).sunDir ?? PREVIEW_SUN_DIR,
    onWrite: (dir) => {
      const from = mapinfo.sunDir;
      const to = dir.map(String) as MapinfoDraft["sunDir"];
      const place = (sunDir: MapinfoDraft["sunDir"]) =>
        setMapinfo((m) => ({ ...m, sunDir }));
      place(to);
      history.push({ undo: () => place(from), redo: () => place(to) });
    },
  });
  // Protects the ground under features (issue #7524).
  const [protectBusy, setProtectBusy] = useState(false);
  const [protectError, setProtectError] = useState<LeftOut | null>(null);
  const protectLatest = useRef({ folder: docFolder, sculpted });
  protectLatest.current = { folder: docFolder, sculpted };
  async function protectUnder(chosen: MapFeature[]) {
    if (!textureInfo) return;
    setProtectBusy(true);
    setProtectError(null);
    const types = await features.readTypes();
    setProtectBusy(false);
    const { folder, sculpted } = protectLatest.current;
    if (folder !== docFolder) return;
    const under = groundUnder(chosen, types, textureInfo, sculpted.protected);
    if (under.moves) sculpted.keepOff(under.moves);
    if (under.unknown.length > 0) {
      const names = formatList(under.unknown, "conjunction");
      const why = t`The ground under these is not protected, because their size is not known: ${names}`;
      setProtectError({ names: under.unknown, why });
    }
    // The author sees what it did.
    if (under.unknown.length < chosen.length) setLayer("protected", true);
  }
  // Placing, moving, selecting and removing features under the Features tool.
  const featureTool = useFeatureToolState({
    active: tool.id === "features" && mapDoc.ready,
    handle: sceneHandle,
    worldWidth: textureInfo?.width ?? 0,
    worldHeight: textureInfo?.height ?? 0,
    groundAt: standsAt,
    doc: mapDoc.doc,
    change: changeDoc,
    rule: mirrorRule,
    files: features,
    middles: () =>
      rooms && textureInfo
        ? middlesOf(rooms, floorsOf(rooms, textureInfo, onFloors))
        : [],
    ground: {
      heights: walked.heights,
      // The spots the view marks: the saved ones, or else the metal map's.
      metal: savedSpots.length > 0 ? savedSpots : metalSpots,
      starts: placedStarts,
    },
    protection: {
      protect: (chosen) => void protectUnder(chosen),
      protectBusy: protectBusy || !sculpted.protectedReady || !textureInfo,
      ...{ whyNotProtect, protectError },
    },
    project: {
      folder: docFolder,
      setGrassMap: (vegmap) =>
        changeAdvanced({ ...advancedRef.current, vegmap }),
      filesChanged,
    },
  });
  // Drawing, moving and removing start boxes under the Start boxes tool.
  const boxTool = useBoxToolState({
    active: tool.id === "startBoxes" && mapDoc.ready,
    handle: sceneHandle,
    groundAt: standsAt,
    doc: mapDoc.doc,
    change: changeDoc,
    rule: mirrorRule,
    outDir,
    mapName: outSuffix.trim(),
    // Replaces the rows, which are the form's and so not in the map document.
    fillStartPositions: (positions) => {
      const from = startRows;
      const to = positions.map((p) => ({
        x: p ? String(Math.round(p.x)) : "",
        z: p ? String(Math.round(p.z)) : "",
      }));
      if (JSON.stringify(from) === JSON.stringify(to)) return;
      const set = (rows: typeof from) =>
        setMapinfo((m) => ({ ...m, startRows: rows }));
      set(to);
      history.push({ undo: () => set(from), redo: () => set(to) });
    },
  });
  // Overlays and their points, under the Points tool.
  const pointCount = (mapDoc.doc.overlays ?? []).reduce(
    (sum, one) => sum + one.points.length,
    0,
  );
  const pointTool = usePointToolState({
    active: tool.id === "points" && mapDoc.ready,
    ready: mapDoc.ready,
    shown: layersOn.has("points") && pointCount > 0,
    handle: sceneHandle,
    groundAt: standsAt,
    doc: mapDoc.doc,
    change: changeDoc,
    rule: mirrorRule,
    outDir,
    filesVersion,
    focusOn: (point) => focusOn(point),
    onNeedKey: settings.openForTool,
  });
  const lastLook = lookSettings(mapDoc.doc.tileLook?.settings);
  // Whose sea floor it is says what to take out where nothing was kept.
  const { tileLook } = mapDoc.doc;
  const unknownLook =
    !!tileLook &&
    (!isGiven(givenLook, tileLook) ||
      // A world over a match that nothing was kept of.
      (!givenLook.ground && !tileLook.ownGround));
  // Whether the next look with a sea has the floor painted hangs on it too.
  const noSeaYet = tileLook?.seaFloor === undefined && !hasSea(tileLook);
  // So does whether the lava under it is an import's, which that opens for ships.
  const unknownLava =
    !tileLook?.importType &&
    mayHaveLava(tileLook, mapinfo.terrainRows, folderInfo?.terrainTypes);
  const wantsImport = unknownLook || noSeaYet || unknownLava;
  const importFloor = useImportFloor(docFolder, outDir, wantsImport);
  const importUnread = wantsImport && importFloor === undefined;
  // A decompiled import is known by its water.
  const importPainted = importFloor === true || (!tileLook && !!seaPaint(look));
  /** `next` with the sea floor painted or not, as the look before it leaves that. */
  const withFloor = (next: TileLook, matched: boolean) =>
    withSeaFloor(next, tileLook, matched, importPainted);
  /** Gives the map what the tiles of a set were made for: its light, sky and water, and
   *  the note of it in the document. One step for undo. */
  const matchTiles = (set: string, settings: LookSettings) => {
    const shine = settings.planet.toLowerCase() === "metal";
    const next = { set, settings, ...(shine && { shine }) };
    giveLook(withFloor(next, true), true);
  };
  /** Gives the map the sky, fog and water of a world, and leaves its ground alone. With no
   *  world it takes out the look that the map has, and what Match did to its ground. */
  function pickWorld(world: World | null) {
    const last = mapDoc.doc.tileLook;
    if (!world) {
      giveLook(undefined, !last?.ownGround);
      return;
    }
    const ownGround = !last || last.ownGround;
    const given = { set: "", settings: world.look };
    // The shine of the tiles is their ground's.
    const next = ownGround
      ? { ...given, ownGround }
      : { ...given, ...(last.shine && { shine: last.shine }) };
    giveLook(withFloor(next, false), false);
  }
  /** Gives the map the ground, sky and water of a Look, over the ones that a Look or a world
   *  gave it before. One step for undo. `doc` is the document as it is by now. */
  function setLook(
    look: Look,
    copies: ReadonlyMap<string, Material>,
    doc: MapDoc,
  ) {
    const last = doc.tileLook;
    const sky = skyOf(look);
    giveLook(
      sky && withFloor(sky, false),
      !!last && !last.ownGround,
      withGroundLook(doc, look, copies),
    );
  }
  // Its materials are copied first, and the page has moved on by then.
  const setLookNow = useRef(setLook);
  setLookNow.current = setLook;
  const pickLook = (look: Look) =>
    materials.withKinds(kindsOf(look), (copies, doc) =>
      setLookNow.current(look, copies, doc),
    );
  /** Gives the rooms of the map another style, with its light where the map has none that the
   *  author chose. One step for undo. */
  function pickStyle(doc: MapDoc, style: RoomStyle) {
    if (lookOff || choseLight(mapDoc.doc, pageInfo)) changeDoc(doc);
    else giveLook(withFloor(styleLook(style), false), false, doc);
  }
  /** Gives the map all of the light of its style, over what the author chose. */
  function takeStyleLight() {
    const { rooms, tileLook: last } = mapDoc.doc;
    if (!rooms || lookOff) return;
    const next = withFloor(styleLook(styleOf(rooms)), false);
    giveLook(next, !!last && !last.ownGround, mapDoc.doc, true);
  }
  function paintSeaFloor(on: boolean) {
    const { doc } = mapDoc;
    if (doc.tileLook)
      changeTiles({ ...doc, tileLook: { ...doc.tileLook, seaFloor: on } });
  }
  function giveLook(
    tileLook: TileLook | undefined,
    onGround: boolean,
    /** The document that gets the look. */
    now = mapDoc.doc,
    /** Over what the author has changed since the last look. */
    all = false,
  ) {
    const writes = infoWrites.current;
    const lastGiven = givenLook;
    const change = changeLook(
      tileLook,
      onGround,
      mapDoc.doc.tileLook,
      lastGiven,
      pageInfo,
      // Until that is read, nothing is taken out that can be the import's.
      importFloor !== false,
      all,
    );
    const { file } = pageInfo;
    const first = putLook(
      { draft: mapinfo, fills: lookFills.current },
      change.put,
      file,
    );
    // What the step has put on the page, and what was there before.
    let { put, before } = first;
    let ground = change.detail && { ...change.detail, from: groundDetail };
    let turns = true;
    const { tileLook: _last, ...others } = now;
    const { doc, adds, addType, removeType } = withDeadlyType(
      tileLook ? { ...others, tileLook } : others,
      importPainted,
    );
    const docStep = mapDoc.change(doc);
    if (!change.changes && !adds && !docStep) return;
    noFog.note();
    const written = () => infoWrites.current !== writes;
    const since = (given: GivenLook | null) =>
      written() ? writtenLook(given) : given;
    const place = (next: { form: FilledForm; before: BeforeStep }) => {
      before = next.before;
      lookFills.current = next.form.fills;
      setMapinfo(next.form.draft);
      if (ground && turns) setGroundDetail(ground.to);
      addType();
      setGivenLook(since(change.given));
    };
    place(first);
    // What the author has changed since the last step stays as it is.
    history.push({
      undo: () => {
        const { draft, ground: detail } = latestInfo.current;
        const last = { draft, fills: lookFills.current };
        const next = undoLook(last, put, before, written());
        lookFills.current = next.form.fills;
        setMapinfo(next.form.draft);
        put = next.put;
        if (ground) {
          turns = sameJson(detail, ground.to);
          if (turns) setGroundDetail(ground.from);
        }
        removeType();
        setGivenLook(since(lastGiven));
        if (docStep) mapDoc.undo();
      },
      redo: () => {
        const { draft, ground: detail } = latestInfo.current;
        if (ground && turns) ground = { ...ground, from: detail };
        const last = { draft, fills: lookFills.current };
        place(redoLook(last, put, file, written()));
        if (docStep) mapDoc.redo();
      },
    });
  }
  const unread = fileRead
    ? null
    : fileError === null
      ? t`The map's mapinfo.lua has not been read.`
      : t`The map's mapinfo.lua cannot be read: ${fileError}`;
  // When no world and no Look can be picked, and why.
  const lookOff =
    running ||
    resizing ||
    !docFolder ||
    !mapDoc.ready ||
    unread !== null ||
    importUnread;
  const lookProblem = !docFolder
    ? t`Choose an output folder first.`
    : fileError && unread;
  // Placing, moving and removing terrain tiles under the Tiles tool.
  const tileTool = useTileToolState({
    // A tile that is placed while the map gets larger could land at its old place.
    active: tool.id === "tiles" && mapDoc.ready && !resizing,
    handle: sceneHandle,
    worldWidth: textureInfo?.width ?? 0,
    worldHeight: textureInfo?.height ?? 0,
    symmetry: mirrorOn ? symmetry : "none",
    groundAt,
    folder: docFolder,
    doc: mapDoc.doc,
    change: changeTiles,
    library,
    ground: tileGround,
    whyNot: !docFolder
      ? t`Choose an output folder first.`
      : !textureInfo
        ? t`Tiles need the size of the ground picture, which has not been read.`
        : !advanced.heightmap.trim()
          ? t`Needs a heightmap, a Min height and a Max height, under Terrain.`
          : authorHeights.error
            ? t`Tiles need the map's heights, under Terrain: ${authorHeights.error}`
            : null,
    match: matchTiles,
    unread:
      unread ??
      (docFolder && importUnread
        ? t`Coilbox is still reading the project.`
        : null),
    cutMap:
      advanced.heightmap.trim() &&
      Number.isFinite(authorMin) &&
      Number.isFinite(authorMax)
        ? cutMap
        : null,
  });
  // The tool says what went wrong in its panel, which may have been hidden since.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new error is the trigger
  useEffect(() => {
    if (tileTool.error && tool.id === "tiles") settings.openForTool();
  }, [tileTool.error]);
  const lookMismatch = useMemo(
    () =>
      fileKnown
        ? lookMismatches(mapDoc.doc, pageInfo, tileTool.looks, (planet) => {
            const style = styleOfSky(planet);
            const own = style ? STYLE_NAMES[style] : lookOfSky(planet)?.name;
            return own ? i18n._(own) : worldOf(planet)?.name;
          })
        : [],
    [fileKnown, mapDoc.doc, pageInfo, tileTool.looks, i18n],
  );
  // Lava or cloud that units can cross, since its terrain type was removed or changed.
  const deadly = fileRead ? deadlyType(mapDoc.doc, seaOf) : null;
  const uncrossable = mapDoc.doc.tileLook?.uncrossable;
  const crossed =
    uncrossable === undefined ||
    canCross(uncrossable, mapinfo.terrainRows, folderInfo?.terrainTypes)
      ? deadly
      : null;
  const selectTiles = tileTool.select;
  // A selection from another project would be of tiles that are not there, and this one can
  // have no copy of a tile in hand.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder and the picked texture are the triggers
  useEffect(() => selectTiles([]), [docFolder, pickId, selectTiles]);
  const resetBoxes = boxTool.reset;
  // A selection or a half drawn box from another project has no place here.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder and the picked texture are the triggers
  useEffect(() => resetBoxes(), [docFolder, pickId, resetBoxes]);
  const resetPoints = pointTool.reset;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder and the picked texture are the triggers
  useEffect(() => resetPoints(), [docFolder, pickId, resetPoints]);
  const selectFeatures = featureTool.select;
  // A selection from another project would point at features that are not there.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder and the picked texture are the triggers
  useEffect(() => selectFeatures([]), [docFolder, pickId, selectFeatures]);
  /** Turn the camera to a spot, as the scenario editor turns it to a unit. */
  function focusOnSpot(index: number) {
    const spot = savedSpots[index];
    if (spot) focusOn(spot);
  }
  /** `radius` is how far round the point to show, in elmos. */
  function focusOn(point: MapPoint, radius = extractorRadius) {
    if (!sceneHandle) return;
    const { camera, controls, render, scale } = sceneHandle;
    const at = worldToScene(
      point,
      textureInfo?.width ?? 0,
      textureInfo?.height ?? 0,
      scale,
    );
    const distance = Math.min(
      controls.maxDistance,
      Math.max(controls.minDistance, focusDistance(radius) * scale),
    );
    const height = (standsAt?.(point) ?? 0) * scale;
    const stand = focusCamera(at, distance);
    controls.target.set(at.x, height, at.z);
    camera.position.set(stand.x, height + stand.y, stand.z);
    controls.update();
    render();
  }
  // The minimap drawn from the 3D view, saved in the project's folder.
  const [minimapBusy, setMinimapBusy] = useState(false);
  const [minimapError, setMinimapError] = useState<string | null>(null);
  const [minimapMade, setMinimapMade] = useState(0);
  const sceneNow = useRef(sceneHandle);
  sceneNow.current = sceneHandle;
  const folderNow = useRef(docFolder);
  folderNow.current = docFolder;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder and the picked texture are the triggers
  useEffect(() => setMinimapError(null), [docFolder, pickId]);
  const featureSetWanted =
    minimapFeatures && (features.loading || features.placed.length > 0);
  const minimapWhyNot =
    !sceneHandle || !textureInfo
      ? t`Needs the map in the 3D view.`
      : !docFolder
        ? t`Choose an output folder first.`
        : featureSetWanted && !features.set
          ? t`Reading the features…`
          : undefined;
  async function makeMinimapFromView() {
    const handle = sceneHandle;
    const folder = docFolder;
    if (!handle) return;
    setMinimapError(null);
    if (!handle.terrain?.material.map) {
      setMinimapError(t`The map's colour is still loading. Try again.`);
      return;
    }
    const current = () =>
      sceneNow.current === handle && folderNow.current === folder;
    setMinimapBusy(true);
    try {
      const png = await makeMinimap(
        handle,
        pieceView && {
          view: pieceView,
          // The view may not have read them, or in another style.
          models: await readPieceModels(folder, pieceView.style),
          pictures: await roomGround.latest(),
          withFeatures: minimapFeatures,
        },
        // The minimap is of the map in every game.
        minimapFeatures && features.set
          ? { ...features.set, light: undefined }
          : null,
        current,
      );
      if (!png || !current()) return;
      const { path } = await mcWriteMinimap({ folder, png: Array.from(png) });
      invalidateImage(path);
      setMinimapMade((n) => n + 1);
      changeAdvanced({ ...advancedRef.current, minimap: path });
    } catch (e) {
      if (current()) setMinimapError(errorText(e));
    } finally {
      setMinimapBusy(false);
      filesChanged();
    }
  }
  // A selection from another project would point at a spot that is not there.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder and the picked texture are the triggers
  useEffect(() => setSelectedSpot(null), [docFolder, pickId]);
  // The spots the project's own layout file places, offered by the Metal tool.
  useEffect(() => {
    setLayout(NO_LAYOUT);
    if (!docFolder) return;
    let live = true;
    mcReadMetalLayout({ folder: docFolder })
      .then((r) => {
        if (live) setLayout({ spots: r.spots, error: null });
      })
      .catch((e: unknown) => {
        if (live) setLayout({ spots: [], error: errorText(e) });
      });
    return () => {
      live = false;
    };
  }, [docFolder]);
  const measuredSpots = useMemo(
    () =>
      metal.grid
        ? docSpots(findSpots(metal.grid, extractorRadius), imageMaxMetal)
        : [],
    [metal.grid, extractorRadius, imageMaxMetal],
  );

  const extractor = useExtractorChoice(
    gameChoice,
    tool.id === "metal" ||
      openSections.includes("metal") ||
      openSections.includes("playability"),
  );
  const startComparison = useStartComparison({
    handle: sceneHandle,
    heights: walked.heights,
    starts: placedStarts,
    boxes: mapDoc.doc.startBoxes,
    spots: savedSpots.length > 0 ? savedSpots : foundSpots,
    extractorRadius,
    game: gameChoice,
    wanted:
      openSections.includes("playability") && advanced.heightmap.trim() !== "",
  });
  const { chosenSpots } = startComparison;
  useEffect(() => setStartSpots(chosenSpots), [chosenSpots]);
  const terrainSwitches = useTerrainLayerSwitches({
    handle: sceneHandle,
    heights: sourceHeights.heights,
    heightsError: sourceHeights.error,
    withRooms: laidRooms ? walked : null,
    live: patchTool.live,
    settling: raised && raisedNow !== raisedStill,
    on: layersOn,
    game: gameChoice,
  });
  const groundMapSwitches = useGroundMapSwitches({
    handle: sceneHandle,
    texture: textureInfo,
    typemap: advanced.typemap.trim(),
    vegmap: advanced.vegmap.trim(),
    terrainRows: mapinfo.terrainRows,
    on: layersOn,
  });
  // Nothing is said of a feature until a game's have been read.
  const featureNames = useMemo(
    () =>
      kindFeatures &&
      features.gameName &&
      !features.typesLoading &&
      features.gameNames.length > 0
        ? new Set(features.types.map((type) => type.name.toLowerCase()))
        : null,
    [
      kindFeatures,
      features.gameName,
      features.typesLoading,
      features.gameNames,
      features.types,
    ],
  );
  const {
    problems,
    spotFaults: foundFaults,
    decompiled,
  } = useProblems({
    form: {
      name: mapinfo.name,
      version: mapinfo.version,
      startRows: mapinfo.startRows,
    },
    sources: {
      heightmap: heightSource.path ?? "",
      metalmap: metalFromSpots ? "" : advanced.metalmap,
      typemap: advanced.typemap,
      vegmap: advanced.vegmap,
      shinemap: advanced.shinemap,
      minimap: advanced.minimap,
      minh: advanced.minh,
      maxh: advanced.maxh,
    },
    texture: textureInfo,
    doc: mapDoc.doc,
    unfitSpots: drawnMetal?.unfit ?? NO_UNFIT,
    wideSpots: drawnMetal?.wide ?? NO_WIDE,
    featuresInSmf: featureWay === "smf",
    // The compile takes this file only while the document places nothing.
    featuresFile:
      featuresFromDoc && !besideFiles ? "" : advanced.features.trim(),
    ground: maintexture,
    heights: walked.heights,
    land: sourceHeights.heights,
    heightmapError: heightSource.error,
    tileFaults: tileGround.faults,
    patchFaults: patchTool.faults,
    materialFaults: materials.faults,
    strokeFaults: sculpted.damaged,
    paintFaults: sculpted.paintDamaged,
    rulesFaults: sculpted.rulesDamaged,
    featuresFaults: sculpted.featuresDamaged,
    featuresFaultsStop: writesRules,
    protectedFaults: sculpted.protectedDamaged,
    joins: tileTool.joins,
    looks: lookMismatch,
    crossed,
    paint: seaPaint(look),
    overlayFiles: mapDoc.ready ? pointTool.files : null,
    projectId: mapDoc.projectId,
    featureNames,
    outDir,
    outSuffix: outSuffix.trim(),
    folder: docFolder,
    seedFrom: seedFrom ?? null,
    version: filesVersion,
    game: gameChoice,
    extractorRadius,
  });
  useEffect(() => setSpotFaults(foundFaults), [foundFaults]);
  const mapFileProblems = useMapFileProblems({
    features:
      featureWay === "smf"
        ? writtenFeatures
        : featuresFromDoc === false
          ? features.inFeaturesFile
          : undefined,
    own: featuresFromDoc === false,
    outDir,
    folder: docFolder,
    readTypes: features.readTypes,
    version: filesVersion,
  });
  // An error turns Package and Publish off. What is missing for a compile does not,
  // as a map compiled before can still be packaged.
  const found: Problem[] = [
    // The list has bad squares by themselves.
    ...(ruledWhyNot && ruledWhyNot !== offFault
      ? [
          {
            // The map is whole without them where they are not written.
            level: writesRules ? ("error" as const) : ("warning" as const),
            text: ruledWhyNot,
            where: { section: "autoFeatures" as const },
          },
        ]
      : []),
    ...(roomsWhyNot
      ? [
          {
            ...{ level: "error" as const, text: roomsWhyNot },
            where: { tool: "rooms" as const },
          },
        ]
      : []),
    ...(pieceFeatures.length > 0 && featureWay === "none"
      ? [
          {
            level: "warning" as const,
            text: t`The rooms get no walls and doors, because the project does not write its features.`,
            where: { tool: "features" as const },
          },
        ]
      : []),
    ...(manyFeatures
      ? [
          {
            level: "warning" as const,
            text: manyFeatures,
            where: hasRules
              ? { section: "autoFeatures" as const }
              : { tool: "features" as const },
          },
        ]
      : []),
    ...mapFileProblems,
    ...problems,
  ];
  const releaseBlocked = found.some((p) => p.level === "error");
  const folderFacts = {
    gone: outDirGone,
    replaces: home === "" ? ownerOf(outDir) : null,
    shared: sharedWith,
  };
  const warnings = outputFolderProblems({
    ...folderFacts,
    // Said already: among what is missing for a chosen folder, and at the top of the
    // settings for the project's own.
    gone: outDirGone && !writesElsewhere && !mapDoc.missing,
  });
  if (maintexture !== "" && unreadTexture === maintexture)
    warnings.push({
      level: "warning",
      text: t`The main texture ${maintexture} cannot be read.`,
      where: { section: "texture" },
    });
  const listed = [
    ...missing.map((m) => m.problem),
    ...found.filter((p) => p.level === "error"),
    ...warnings,
    ...found.filter((p) => p.level === "warning"),
  ];

  // Where a problem's Show button last went, to scroll there once it is drawn.
  const [shown, setShown] = useState<ProblemPlace | null>(null);
  function showProblem(where: ProblemPlace) {
    if (where.tool) chooseTool(where.tool);
    if (where.section) setSectionOpen(where.section, true);
    if (where.tool || where.section) settings.openToShow();
    if (where.overlay !== undefined) {
      pointTool.selectOverlay(where.overlay);
      // Selects the point and turns the camera to it.
      if (where.point !== undefined) pointTool.pickPoint(where.point);
    }
    const tile = tiles?.find((one) => one.id === where.tile);
    if (tile) {
      selectTiles([tile.id]);
      const { sizeX, sizeZ } = library.sizeOf(tile);
      const middle = { x: tile.x + sizeX / 2, z: tile.z + sizeZ / 2 };
      focusOn(middle, Math.max(sizeX, sizeZ) / 2);
    } else if (where.room)
      roomTool.pick({ shape: where.room, door: where.door });
    else if (where.patch) patchTool.tool.pick(where.patch);
    else if (where.at) focusOn(where.at);
    setShown({ ...where });
  }
  useEffect(() => {
    if (!shown) return;
    if (shown.section) {
      const at = document.getElementById(sectionId(shown.section));
      at?.scrollIntoView?.({ block: "start" });
      at?.querySelector("button")?.focus({ preventScroll: true });
      return;
    }
    const at = document.getElementById("compile-tool");
    at?.scrollIntoView?.({ block: "nearest" });
    at?.focus({ preventScroll: true });
  }, [shown]);

  useToolHotkeys(MAP_TOOLS, pickTool);

  const toolOn = tool.id !== SELECT_TOOL_ID;
  // biome-ignore lint/correctness/useExhaustiveDependencies: toolPutDown only sets state
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.repeat) return;
      // In a drawer, a popover or a list it closes that alone.
      if (escapeCloses(e.target)) return;
      // A field saves when it is left, and hiding it or its tool is not leaving it.
      const field = document.activeElement;
      if (
        toolOn &&
        field instanceof HTMLElement &&
        panelRef.current?.contains(field)
      )
        field.blur();
      setToolId(SELECT_TOOL_ID);
      settings.toolPutDown();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toolOn]);

  // On the empty stage and in Ground texture.
  const mainTexture = (
    <PathField
      label={t`Main texture`}
      help={
        <FieldHelp label={t`Main texture`} href={WIKI.diffuse} option="-t">
          <p>
            <Trans>
              The diffuse colour image painted across the whole map. Its width
              and height set the map's size and{" "}
              <strong>must each be a multiple of 1024</strong> (e.g. 1024, 2048,
              8192). Name companion images <code>heightmap.png</code>,{" "}
              <code>metalmap.png</code>, etc. in the same folder and they are
              filled in too.
            </Trans>
          </p>
        </FieldHelp>
      }
      value={maintexture}
      onChange={pickTexture}
      disabled={running}
      filters={TEXTURE_FILTERS}
      defaultPath={cfg.lastTextureDir}
      preview
      onInfo={setTextureInfo}
    />
  );

  const removedOverlays = removedText(overlayFiles?.removed ?? []);
  const overlaysFailure =
    overlaysError ?? skippedText(overlayFiles?.skipped ?? []);
  // Why a file of coilbox's own in the map's folder was not written or taken away.
  const fileErrors = [
    ["features", placerError ?? placer?.kept],
    ["layout", layoutFileError ?? layoutFile?.kept],
    ["boxes", boxError ?? boxFile?.kept],
    ["overlays", overlaysFailure],
  ].filter(([, message]) => message);

  // A failed action shows its error in the output drawer.
  const failure =
    runError ??
    packError ??
    installError ??
    mapinfoError ??
    skyError ??
    splatError ??
    placerError ??
    placer?.kept ??
    layoutFileError ??
    layoutFile?.kept ??
    boxError ??
    boxFile?.kept ??
    optionsError ??
    optionsFile?.kept ??
    overlaysFailure;
  useEffect(() => {
    if (failure) setOutputOpen(true);
  }, [failure]);
  // The bar says that a compile worked, so the output it opened gives the map its room
  // back.
  useEffect(() => {
    if (running || !openedForRun.current) return;
    openedForRun.current = false;
    if (result && !failure) setOutputOpen(false);
  }, [running, result, failure]);
  useEffect(() => {
    if (test.state === "failed") setOutputOpen(true);
  }, [test]);
  // A step on this machine that failed has said why in the drawer.
  useEffect(() => {
    if (publish.state !== "ended" || !publish.ending.failed) return;
    if (publish.step !== "facts" && publish.step !== "upload") {
      setOutputOpen(true);
    }
  }, [publish]);

  const section = (key: SectionKey) => ({
    id: sectionId(key),
    className: endsGroup(key) ? undefined : "mb-1",
    open: openSections.includes(key),
    onOpenChange: (open: boolean) => setSectionOpen(key, open),
  });
  const textureWidth = textureInfo?.width ?? 0;
  const textureHeight = textureInfo?.height ?? 0;
  const smfPath = result?.smfPath ?? "";
  const splatCount = splatResult?.files.length ?? 0;
  const splatFolder = dirname(splatResult?.files[0] ?? "");
  const writing =
    writingMapinfo ||
    writingSky ||
    writingSplats ||
    writingPlacer ||
    writingBoxes ||
    writingOptions ||
    writingLayout ||
    writingOverlays;
  const testFailure =
    test.state === "failed"
      ? t`Test play stopped at ${i18n._(TEST_STEP_NAME[test.step])}.`
      : null;
  // The state button already says when the compile is running.
  const testStatus =
    test.state === "running"
      ? test.step === "compile"
        ? null
        : i18n._(TEST_STEP_RUNNING[test.step])
      : test.state === "ended"
        ? describeExit(test.outcome)
        : testFailure;
  const runState = running
    ? t`Compiling…`
    : runError
      ? t`Compile failed`
      : result
        ? t`Compiled at ${formatTime(result.at, { timeStyle: "short" })}`
        : t`Not compiled yet`;

  /** Why Compile is off just now. */
  const compileOff =
    compileWhyNot ??
    (compileWaits || make.busy === "write"
      ? t`Wait until the map has been read and nothing else is running.`
      : undefined);

  /** Focus goes back to the arrow, unless something else has taken it. */
  function leavePackagePopover(e: Event) {
    e.preventDefault();
    if (document.activeElement === document.body) packageArrow.current?.focus();
  }

  /** What Test play and Publish both run. */
  const stages = {
    upToDate,
    compile: compileForSteps,
    write: writeForTest,
    pack: packForTest,
    install: installForTest,
    scanned: () => setInstallResult((r) => r && { ...r, scanned: true }),
  };

  const notices = (
    <SettingsNotices
      docError={mapDoc.missing ? projectGoneText : mapDoc.error}
      onReadAgain={docUnread || mapDoc.missing ? mapDoc.readAgain : undefined}
      mapinfoError={mapinfoReadError}
    />
  );

  return (
    <MirrorProvider
      symmetry={symmetry}
      worldWidth={textureWidth}
      worldHeight={textureHeight}
    >
      <MetalToolProvider
        value={{
          selected,
          select: setSelectedSpot,
          amount,
          setAmount,
          askedForAmount,
          starts: placedStarts,
          measured: measuredSpots,
          layout: layout.spots,
          layoutError: layout.error,
          layoutKept: layoutFile?.kept ?? null,
          authorSpots: layoutFile?.spots ?? [],
          folder: docFolder,
          newMark,
          setNewMark,
          focusOn: focusOnSpot,
          extractor,
        }}
      >
        <div className="@container flex h-full flex-col">
          {probe && !probe.compile && (
            <Alert
              variant="warning"
              className="rounded-none border-x-0 border-t-0 px-6"
            >
              <AlertCircle size={15} />
              <AlertDescription>
                <p>
                  <Trans>
                    The <code>mapcompile</code> was not found. Bundle
                    SpringMapConvNG or set{" "}
                    <code>MAPCONV_MAPCOMPILE_SIDECAR</code>.
                  </Trans>
                </p>
              </AlertDescription>
            </Alert>
          )}

          <div ref={columnRef} className="flex min-h-0 flex-1 flex-col">
            <div
              ref={gridRef}
              style={{ "--panel-w": `${shownPanelWidth}px` } as CSSProperties}
              className={cn(
                "grid min-h-0 flex-1",
                beside
                  ? "grid-cols-[auto_minmax(0,1fr)_var(--panel-w)] grid-rows-1"
                  : settings.open
                    ? "grid-cols-[auto_minmax(0,1fr)] grid-rows-2"
                    : "grid-cols-[auto_minmax(0,1fr)] grid-rows-1",
              )}
            >
              {/* The rail, beside the settings too while they are below the map. A short
                  window scrolls it. */}
              <div
                ref={railRef}
                // Fades out at the foot while there are tools below.
                data-more-below={railMore || undefined}
                className="row-span-full min-h-0 overflow-y-auto border-r border-border p-2 [scrollbar-width:none] data-more-below:[mask-image:linear-gradient(to_bottom,#000_calc(100%-2.5rem),transparent)]"
              >
                <MapToolRail
                  tools={MAP_TOOLS}
                  toolId={tool.id}
                  onToolChange={pickTool}
                  history={history}
                />
              </div>

              {/* The map */}
              <div className="flex min-h-0 min-w-0">
                <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 bg-card/50 p-2">
                  <div className="flex items-center gap-2">
                    {showPreview ? (
                      <LayerSwitches
                        layers={[
                          {
                            id: "metal",
                            label: t`Metal`,
                            icon: Pickaxe,
                            count: metalWhyNot ? undefined : markedSpots.length,
                            unavailable: metalWhyNot,
                          },
                          {
                            id: "features",
                            label: t`Features`,
                            icon: TreePine,
                            count: featuresWhyNot
                              ? undefined
                              : features.placed.length + pieceFeatures.length,
                            unavailable: featuresWhyNot,
                            note: <FeatureNote features={features} />,
                          },
                          {
                            id: "points",
                            label: t`Points`,
                            icon: MapPin,
                            count: pointCount || undefined,
                            unavailable: pointCount
                              ? undefined
                              : t`This project has no points.`,
                          },
                          ...terrainSwitches,
                          ...groundMapSwitches,
                          {
                            id: "protected",
                            label: t`Protected ground`,
                            icon: ShieldCheck,
                            unavailable: hasProtected
                              ? undefined
                              : t`No ground is painted as protected.`,
                          },
                        ]}
                        on={layersOn}
                        onToggle={(id, on) => setLayer(id as LayerId, on)}
                        end={
                          (featuresShown || onPoints.length > 0) &&
                          features.games.length > 0
                            ? {
                                key: features.gameName,
                                draw: (textHidden) => (
                                  <FeatureGameButton
                                    games={features.gameItems}
                                    value={features.gameName}
                                    onChange={features.chooseGame}
                                    textHidden={textHidden}
                                  />
                                ),
                              }
                            : undefined
                        }
                      />
                    ) : (
                      <span className="flex-1" />
                    )}
                    <SettingsPanelButton
                      open={settings.open}
                      below={narrow}
                      onToggle={settings.toggle}
                    />
                  </div>
                  {!settings.open && notices}
                  <div className="relative min-h-0 flex-1">
                    {showPreview && symmetry !== "none" && (
                      <p className="pointer-events-none absolute right-2 bottom-2 z-10 rounded-md bg-background/80 px-2 py-1 text-xs">
                        {symmetryNote(symmetry)}
                      </p>
                    )}
                    {showPreview ? (
                      <MapPreview3D
                        framed={false}
                        wholeMap
                        piecesPending={roomsDressed && features.piecesLoading}
                        keepExpanded={toolOn}
                        className="rounded-md border border-border bg-gradient-to-b from-muted/20 to-muted/40"
                        heightmapPath={
                          viewHeightsPending && !viewHeights.current
                            ? undefined
                            : heightSource.path
                        }
                        heightWords={
                          mirroredView
                            ? (mirroredGround.heights ?? mirroredView)
                            : (weather.preview ??
                              decks.preview ??
                              raisedNow ??
                              viewHeights.current)
                        }
                        groundArt={
                          mirroredDoc ? mirroredGround.art : tileGround.art
                        }
                        groundPatches={
                          mirroredDoc
                            ? mirroredGround.patches
                            : patchTool.texture
                        }
                        seaFloor={seaFloor}
                        materials={materials.shown}
                        groundPaint={mirroredPaint ?? painted.squares}
                        landformPaint={landformPaint.painted}
                        rulesOff={mirroredRulesOff ?? rulesOff}
                        shoreNear={shoreNear}
                        groundLift={mirroredView ? null : groundLift}
                        liveHeights={patchTool.live}
                        everyHeight
                        texturePath={maintexture}
                        textureSrc={make.preview?.textureSrc}
                        minHeight={shownRange.minHeight}
                        maxHeight={shownRange.maxHeight}
                        // Dimensions arrive with the texture decode; the preview shows a
                        // loading state until they're known (worldWidth/Height > 0).
                        worldWidth={textureInfo?.width ?? 0}
                        worldHeight={textureInfo?.height ?? 0}
                        appearance={look}
                        skyboxSrc={skyboxSrc}
                        starry={starry}
                        // Compile leaves nothing below the sea there, so a game draws none.
                        initialWater={inSpace ? false : undefined}
                        detailSrc={groundPreview.closeUpSrc ?? detailSrc}
                        splats={groundPreview.splats ?? splats}
                        onScene={setSceneHandle}
                        switchesRef={viewSwitches}
                        onGround={(reader) => setGroundAt(() => reader)}
                        features={featuresShown ? features.set : null}
                        pointFeatures={features.pointSet}
                        featurePosts
                        featuresStandOn={roomsDressed ? standsAt : null}
                        featureSwitch={false}
                        water={water}
                        onWaterChange={setWater}
                      />
                    ) : (
                      <div className="mx-auto flex h-full max-w-md flex-col justify-center gap-4 overflow-auto">
                        {mainTexture}
                        <HeightmapField
                          source={heightSource}
                          value={advanced}
                          onChange={changeAdvanced}
                          defaultPath={cfg.lastTextureDir}
                          disabled={running}
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* The settings panel */}
              <aside
                ref={panelRef}
                id="compile-panel"
                hidden={!settings.open}
                aria-label={t`Map settings`}
                className={cn(
                  "relative flex min-h-0 min-w-0 flex-col border-border",
                  beside ? "border-l" : "col-start-2 border-t",
                )}
              >
                {/* Its edge is dragged only while it is beside the map. */}
                {beside && (
                  <StripResizer
                    orientation="vertical"
                    height={shownPanelWidth}
                    onHeight={setPanelWidth}
                    // A smaller window cuts what is drawn, not what was dragged.
                    onFit={() => {}}
                    columnRef={gridRef}
                    controls="compile-panel"
                    label={t`Resize the settings panel`}
                    min={MIN_COLUMN}
                    max={maxPanel}
                    clamp={clampPanel}
                  />
                )}
                {/* `relative` keeps what only a screen reader sees inside, or the page
                    would be as high as all the settings and could scroll. */}
                <div className="relative min-h-0 flex-1 space-y-3 overflow-auto px-2 pt-2 pb-5">
                  {settings.open && notices}
                  {tool.panel && (
                    <div
                      id="compile-tool"
                      // Show in the problems list puts the focus here.
                      tabIndex={-1}
                      className={cn(
                        // Scrolled to, it keeps the panel's space above it.
                        "scroll-mt-2 rounded-md border border-border bg-card p-3 outline-none",
                        // The heading of the next section shows under it.
                        tool.fills && "flex min-h-[calc(100%-2.5rem)] flex-col",
                      )}
                    >
                      {/* The rail shows which tool is on. */}
                      <h2 className="sr-only">{tool.label}</h2>
                      <PointToolProvider
                        value={{
                          ...pointTool,
                          types: features.types,
                          typesLoading: features.typesLoading,
                          source: features.source,
                          gameName: features.gameName,
                          folder: docFolder,
                          outDir,
                          projectId: mapDoc.projectId,
                        }}
                      >
                        <BoxToolProvider value={boxTool}>
                          <FeatureToolProvider value={featureTool}>
                            <MeasureToolProvider value={measureTool}>
                              <SunToolProvider value={sunTool}>
                                <TileToolProvider value={tileTool}>
                                  <PatchToolProvider value={patchTool.tool}>
                                    <SculptToolProvider
                                      value={{
                                        ...sculptTool,
                                        // The other preview shows other ground.
                                        wholeMapOff:
                                          make.preview !== null ||
                                          make.busy !== null,
                                      }}
                                    >
                                      <PaintToolProvider value={paintTool}>
                                        <RampToolProvider value={rampTool}>
                                          <PathToolProvider value={pathTool}>
                                            <RoomToolProvider value={roomTool}>
                                              <ProjectPicturesProvider
                                                value={pictures}
                                              >
                                                <tool.panel
                                                  doc={mapDoc.doc}
                                                  change={changeDoc}
                                                />
                                              </ProjectPicturesProvider>
                                            </RoomToolProvider>
                                          </PathToolProvider>
                                        </RampToolProvider>
                                      </PaintToolProvider>
                                    </SculptToolProvider>
                                  </PatchToolProvider>
                                </TileToolProvider>
                              </SunToolProvider>
                            </MeasureToolProvider>
                          </FeatureToolProvider>
                        </BoxToolProvider>
                      </PointToolProvider>
                    </div>
                  )}
                  <Section
                    title={t`Map info`}
                    icon={Info}
                    {...section("mapinfo")}
                  >
                    <IdentityOptions
                      value={mapinfo}
                      onChange={setMapinfo}
                      outSuffix={outSuffix}
                      disabled={running}
                      offerAuthor={!folderInfo?.author}
                    />
                  </Section>
                  <Section
                    title={t`Symmetry`}
                    icon={FlipHorizontal2}
                    {...section("symmetry")}
                  >
                    <SymmetrySection
                      doc={mapDoc.doc}
                      change={changeDoc}
                      disabled={!mapDoc.ready}
                      worldWidth={textureWidth}
                      worldHeight={textureHeight}
                    >
                      <MakeSymmetricFields
                        make={make}
                        whyNot={
                          advanced.heightmap.trim()
                            ? undefined
                            : t`Needs a heightmap, under Terrain.`
                        }
                        disabled={
                          !mapDoc.ready ||
                          running ||
                          writing ||
                          weather.asked ||
                          decks.asked
                        }
                      />
                    </SymmetrySection>
                  </Section>
                  <Section
                    title={t`Map size`}
                    icon={Scaling}
                    {...section("size")}
                  >
                    <MapSizeSection
                      resize={resize}
                      symmetry={symmetry}
                      minimap={advanced.minimap.trim() !== ""}
                      lost={cutLost}
                      copyNotes={copyNotes}
                      edgesApart={edgesApart}
                      whyNot={resizeWhyNot}
                      disabled={
                        !mapDoc.ready ||
                        !cleaned ||
                        // A tile that is still to land would be at its old place.
                        tileTool.busy ||
                        fitting ||
                        resizing ||
                        running ||
                        writing ||
                        packaging ||
                        testing ||
                        publishing ||
                        make.preview !== null ||
                        make.busy !== null ||
                        weather.asked ||
                        decks.asked
                      }
                      onApply={() => void applySize()}
                    />
                  </Section>
                  <Section
                    title={t`Terrain`}
                    icon={Mountain}
                    images={[advanced.heightmap]}
                    {...section("terrain")}
                  >
                    <div className="space-y-4">
                      <HeightmapField
                        source={heightSource}
                        value={advanced}
                        onChange={changeAdvanced}
                        defaultPath={cfg.lastTextureDir}
                        disabled={running}
                      />
                      <HeightRangeOptions
                        value={advanced}
                        onChange={changeAdvanced}
                        disabled={running}
                      />
                      {/* It writes both heights, which a heightmap picked later
                          would then keep. */}
                      {advanced.heightmap.trim() && seaWords && (
                        <SeaLevelControl
                          words={seaWords}
                          heights={viewRange}
                          preview={seaPreview}
                          onPreview={(next) =>
                            setSeaPreview(next && atSea(next))
                          }
                          onCommit={commitSeaLevel}
                          disabled={running}
                        />
                      )}
                      <TerrainHardnessField
                        value={mapinfo}
                        onChange={setMapinfo}
                        disabled={running}
                      />
                    </div>
                  </Section>
                  <Section
                    title={t`Metal`}
                    icon={Pickaxe}
                    images={metalFromSpots ? [] : [advanced.metalmap]}
                    {...section("metal")}
                  >
                    <div className="space-y-4">
                      <MetalmapField
                        value={advanced}
                        onChange={changeAdvanced}
                        defaultPath={cfg.lastTextureDir}
                        disabled={running}
                        fromSpots={metalFromSpots}
                      />
                      <MetalOptions
                        emptyMaxMetal={emptyMaxMetal}
                        emptyExtractorRadius={emptyExtractorRadius}
                        value={mapinfo}
                        onChange={setMapinfo}
                        disabled={running}
                      />
                      <MetalTotal spots={mapDoc.doc.metalSpots} />
                      {(metalPath || metalFromSpots) && (
                        <PlayabilityPanel
                          part="metal"
                          underHeading
                          heights={sourceHeights.heights}
                          heightsError={sourceHeights.error}
                          starts={placedStarts}
                          metal={{
                            grid: shownGrid,
                            error: shownError,
                            extractorRadius,
                          }}
                        />
                      )}
                    </div>
                  </Section>
                  <Section
                    title={t`Start positions`}
                    icon={MapPin}
                    {...section("starts")}
                  >
                    <StartPositionOptions
                      value={mapinfo}
                      onChange={typeStarts}
                      disabled={running}
                      newAt={
                        textureInfo
                          ? {
                              x: Math.round(textureInfo.width / 2),
                              z: Math.round(textureInfo.height / 2),
                            }
                          : undefined
                      }
                    />
                  </Section>
                  <Section
                    title={t({ message: "Look", context: "of a map" })}
                    icon={Palette}
                    {...section("look")}
                  >
                    <LookPicker
                      quiet
                      look={shownLook(mapDoc.doc, pageInfo)}
                      onPick={pickLook}
                      disabled={
                        lookOff || materials.busy || materials.whyNot !== null
                      }
                      problem={lookProblem ?? materials.whyNot}
                      error={materials.copyError}
                    />
                  </Section>
                  <Section
                    title={t`Sky and light`}
                    icon={Sun}
                    colours={sectionColours(mapinfo, "sky")}
                    {...section("sky")}
                  >
                    <div className="space-y-4">
                      <WorldSelect
                        world={
                          mapDoc.doc.tileLook
                            ? shownWorld(lastLook, pageInfo)
                            : null
                        }
                        onPick={pickWorld}
                        disabled={lookOff}
                        problem={lookProblem}
                      />
                      <SeaFloorSwitch
                        tileLook={tileLook}
                        look={look}
                        onChange={paintSeaFloor}
                        heightsMissing={heightsMissing}
                        disabled={running || resizing || !mapDoc.ready}
                      />
                      <RoomWeatherSwitch
                        doc={mapDoc.doc}
                        onChange={changeDoc}
                        disabled={running || resizing || !mapDoc.ready}
                      />
                      <SkyOptions
                        value={mapinfo}
                        onChange={setMapinfo}
                        disabled={running}
                        file={folderInfo}
                        onNoFog={noFog.set}
                        fogUnread={
                          !!outDir && !formFile.read && !formFile.error
                        }
                      />
                    </div>
                  </Section>
                  <Section
                    title={t`Water`}
                    icon={Waves}
                    colours={sectionColours(mapinfo, "water")}
                    {...section("water")}
                  >
                    <WaterOptions
                      value={mapinfo}
                      onChange={setMapinfo}
                      disabled={running}
                    />
                  </Section>
                  <Section
                    title={t`Gameplay`}
                    icon={Gamepad2}
                    {...section("gameplay")}
                  >
                    <GameplayOptions
                      value={mapinfo}
                      onChange={setMapinfo}
                      disabled={running}
                    />
                  </Section>
                  <Section
                    title={t`Terrain types`}
                    icon={Shapes}
                    {...section("terrainTypes")}
                  >
                    <TerrainTypeOptions
                      value={mapinfo}
                      onChange={setMapinfo}
                      disabled={running}
                    />
                  </Section>
                  <Section
                    title={t`Map options`}
                    icon={ListChecks}
                    {...section("mapOptions")}
                  >
                    <MapOptionsSection
                      outDir={outDir}
                      version={filesVersion}
                      options={mapDoc.doc.mapOptions}
                      onChange={(mapOptions) =>
                        changeDoc({ ...mapDoc.doc, mapOptions })
                      }
                      onTakeOver={(mapOptions) => {
                        changeDoc({ ...mapDoc.doc, mapOptions });
                        void writeMapOptions(outDir, mapOptions, true);
                      }}
                      disabled={!mapDoc.ready || running || writingOptions}
                      error={optionsError ?? optionsFile?.kept}
                    />
                  </Section>
                  <Section
                    title={t`Playability`}
                    icon={Activity}
                    {...section("playability")}
                  >
                    {result ? (
                      <CompiledPlayability
                        underHeading
                        game={gameChoice}
                        smfPath={result.smfPath}
                        outDir={result.outDir}
                        starts={placedStarts}
                      />
                    ) : advanced.heightmap.trim() ? (
                      <PlayabilityPanel
                        part="movement"
                        underHeading
                        game={gameChoice}
                        heights={walked.heights}
                        heightsError={walked.error}
                        starts={placedStarts}
                      />
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        <Trans>Compile the map to check it.</Trans>
                      </p>
                    )}
                    <div className="mt-3">
                      <StartTable
                        comparison={startComparison}
                        extractor={extractor.chosen}
                      />
                    </div>
                  </Section>
                  <Section
                    title={t`Files`}
                    icon={FolderTree}
                    {...section("files")}
                  >
                    <FilesSection
                      outDir={outDir}
                      outSuffix={outSuffix.trim()}
                      version={filesVersion}
                      keep={[
                        maintexture,
                        ...SOURCE_KEYS.map((k) => advanced[k]),
                        ...MIP_KEYS.map((k) => advanced[k]),
                        ...groundFiles(groundDetail ?? defaultGroundDetail),
                      ]}
                      busy={
                        running || writing || packaging || testing || outDirGone
                      }
                      onChanged={() => {
                        // The archive on disk holds the old files.
                        clearPackage();
                        filesChanged();
                      }}
                    />
                  </Section>
                  <Section
                    title={t`Other settings`}
                    icon={SlidersHorizontal}
                    {...section("other")}
                  >
                    <div className="space-y-4">
                      {otherFile.error && (
                        <p className="break-words text-sm text-destructive">
                          {otherFile.error}
                        </p>
                      )}
                      <OtherSettings
                        file={otherFile.settings}
                        edits={mapinfo.other}
                        onChange={(other) =>
                          setMapinfo((m) => ({ ...m, other }))
                        }
                        disabled={running}
                      />
                    </div>
                  </Section>
                  <Section
                    title={t`Ground texture`}
                    icon={ImageIcon}
                    images={[
                      maintexture,
                      advanced.minimap,
                      advanced.mip1,
                      advanced.mip2,
                      advanced.mip3,
                    ]}
                    {...section("texture")}
                  >
                    <div className="space-y-4">
                      {mainTexture}
                      <MinimapField
                        value={advanced}
                        onChange={changeAdvanced}
                        defaultPath={cfg.lastTextureDir}
                        disabled={running}
                        render={{
                          unavailable: minimapWhyNot,
                          busy: minimapBusy,
                          error: minimapError,
                          withFeatures: minimapFeatures,
                          onWithFeatures: setMinimapFeatures,
                          onMake: () => void makeMinimapFromView(),
                          made: minimapMade,
                        }}
                      />
                      <MipTextureOptions
                        value={advanced}
                        onChange={changeAdvanced}
                        defaultPath={cfg.lastTextureDir}
                        disabled={running}
                      />
                    </div>
                  </Section>
                  <Section
                    title={t`Materials`}
                    icon={SwatchBook}
                    images={[cover && `${docFolder}/${cover.picture}`]}
                    {...section("materials")}
                  >
                    <MaterialsSection
                      doc={mapDoc.doc}
                      materials={materials}
                      disabled={running}
                    />
                  </Section>
                  <Section
                    title={t`Automatic ground`}
                    icon={Blend}
                    {...section("autoGround")}
                  >
                    <AutoGroundSection
                      doc={mapDoc.doc}
                      materials={materials}
                      floorIsPainted={floorIsPainted}
                      isDry={isDry}
                      needsHeights={needsHeights}
                      disabled={running}
                    />
                  </Section>
                  <Section
                    title={t`Automatic features`}
                    icon={Trees}
                    {...section("autoFeatures")}
                  >
                    <FeatureRulesSection
                      doc={mapDoc.doc}
                      change={changeDoc}
                      onAdd={() => setLayer("features", true)}
                      ruled={ruled}
                      files={features}
                      materials={materials}
                      map={{ width: textureWidth, height: textureHeight }}
                      whyNot={groundWhyNot}
                      fault={groundWhyNot === null ? ruledWhyNot : null}
                      warning={manyFeatures}
                      disabled={running}
                    />
                  </Section>
                  <Section
                    title={t`Ground detail`}
                    icon={Grid3x3}
                    {...section("groundDetail")}
                  >
                    <GroundDetailSection
                      value={groundDetail ?? defaultGroundDetail}
                      onChange={changeGroundDetail}
                      errors={groundPreview.errors}
                      closeUpError={groundPreview.closeUpError}
                      foreign={groundPreview.foreign}
                      defaultPath={cfg.lastTextureDir}
                      disabled={running || writingSplats}
                    />
                  </Section>
                  <Section
                    title={t`Source maps`}
                    icon={Layers}
                    images={[
                      advanced.typemap,
                      advanced.vegmap,
                      advanced.shinemap,
                    ]}
                    {...section("sources")}
                  >
                    <SourceMapsOptions
                      featuresFromDoc={!besideFiles && featuresFromDoc}
                      value={advanced}
                      onChange={changeAdvanced}
                      defaultPath={cfg.lastTextureDir}
                      disabled={running}
                    />
                  </Section>
                  <Section
                    title={t`Output`}
                    icon={FolderOutput}
                    {...section("output")}
                  >
                    <div className="space-y-4">
                      <PathField
                        label={t`Output folder`}
                        value={outDir}
                        onChange={chooseOutDir}
                        disabled={running}
                        directory
                        defaultPath={cfg.lastOutDir}
                      />
                      <OutputFolderNotice {...folderFacts} />
                      <Field label={t`Output name`}>
                        <Input
                          value={outSuffix}
                          onChange={(e) => setOutSuffix(e.target.value)}
                          disabled={running}
                          placeholder="mymap"
                        />
                      </Field>
                    </div>
                  </Section>
                  <Section
                    title={t`Compression tuning`}
                    icon={Archive}
                    {...section("compression")}
                  >
                    <div className="space-y-4">
                      <Field
                        label={t`Compression type`}
                        help={
                          <FieldHelp
                            label={t`Compression type`}
                            option="-ct, -ccount"
                          >
                            <p>
                              <Trans>
                                How the <code>.smt</code> tile texture is
                                compressed. It is a trade-off of file size,
                                speed and quality:
                                <br />
                                1: none (largest file, fastest build)
                                <br />
                                2: fast (compares the last N tiles)
                                <br />
                                3: insane (compares the whole map; smallest,
                                very slow)
                                <br />
                                4: high quality fast (recommended)
                              </Trans>
                            </p>
                            <p>
                              <Trans>
                                Compare count is how many tiles 2 and 4 compare.
                              </Trans>
                            </p>
                          </FieldHelp>
                        }
                      >
                        <OptionSelect
                          value={ct}
                          onValueChange={setCt}
                          disabled={running}
                          options={CT_OPTIONS.map((o) => ({
                            ...o,
                            label: i18n._(o.label),
                          }))}
                        />
                      </Field>
                      <CompressionOptions
                        value={advanced}
                        onChange={changeAdvanced}
                        disabled={running}
                        // Compile has the same default for a decompiled map, and
                        // for one with a mark, patches, a painted sea floor, a
                        // cover, a rule, paint, or a ramp or path with a material.
                        keepsSquares={
                          decompiled ||
                          hasTiles ||
                          ventStamp() !== undefined ||
                          patchesOf(mapDoc.doc).length > 0 ||
                          cover !== undefined ||
                          rules !== undefined ||
                          isPainted(mapDoc.doc) ||
                          madeOf !== undefined ||
                          seaFloor !== null
                        }
                        hasTones={
                          !hasTiles &&
                          !!coverMaterials(
                            mapDoc.doc,
                            docFolder,
                            rules,
                          )?.list.some((one) => one.tones)
                        }
                      />
                    </div>
                  </Section>
                </div>
              </aside>
            </div>

            {/* The output drawer, over the bar */}
            {outputOpen && (
              <div
                id="compile-output"
                style={{ height: outputHeight }}
                className="relative flex shrink-0 flex-col border-t border-border bg-background motion-safe:animate-in motion-safe:slide-in-from-bottom-4"
              >
                <StripResizer
                  height={outputHeight}
                  onHeight={setOutputHeight}
                  columnRef={columnRef}
                  controls="compile-output"
                  label={t`Resize the compile output`}
                  min={MIN_ROW}
                  max={maxRow}
                  clamp={clampRow}
                />
                <div className="flex min-h-0 flex-1 flex-col @3xl:flex-row">
                  {/* Apart from the log, so that no line here takes any of its height. */}
                  <div className="max-h-1/2 shrink-0 overflow-auto empty:hidden @3xl:max-h-none @3xl:w-2/5 @3xl:border-r @3xl:border-border">
                    {result && (
                      <div className="border-b border-border bg-card/50 px-4 py-3">
                        <div className="flex items-start gap-2 text-sm">
                          <CheckCircle2
                            size={15}
                            className="mt-px shrink-0 text-emerald-600 dark:text-emerald-400"
                          />
                          <span className="min-w-0 break-all">
                            <Trans>
                              Compiled{" "}
                              <span className="font-mono text-xs">
                                {smfPath}
                              </span>
                            </Trans>
                          </span>
                        </div>
                        {packResult && (
                          <p className="mt-2 break-all text-sm">
                            <Trans>
                              Packaged{" "}
                              <span className="font-mono text-xs">
                                {packResult.path}
                              </span>
                            </Trans>
                          </p>
                        )}
                        {packResult && !mapsRoot.loading && !mapsRoot.path && (
                          <p className="mt-2 text-sm text-destructive">
                            <Trans>
                              No maps folder is set, so there is nowhere to
                              install to. Add a content folder in Settings.
                            </Trans>
                          </p>
                        )}
                        {installResult && (
                          <p className="mt-2 break-all text-sm">
                            {installResult.replaced ? (
                              <Trans>
                                Replaced{" "}
                                <span className="font-mono text-xs">
                                  {installResult.path}
                                </span>
                              </Trans>
                            ) : (
                              <Trans>
                                Installed{" "}
                                <span className="font-mono text-xs">
                                  {installResult.path}
                                </span>
                              </Trans>
                            )}{" "}
                            {!installResult.scanned && (
                              <Trans>
                                The engine sees it on its next archive scan.
                                Press Rescan on the{" "}
                                <Link
                                  className="underline underline-offset-4"
                                  to="/library/maps"
                                >
                                  Maps page
                                </Link>
                                .
                              </Trans>
                            )}
                          </p>
                        )}
                        <DrawerError message={packError} />
                        <DrawerError message={installError} />
                        {mapinfoResult && (
                          <p className="mt-2 break-all text-sm">
                            {mapinfoResult.created ? (
                              <Trans>
                                Created{" "}
                                <span className="font-mono text-xs">
                                  {mapinfoResult.path}
                                </span>
                              </Trans>
                            ) : mapinfoResult.changed ? (
                              <Trans>
                                Updated{" "}
                                <span className="font-mono text-xs">
                                  {mapinfoResult.path}
                                </span>
                              </Trans>
                            ) : (
                              <Trans>
                                Already up to date{" "}
                                <span className="font-mono text-xs">
                                  {mapinfoResult.path}
                                </span>
                              </Trans>
                            )}
                          </p>
                        )}
                        {skyResult && (
                          <p className="mt-2 break-all text-sm">
                            <Trans>
                              Wrote{" "}
                              <span className="font-mono text-xs">
                                {skyResult.path}
                              </span>
                            </Trans>
                          </p>
                        )}
                        {writingSplats && converting && (
                          <p
                            role="status"
                            className="mt-2 flex items-center gap-2 text-sm"
                          >
                            <Loader2
                              size={14}
                              className="shrink-0 motion-safe:animate-spin"
                            />
                            <span>
                              {i18n._(CONVERTING[converting.image])}{" "}
                              <Trans>
                                Image {converting.index} of {converting.total}.
                              </Trans>
                            </span>
                          </p>
                        )}
                        {splatResult && (
                          <p className="mt-2 break-all text-sm">
                            <Trans>
                              Wrote {splatCount} ground detail files to{" "}
                              <span className="font-mono text-xs">
                                {splatFolder}
                              </span>
                            </Trans>
                          </p>
                        )}
                        {placer && placer.written.length > 0 && (
                          <p className="mt-2 text-sm">
                            {featureWay === "lua" ? (
                              <Trans>Wrote the features as Lua</Trans>
                            ) : (
                              <Trans>Wrote some of the features as Lua</Trans>
                            )}
                          </p>
                        )}
                        {layoutFile && layoutFile.written.length > 0 && (
                          <p className="mt-2 text-sm">
                            <Trans>Wrote the Zero-K layout file</Trans>
                          </p>
                        )}
                        {boxFile && boxFile.written.length > 0 && (
                          <p className="mt-2 text-sm">
                            <Trans>Wrote the start boxes</Trans>
                          </p>
                        )}
                        {optionsFile && optionsFile.written.length > 0 && (
                          <p className="mt-2 text-sm">
                            <Trans>Wrote the map options</Trans>
                          </p>
                        )}
                        {overlayFiles && overlayFiles.written.length > 0 && (
                          <p className="mt-2 text-sm">
                            <Trans>Wrote the point overlays</Trans>
                          </p>
                        )}
                        {removedOverlays && (
                          <p className="mt-2 break-words text-sm">
                            {removedOverlays}
                          </p>
                        )}
                        <DrawerError
                          message={optionsError ?? optionsFile?.kept}
                        />
                        <DrawerError message={splatError} />
                        <DrawerError message={skyError} />
                        <DrawerError message={mapinfoError} />
                      </div>
                    )}
                    {/* A file can fail to go without any compile. */}
                    {fileErrors.length > 0 && (
                      <div className="flex flex-col gap-2 border-b border-border px-4 py-3">
                        {fileErrors.map(([file, message]) => (
                          <p
                            key={file}
                            className="break-words text-sm text-destructive"
                          >
                            {message}
                          </p>
                        ))}
                      </div>
                    )}
                    {test.state === "failed" && (
                      <Alert
                        variant="destructive"
                        className="rounded-none border-x-0 border-t-0"
                      >
                        <AlertCircle size={15} />
                        <AlertDescription className="break-words text-destructive">
                          {testFailure} {test.message}
                        </AlertDescription>
                      </Alert>
                    )}
                    {runError && (
                      <Alert
                        variant="destructive"
                        className="rounded-none border-x-0 border-t-0"
                      >
                        <AlertCircle size={15} />
                        <AlertDescription className="text-destructive">
                          {runError}
                        </AlertDescription>
                      </Alert>
                    )}
                    {make.busy === "write" && (
                      <div className="flex items-center gap-2 border-b border-border px-4 py-2 text-sm">
                        <Loader2
                          size={14}
                          className="shrink-0 motion-safe:animate-spin"
                        />
                        <span
                          role="status"
                          className="mr-auto min-w-0 break-all"
                        >
                          {make.progress ? (
                            <Trans>
                              Mirroring image {make.progress.index} of{" "}
                              {make.progress.total}, {make.progress.file}
                            </Trans>
                          ) : (
                            <Trans>Mirroring the images</Trans>
                          )}
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={make.cancelWrite}
                        >
                          <Square /> <Trans>Cancel</Trans>
                        </Button>
                      </div>
                    )}
                  </div>
                  <div className="min-h-0 min-w-0 flex-1 overflow-auto bg-card/20 p-4">
                    <RunLog
                      lines={logLines}
                      endRef={logEndRef}
                      icon={Hammer}
                      message={<Trans>Compile output streams here.</Trans>}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Lines of their own, so a long one does not move the buttons. */}
          {testStatus && (
            <p
              role="status"
              className={`shrink-0 border-t border-border bg-card px-3 py-1.5 text-xs ${
                testFailure ? "text-destructive" : "text-muted-foreground"
              }`}
            >
              {testStatus}
            </p>
          )}
          <PublishStatus state={publish} stopping={publishStopping} />
          {/* The action bar. It never wraps: the run state gives way instead. */}
          <div className="flex shrink-0 items-center gap-1 border-t border-border bg-card px-3 py-2 @lg:gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="min-w-18 shrink"
              title={runState}
              onClick={() => {
                openedForRun.current = false;
                setOutputOpen((o) => !o);
              }}
              aria-expanded={outputOpen}
              aria-controls="compile-output"
            >
              {running ? (
                <Loader2 className="animate-spin" />
              ) : runError ? (
                <AlertCircle className="text-destructive" />
              ) : result ? (
                <CheckCircle2 className="text-emerald-600 dark:text-emerald-400" />
              ) : null}
              <span className="truncate">{runState}</span>
              {outputOpen ? <ChevronDown /> : <ChevronUp />}
            </Button>
            <ProblemsButton problems={listed} onShow={showProblem} />
            <span className="mr-auto" />
            {make.preview && (
              <>
                <span className="min-w-0 truncate text-xs text-muted-foreground">
                  <Trans>Symmetry preview</Trans>
                </span>
                <BarTip tip={t`Keep`}>
                  <Button
                    size="sm"
                    disabled={!library.ready || tileTool.busy}
                    onClick={() => void keepMirrored()}
                  >
                    <Trans>Keep</Trans>
                  </Button>
                </BarTip>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={make.discard}
                  disabled={make.busy === "write"}
                >
                  <Trans>Cancel</Trans>
                </Button>
              </>
            )}
            {weather.preview && (
              <>
                <span className="min-w-0 truncate text-xs text-muted-foreground">
                  <Trans>Weather preview</Trans>
                </span>
                <BarTip tip={t`Keep`}>
                  <Button size="sm" onClick={weather.keep}>
                    <Trans>Keep</Trans>
                  </Button>
                </BarTip>
                <Button size="sm" variant="outline" onClick={weather.cancel}>
                  <Trans>Cancel</Trans>
                </Button>
              </>
            )}
            {/* Also while the first one is worked out, which takes some seconds on a large map. */}
            {decks.asked && (
              <>
                <span className="min-w-0 truncate text-xs text-muted-foreground">
                  <Trans>Decks preview</Trans>
                </span>
                <BarTip tip={t`Keep`}>
                  <Button size="sm" onClick={decks.keep} disabled={decks.busy}>
                    <Trans>Keep</Trans>
                  </Button>
                </BarTip>
                <Button size="sm" variant="outline" onClick={decks.cancel}>
                  <Trans>Cancel</Trans>
                </Button>
              </>
            )}
            {/* A preview takes the place of what builds the map, which would
                build it without that, so the bar stays one row (issue #6197). */}
            {running ? (
              <BarTip tip={t`Cancel`}>
                <Button size="sm" variant="outline" onClick={cancel}>
                  <Square />{" "}
                  <BarLabel keep>
                    <Trans>Cancel</Trans>
                  </BarLabel>
                </Button>
              </BarTip>
            ) : (
              !previewing && (
                <BarTip tip={compileOff ?? t`Compile`}>
                  {/* Not `disabled`, which a keyboard cannot reach to hear why. */}
                  <Button
                    size="sm"
                    variant={result ? "outline" : "default"}
                    className={compileOff && "opacity-50"}
                    onClick={() => {
                      if (!compileOff) void run();
                    }}
                    aria-disabled={compileOff ? true : undefined}
                    aria-describedby={compileOff && "compile-why-not"}
                  >
                    <Play className="fill-current" />{" "}
                    <BarLabel keep>
                      <Trans>Compile</Trans>
                    </BarLabel>
                  </Button>
                  <span id="compile-why-not" hidden>
                    {compileOff}
                  </span>
                </BarTip>
              )
            )}
            {/* Hidden, not removed, so each keeps what it was told. */}
            <div className="contents" hidden={previewing}>
              <Popover open={writeMenuOpen} onOpenChange={setWriteMenuOpen}>
                <BarTip tip={(!result && compileWhyNot) || t`Write`}>
                  <PopoverTrigger asChild>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!result || testing || publishing}
                    >
                      {writing ? (
                        <Loader2 className="animate-spin" />
                      ) : (
                        <FileText />
                      )}{" "}
                      <BarLabel>
                        <Trans>Write</Trans>
                      </BarLabel>
                      <ChevronUp />
                    </Button>
                  </PopoverTrigger>
                </BarTip>
                <PopoverContent
                  side="top"
                  align="start"
                  className="flex w-auto flex-col gap-1 p-1"
                >
                  <Button
                    variant="ghost"
                    size="sm"
                    className="justify-start"
                    onClick={() => {
                      setWriteMenuOpen(false);
                      void writeMapinfo();
                    }}
                    disabled={writingMapinfo || writingSplats}
                  >
                    <FileText /> <Trans>Write mapinfo.lua</Trans>
                  </Button>
                  {!ownSky && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="justify-start"
                      onClick={() => {
                        setWriteMenuOpen(false);
                        void writeSky();
                      }}
                      disabled={
                        writingSky ||
                        writingMapinfo ||
                        writingSplats ||
                        packaging
                      }
                    >
                      <Sunrise /> <Trans>Write sky</Trans>
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    className="justify-start"
                    onClick={() => {
                      setWriteMenuOpen(false);
                      void writeSplats();
                    }}
                    disabled={
                      writingSplats || writingMapinfo || writingSky || packaging
                    }
                  >
                    <Layers /> <Trans>Write ground detail</Trans>
                  </Button>
                  {featureWay === "lua" && result && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="justify-start"
                      onClick={() => {
                        setWriteMenuOpen(false);
                        void writeFeatureLua(result.outDir);
                      }}
                      disabled={writingPlacer || packaging}
                    >
                      <TreePine /> <Trans>Write features Lua</Trans>
                    </Button>
                  )}
                  {writesLayout && result && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="justify-start"
                      onClick={() => {
                        setWriteMenuOpen(false);
                        void writeMetalLayout(result.outDir);
                      }}
                      disabled={writingLayout || packaging}
                    >
                      <Gem /> <Trans>Write Zero-K layout file</Trans>
                    </Button>
                  )}
                  {writesBoxes && result && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="justify-start"
                      onClick={() => {
                        setWriteMenuOpen(false);
                        void writeStartBoxes(result.outDir);
                      }}
                      disabled={writingBoxes || packaging}
                    >
                      <VectorSquare /> <Trans>Write start boxes</Trans>
                    </Button>
                  )}
                  {writesOptions && result && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="justify-start"
                      onClick={() => {
                        setWriteMenuOpen(false);
                        void writeMapOptions(result.outDir);
                      }}
                      disabled={writingOptions || packaging}
                    >
                      <ListChecks /> <Trans>Write map options</Trans>
                    </Button>
                  )}
                  {hasOverlays && result && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="justify-start"
                      onClick={() => {
                        setWriteMenuOpen(false);
                        void writeOverlays(result.outDir);
                      }}
                      disabled={writingOverlays || packaging}
                    >
                      <MapPinned /> <Trans>Write point overlays</Trans>
                    </Button>
                  )}
                </PopoverContent>
              </Popover>
            </div>
            {/* Kept while Test play or Publish runs, since what they ask opens
                over it. */}
            <div
              className="contents"
              hidden={
                previewing &&
                test.state !== "running" &&
                publish.state !== "running"
              }
            >
              <ButtonGroup ref={packageGroup}>
                <BarTip
                  tip={
                    releaseBlocked
                      ? t`Fix the errors in the problems list to package the map.`
                      : (!result && compileWhyNot) ||
                        t({ message: "Package", context: "package a map" })
                  }
                >
                  <Button
                    variant="outline"
                    size="sm"
                    className="rounded-r-none"
                    onClick={packageMap}
                    disabled={
                      !result ||
                      releaseBlocked ||
                      testing ||
                      publishing ||
                      packaging ||
                      writingMapinfo ||
                      writingSky ||
                      writingSplats ||
                      writingPlacer ||
                      writingBoxes ||
                      writingOptions ||
                      writingLayout ||
                      writingOverlays ||
                      installing
                    }
                  >
                    {packaging || installing || uploading ? (
                      <Loader2 className="animate-spin" />
                    ) : (
                      <Package />
                    )}{" "}
                    <BarLabel>
                      <Trans context="package a map">Package</Trans>
                    </BarLabel>
                  </Button>
                </BarTip>
                <Popover
                  open={packageMenuOpen}
                  onOpenChange={setPackageMenuOpen}
                >
                  <PopoverTrigger asChild ref={packageArrow}>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={t`Package options`}
                    >
                      <ChevronUp />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent
                    side="top"
                    align="end"
                    className="flex w-56 flex-col gap-1 p-1"
                    onCloseAutoFocus={leavePackagePopover}
                  >
                    <Field label={t`Package format`} className="p-2">
                      <OptionSelect
                        size="sm"
                        value={packageFormat}
                        onValueChange={(next) => {
                          // The archive packaged before is the other kind.
                          clearPackage();
                          setPackageFormat(next as PackageFormat);
                        }}
                        disabled={
                          testing || publishing || packaging || installing
                        }
                        options={[
                          { value: "sd7", label: ".sd7" },
                          { value: "sdz", label: ".sdz" },
                        ]}
                      />
                    </Field>
                    <PublishItem
                      ready={canRun}
                      compiled={result !== null}
                      blocked={releaseBlocked}
                      busy={uploading}
                      onOpen={() => {
                        setPackageMenuOpen(false);
                        setPublishOpen(true);
                      }}
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      className="justify-start"
                      onClick={() => {
                        setPackageMenuOpen(false);
                        void installMap(false);
                      }}
                      disabled={
                        !packResult ||
                        installing ||
                        testing ||
                        uploading ||
                        !mapsRoot.path
                      }
                    >
                      <PackageCheck /> <Trans>Install</Trans>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="justify-start"
                      disabled={!result}
                      onClick={() => {
                        setPackageMenuOpen(false);
                        if (result)
                          mcOpenPath({ path: result.outDir }).catch(() => {});
                      }}
                    >
                      <FolderOpen /> <Trans>Show in folder</Trans>
                    </Button>
                  </PopoverContent>
                </Popover>
              </ButtonGroup>
              <PublishPopover
                open={publishOpen}
                onOpenChange={setPublishOpen}
                anchor={packageGroup}
                onCloseAutoFocus={leavePackagePopover}
                stopping={publishStopping}
                stages={stages}
                state={publish}
                onState={setPublish}
                ready={canRun}
                blocked={releaseBlocked}
                map={{
                  name: mapinfo.name,
                  version: mapinfo.version,
                  onVersion: (version) =>
                    setMapinfo((m) => ({ ...m, version })),
                  outDir: result?.outDir ?? outDir,
                  outSuffix: result?.outSuffix ?? outSuffix.trim(),
                  folder: docFolder,
                  seedFrom: seedFrom ?? null,
                  packagePath: packResult?.path,
                  format: packageFormat,
                }}
              />
              <Popover
                open={replaceOpen}
                onOpenChange={(o) => {
                  if (!o) answerReplace(false);
                }}
              >
                <PopoverAnchor virtualRef={packageGroup} />
                {packResult && result && (
                  <PopoverContent
                    align="start"
                    side="top"
                    className="flex w-80 flex-col gap-3"
                    onCloseAutoFocus={leavePackagePopover}
                  >
                    <div className="flex flex-col gap-1">
                      <h3 className="break-words text-sm font-medium">
                        {t`Replace ${basename(packResult.path)}?`}
                      </h3>
                      <p className="text-xs text-muted-foreground">
                        <Trans>
                          A map with this name is already installed. The engine
                          caches archives by name, so a changed map under an
                          unchanged name can confuse it. Package it under a new
                          name with a version suffix, such as {result.outSuffix}
                          _v2, to keep both.
                        </Trans>
                      </p>
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => answerReplace(false)}
                      >
                        <Trans>Cancel</Trans>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        disabled={installing}
                        onClick={() => {
                          if (replaceAnswer.current) answerReplace(true);
                          else void installMap(true);
                        }}
                      >
                        <Trans>Replace</Trans>
                      </Button>
                    </div>
                  </PopoverContent>
                )}
              </Popover>
            </div>
            <div className="contents" hidden={previewing}>
              <TestPlayButton
                stages={stages}
                state={test}
                onState={setTest}
                ready={canRun && !uploading}
                whyNot={compileWhyNot}
                blocked={releaseBlocked}
                primary={result !== null}
              />
            </div>
          </div>
        </div>
      </MetalToolProvider>
    </MirrorProvider>
  );
}
