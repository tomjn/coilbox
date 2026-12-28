/**
 * One tweak project, open: find a unit, change its numbers (issues #1270, #1271
 * and #2647).
 *
 * `/workshop/:id` is the project, and the unit is in the query string. A tweak
 * is a set of edits across several units and the person making it moves between
 * them constantly, so unmounting the whole page on every pick would throw away
 * everything the page has read. `?unit=` keeps the deep link a separate detail
 * route would have given.
 *
 * The project's other sections, Weapons, Collections, Checks and Package, are
 * `/workshop/:id/<section>` on the same route (issue #3111), so this page
 * stays mounted as somebody moves between them. They were drawers over the
 * unit editor, each with a header button. The header keeps only what applies
 * to every section: undo, redo, checkpoints and Test.
 *
 * `/workshop/new?game=` is the same page with no project yet, which is where a
 * unit's encyclopedia page sends somebody who has picked a unit and no project
 * (issue #2696, and `routes.ts`). The first edit starts the project and the URL
 * becomes the project's own.
 *
 * The edits live in a saved project and are written as they are made (issue
 * #1282). There is no save button: everything writes into the open project and
 * closing the app loses nothing. `project.ts` holds the five stores and the
 * list, `history.ts` holds undo and redo over them, and `/workshop` is where a
 * project is started, renamed, copied, exported and deleted.
 *
 * There is no game picker. A project is one game's (issue #2664), so the game
 * is a property of what is open rather than a control on the page, and working
 * on another game is opening another project. The picker used to switch project
 * with it, which is the same thing said in one page instead of two.
 *
 * Two reads, joined on the lowercased def key. `--unit-defs` gives the fields,
 * and the curated dataset gives the name a person reads, which is not in the
 * def for every game (see `unitName.ts`). The join is the one #1269 keyed its
 * output for.
 *
 * The units the project adds are held apart from the edits it makes, for the
 * reason `clones.ts` gives, and joined onto the game's table for everything
 * else: one browser, one field list, one way to edit a field (issue #1272).
 *
 * A builder's build menu is held apart again, for the reason `buildMenus.ts`
 * gives: it is an ordered list the game still owns, so it is recorded as what
 * the user did to it rather than as the list that came out (issue #1274).
 *
 * Switching a unit off is a fourth store and deliberately not any of the other
 * three: it is a mark against a unit rather than an edit to anything, so it
 * writes nowhere else and switching the unit back on leaves every build menu
 * placement exactly where it was (issue #2649, and `disabled.ts`).
 *
 * A fifth store holds a renamed unit for a game that keeps its names in a
 * localisation file rather than in its unitdefs, which is what Beyond All
 * Reason does. That edit patches a JSON file rather than a unit table, so it
 * cannot be an override, and a game that does keep its names in the def has no
 * fifth store at all: its rename is an ordinary override on `name` or
 * `humanName` (issue #2650, and `unitText.ts`).
 *
 * A unit built in the lego builder and exported into this game's folder is a
 * sixth thing again, and the only one that is not a store: the file is in the
 * game whether this page is open or not, so it is read off the lego projects
 * each render rather than held anywhere (issue #2651, and `legoUnits.ts`).
 * Mostly it only marks a unit the game's own read already has, since the
 * exported definition is a file the engine loads like any other. That is what
 * answers #663, and it costs nothing extra: a unit in the def table is already
 * a unit the build menu editor can place. Being a fact about the folder rather
 * than an edit, it is the one thing on this page that never reaches the saved
 * project: it is not counted as a change, it is not written, and it cannot be
 * undone. Deleting the project leaves it exactly where it was.
 *
 * All five stores are scoped to one game, and so is the project that holds
 * them. An override is a patch against one game's own unit table, so it means
 * nothing under another game that happens to share a unit's internal name, and
 * one game's edits must never reach another's (issue #2664). Opening a project
 * is opening its game, so the two cannot meet.
 */

import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, buttonVariants, cn } from "@picoframe/frame";
import {
  ArrowLeft,
  Dice5,
  HelpCircle,
  History,
  Pencil,
  Redo2,
  RotateCcw,
  Table2,
  Undo2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router";
import { OptionSelect } from "@/components/OptionSelect";
import { PageHeader } from "@/components/PageHeader";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ButtonGroup } from "@/components/ui/button-group";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { gameIdentityForName } from "@/container/gameIdentity";
import { assetIndex } from "@/content/assetKinds";
import {
  invalidateGameInfo,
  invalidateUnitDataset,
  useScanTargetSelection,
  useUnitsyncArchiveTree,
  useUnitsyncGameInfo,
  useUnitsyncScan,
  useUnitsyncUnitBuildpics,
  useUnitsyncUnitDataset,
} from "@/content/config";
import { isEditInPlaceEligible } from "@/content/format";
import {
  EmptyState,
  GameMissingState,
  SkeletonList,
} from "@/content/pages/components/states";
import { UnitIcon } from "@/content/pages/components/UnitIcon";
import { buildTechForest } from "@/content/techForest";
import { builderFieldMark } from "@/lego/builderFields";
import { receiptFor } from "@/lego/exportRecord";
import { useLegoProjects } from "@/lego/projects";
import { withoutGeneratedGames } from "@/lib/generatedGames";
import {
  armorClassesOf,
  armorClassOf,
  normaliseArmorDefs,
  projectDamageClassProblems,
  rebaseArmorClasses,
  setArmorClass,
  unknownDamageClasses,
} from "../armorClasses";
import { type AssetBrowsing, deriveAssetFields } from "../assetFields";
import { toNumber } from "../batchEdit";
import {
  adoptBeforePost,
  copiedFrom,
  type PostChange,
  type PostNote,
  postNoteOf,
} from "../beforePost";
import {
  addToBuildMenu,
  applyBuildMenu,
  builderFlagOf,
  buildOptionsOf,
  clearBuildMenu,
  isBuilder,
  moveBeforeInBuildMenu,
  removeFromBuildMenu,
} from "../buildMenus";
import { useChangeLedger } from "../changeLedger";
import {
  fieldCheckMarkers,
  fieldMarkersForUnit,
  unitCheckMarkers,
} from "../checkMarkers";
import { AUTOSAVE_INTERVAL_MS, useCheckpoints } from "../checkpoints";
import { isCloneMutatorOnly } from "../cloneMutatorOnly";
import {
  addClone,
  deriveClone,
  migrateCloneText,
  removeClone,
  unitsWithClones,
} from "../clones";
import {
  type Collection,
  type Collections,
  collectionTree,
  collectionUnits,
  createCollection,
  importCollection,
  removeCollection,
  renameCollection,
  setCollectionMembership,
  setCollectionParent,
  setCollectionRule,
} from "../collections";
import { compatibilityState } from "../compatibility";
import { useCustomParams, useUnitDefs } from "../config";
import {
  type DeathExplosion,
  deathExplosions,
  deathExplosionView,
  explosionEditCount,
  unitsExplodingAs,
} from "../deathExplosions";
import { unitDerivedStats } from "../derivedStats";
import { isUnitDisabled, setUnitDisabled } from "../disabled";
import { useFollowGame } from "../followGame";
import { useEditHistory, useUndoRedoKeys } from "../history";
import type { FieldProbe } from "../inPlace";
import { useInPlaceChecks } from "../inPlaceCheck";
import { useCloneInPlaceCheck } from "../inPlaceCloneCheck";
import { adoptChecksum, type InPlaceDone } from "../inPlaceProject";
import { withLegoUnits } from "../legoUnits";
import {
  asksAboutMovement,
  moveClassesOf,
  moveClassProblem,
} from "../moveClasses";
import { isMutatorOnly } from "../mutatorOnly";
import {
  clearOverride,
  readPath,
  resolvedDef,
  setOverride,
  type UnitOverrides,
} from "../overrides";
import {
  collectionsFromOtherProjects,
  defaultProjectName,
  describeEdits,
  EMPTY_EDITS,
  editCounts,
  editSlot,
  type GameEdits,
  isEmptyEdits,
  type ModProject,
  useModProjects,
} from "../project";
import type { RandomModRecipe } from "../randomMod";
import {
  describeRelative,
  makeFixed,
  makeRelative,
  relativeRuleOf,
  resetField as resetEditedField,
  resetUnit,
  unitRulesWithoutNumber,
} from "../relativeEdits";
import {
  type ProjectSection,
  projectPath,
  projectSectionOf,
  referencePath,
  sectionPath,
} from "../routes";
import { textRedirect, unitDisplayName } from "../unitName";
import { unitPicLookup } from "../unitPics";
import {
  type FieldRow,
  type FieldView,
  isWeaponPath,
  unitFieldView,
} from "../unitSections";
import {
  BASE_LANGUAGE,
  baseLanguage,
  clearUnitText,
  clearUnitTexts,
  languageCodes,
  nameEdit,
  setUnitText,
  type TextField,
  textHome,
  unitTextCount,
  unitTextRows,
} from "../unitText";
import { unitEffectiveWeapons } from "../unitWeapons";
import {
  addLibraryWeapon,
  clearLibraryField,
  copyGameWeapon,
  type EquippedWeapons,
  equippedKey,
  equipRefusal,
  equipWeapon,
  isDeathMount,
  libraryWeaponDef,
  mountsOf,
  removeLibraryWeapon,
  setLibraryField,
  suggestWeaponKeyWhere,
  unequipEverywhere,
  unequipUnit,
  unequipWeapon,
  type WeaponLibrary,
  type WeaponMount,
} from "../weaponLibrary";
import {
  type CopySource,
  ownWeaponDefs,
  planLibraryCopy,
  refProblems,
  resolveRef,
  sharedWeaponCopy,
  supportingDefs,
  type WeaponRef,
} from "../weaponRefs";
import {
  type SlotDefinition,
  slotOfPath,
  supportingView,
  supportOfPath,
  unitsMounting,
  type WeaponSlot,
  weaponSlots,
  weaponSlotView,
} from "../weaponSlots";
import { ArmorClassPanel } from "./components/ArmorClassPanel";
import { BuildMenuPanel } from "./components/BuildMenuPanel";
import { ChangesPanel } from "./components/ChangesPanel";
import { CheckpointsDrawer } from "./components/CheckpointsDrawer";
import { CloneUnitButton, DeleteCloneButton } from "./components/CloneActions";
import { CloneInPlaceNotice } from "./components/CloneInPlaceNotice";
import { CollectionsPanel } from "./components/CollectionsPanel";
import { CommandPalette } from "./components/CommandPalette";
import { DerivedStatsStrip } from "./components/DerivedStatsStrip";
import { DisableUnitSwitch } from "./components/DisableUnitSwitch";
import { PackagePanel } from "./components/PackagePanel";
import { PlayLocallyButton } from "./components/PlayLocallyButton";
import {
  type ChecksInput,
  ChecksPanel,
  useProjectChecks,
} from "./components/ProjectChecks";
import { ProjectDetailsDrawer } from "./components/ProjectDetailsDrawer";
import { ProjectSectionBar } from "./components/ProjectSectionBar";
import { RegenerateRandomModDrawer } from "./components/RandomModDrawer";
import { UnitFieldGroups } from "./components/UnitFieldGroups";
import {
  type BuilderMark,
  controlKind,
  type FieldChoices,
  type InPlaceField,
} from "./components/UnitFieldRow";
import { UnitList } from "./components/UnitList";
import { UnitTextPanel } from "./components/UnitTextPanel";
import { WeaponLibraryPanel } from "./components/WeaponLibraryPanel";
import {
  DeathExplosionsPanel,
  type ExplosionPanel,
  type SlotLibrary,
  WeaponSlotsPanel,
} from "./components/WeaponSlotsPanel";

/** A section other than Units: the height that is left, scrolling on its own
 *  from `lg` up the way the unit editor's panes do.
 *
 *  `overflow-y-auto` computes the other axis as `auto` too (issue #3162), so
 *  this clips horizontally as well as vertically. `pl-1` matches the `pr-1`
 *  already here, wide enough to keep a focus ring from being cut off at the
 *  left edge. */
const SECTION_BODY =
  "flex flex-col gap-4 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pl-1 lg:pr-1";

/** A stable empty, so a page with no game does not re-derive on every render. */
const NO_UNITS: Record<string, Record<string, unknown>> = {};
const NO_LIBRARY: WeaponLibrary = {};
const NO_EQUIPPED: EquippedWeapons = {};
const NO_COLLECTIONS: Collections = {};

/** How many of the edits that no longer fit the banner names itself, so a game
 *  update that broke a hundred of them does not push the editor off the
 *  screen. The rest are in Checks, which the banner links to. A choice of
 *  layout, not a measured limit. */
const MOVED_LISTED = 5;

/** Which part of a unit the page is showing: its own fields, its weapons one
 *  slot at a time (issue #2639), or its two death explosions, apart from the
 *  weapons since neither is something the unit fires (issue #3105). */
type UnitTab = "fields" | "weapons" | "explosions";

/** The "only changed fields are recorded" explanation, held behind a help
 * icon rather than spelled out on every visit (issue #3102). A returning
 * user already knows it, and a first-time one can still find it here. */
function RecordingExplainer() {
  const { t } = useLingui();
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={t`How edits are recorded`}
            className="cursor-help text-muted-foreground transition-colors hover:text-foreground"
          >
            <HelpCircle size={13} />
          </button>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs text-left leading-snug">
          <Trans>
            Only the fields you change are recorded, so the rest still follow
            the game when it updates.
          </Trans>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * The Relevant/All toggle and the count it changes the meaning of, at the top
 * of a field list. Fields, Weapons and Explosions each have one, because each
 * tab has its own list to pick a view over and its own count to describe
 * (issue #3103): the toggle and the count used to sit once above all three
 * tabs, where they went on describing whichever list they had last acted on
 * even after a tab switch put another list on screen.
 */
function FieldViewBar({
  view,
  onViewChange,
  counted,
}: {
  view: FieldView;
  onViewChange: (view: FieldView) => void;
  counted: { shown: number; hidden: number };
}) {
  const { t } = useLingui();
  const { shown, hidden } = counted;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        value={view}
        onValueChange={(v) => v && onViewChange(v as FieldView)}
        aria-label={t`Which fields to show`}
      >
        <ToggleGroupItem value="relevant">
          <Trans>Relevant</Trans>
        </ToggleGroupItem>
        <ToggleGroupItem value="all">
          <Trans>All</Trans>
        </ToggleGroupItem>
      </ToggleGroup>
      <span className="text-xs text-muted-foreground">
        {view === "relevant"
          ? t`${shown} shown, ${hidden} hidden`
          : t`${shown} shown`}
      </span>
    </div>
  );
}

/**
 * Scrolls to the field a link named and puts the cursor in it (issues #2653
 * and #3118). It is drawn after the rows inside their tab, because a tab puts
 * its content on the page one step after it is opened, too late for an effect
 * of the page itself (issue #7146). It acts once for each `visit`, so that an
 * edit somewhere else on the page does not bring the cursor back here.
 */
function LandOnField({ path, visit }: { path: string; visit: string }) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: following the same link again is a new visit to the same path
  useEffect(() => {
    const row = document.getElementById(`field-${path}`);
    row?.scrollIntoView({ block: "center" });
    // The value column (`data-field-value`, `UnitFieldRow.tsx`) rather than
    // the row as a whole: the row also carries a help button ahead of the
    // value in document order, and a bare "first control" search always
    // landed there instead of the field the link named (issue #3176).
    row
      ?.querySelector<HTMLElement>("[data-field-value]")
      ?.querySelector<HTMLElement>("input, textarea, select, button")
      ?.focus();
  }, [path, visit]);
  return null;
}

export default function UnitPage() {
  const { t } = useLingui();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { selected } = useScanTargetSelection();
  const scan = useUnitsyncScan(selected?.enginePath, selected?.rootPath);

  // The saved projects, which is where every edit on this page lands. Five
  // stores that each used to key themselves by game and prune an emptied entry
  // are now five slots inside one project, so the keying and the pruning happen
  // once here rather than five times in this file (see `project.ts`).
  const {
    projects,
    createProject,
    applyEdits,
    setEdits,
    regenerateRandomMod,
    recordAuthoredChecksum,
    settleInPlaceAction,
    adoptInPlaceChecksum,
    routeThroughMutator,
    routeCloneThroughMutator,
    recordPackagedVersion,
    updateProjectDetails,
  } = useModProjects();
  const history = useEditHistory();
  const {
    checkpointsFor,
    saveCheckpoint,
    autosaveCheckpoint,
    renameCheckpoint,
    removeCheckpoint,
  } = useCheckpoints();
  /** Whether the details drawer is up to rename the open project (issue #2711). */
  const [renaming, setRenaming] = useState(false);
  /** Whether the project's checkpoints are on screen (issue #2657). */
  const [checkpointsOpen, setCheckpointsOpen] = useState(false);
  /** Whether the randomiser is on screen to regenerate the project (issue
   *  #3090). */
  const [regenerateOpen, setRegenerateOpen] = useState(false);
  /** Whether the command palette is up (issue #3118). */
  const [paletteOpen, setPaletteOpen] = useState(false);
  /**
   * Bumped to run the Test action from the palette. `PlayLocallyButton` owns
   * the drawer itself, so this is a signal to open it rather than the state
   * of anything: undefined until the first request, so the button's own
   * mount does not open the drawer on its own.
   */
  const [testRequest, setTestRequest] = useState<number | undefined>(undefined);
  /**
   * The collection filtering the unit list, or `undefined` for every unit
   * (issue #2654). Page state rather than part of the saved project: which
   * collection somebody is looking through right now is a fact about this
   * visit, not an edit worth an undo step or a share, and every other filter
   * on this page (the search box) is kept the same way.
   */
  const [activeCollectionId, setActiveCollectionId] = useState<
    string | undefined
  >();

  // Which project is open. The route says so, except on `/workshop/new`, where
  // there is no project yet and the game comes from the link that sent us here.
  // `new` is a value of the same param rather than a route of its own, so the
  // first edit changes the URL without remounting the page and taking the
  // game's whole unit table down with it. No project's id can collide with it:
  // they are uuids.
  const { id: routeId = "new", section: sectionParam } = useParams();
  const project = projects.find((p) => p.id === routeId);
  /** Whether the route names a project that is not in the list any more. */
  const missing = routeId !== "new" && !project;
  /**
   * Which of the project's sections is open (issue #3111). Package needs a
   * saved project to package, so on `/workshop/new` it answers with Units.
   */
  const requested = projectSectionOf(sectionParam);
  /**
   * Which project this page has already landed on once (issue #3112). A
   * project's first visit and an internal navigation back to its own bare
   * path look identical in the URL: deleting the unit on screen, for one,
   * sends the page to the project's plain `/workshop/:id` to say "nothing is
   * selected", the same path a fresh visit arrives at. Deciding the landing
   * section only the first time this id is seen, rather than on every render
   * that happens to carry no query params, is what keeps the second case on
   * Units instead of bouncing it to Changes out from under whatever the page
   * was doing.
   */
  const landedOn = useRef<string | undefined>(undefined);
  const freshVisit = !!project && landedOn.current !== project.id;
  /**
   * A project with edits opens on Changes rather than Units, on that first
   * visit: "what have I changed" is the first question somebody balancing a
   * game asks. Only when nothing else already named where to land: a deep
   * link that names a unit, a tab, a weapon slot, a death explosion or a
   * field (every one of them a query param on this same no-segment path)
   * still opens the unit editor those params are about, and a project with
   * no edits yet has nothing for Changes to show.
   */
  const landOnChanges =
    freshVisit &&
    !sectionParam &&
    !!project &&
    !isEmptyEdits(project.edits) &&
    !params.get("unit") &&
    !params.get("tab") &&
    !params.get("slot") &&
    !params.get("explosion") &&
    !params.get("field");
  const section: ProjectSection =
    requested === "package" && !project
      ? "units"
      : landOnChanges
        ? "changes"
        : requested;

  // Marks the visit decided, and puts the redirect in the URL too when it
  // lands on Changes, so the section bar's own links and the back button
  // agree with what is on screen rather than both naming the bare project
  // path as "Units" while it shows Changes. Runs at most once per project id.
  useEffect(() => {
    if (!project || landedOn.current === project.id) return;
    landedOn.current = project.id;
    if (landOnChanges)
      navigate(sectionPath(project.id, "changes"), { replace: true });
  }, [project, landOnChanges, navigate]);

  const games = scan.data?.games ?? [];
  const gameName = project?.gameName ?? params.get("game") ?? "";
  const pickableGames = withoutGeneratedGames(games, gameName);

  /**
   * The unit editor's own query, from the last time Units was open, so going
   * to Checks and back lands on the unit and tab you left rather than an
   * empty editor. Held across sections because they are all one mounted page
   * (see `index.ts`).
   */
  const location = useLocation();
  const unitsSearch = useRef(location.search);
  if (section === "units") unitsSearch.current = location.search;
  /** Where each section is. A project not started yet has only its game to
   *  say which one it is, so every section carries that. */
  const sectionHref = (s: ProjectSection) =>
    s === "units"
      ? `${sectionPath(routeId, "units")}${unitsSearch.current}`
      : `${sectionPath(routeId, s)}${
          routeId === "new" ? `?${new URLSearchParams({ game: gameName })}` : ""
        }`;
  const game = games.find((g) => g.name === gameName);
  const unitKey = params.get("unit") ?? "";
  // A link back to a field, from the change ledger (issue #2653). The field
  // is always in the relevant view already: `unitFieldView` keeps every path
  // the project has overridden whether or not the game's own definition
  // declares it (see that function's own doc comment), which is exactly what
  // a change the ledger names always is.
  const fieldKey = params.get("field") ?? "";

  const { defs, defsFor, status, error, reload } = useUnitDefs(
    selected?.enginePath,
    selected?.rootPath,
    game?.primaryArchive.name,
  );

  // The names, from the read that already answers for a game whose defs carry
  // none. Cheap next to the def table and cached for the session by its own
  // hook, and the list renders off the def table meanwhile rather than waiting.
  const { dataset, reload: reloadDataset } = useUnitsyncUnitDataset(
    selected?.enginePath,
    selected?.rootPath,
    game?.primaryArchive.name,
  );
  const named = useMemo(
    () => new Map((dataset?.units ?? []).map((u) => [u.name, u])),
    [dataset],
  );

  // What each custom parameter means, which is only ever "whatever this game's
  // Lua does with it". Runs alongside the defs rather than after them: nothing
  // on the page waits for it, and a row whose scan has not landed simply has no
  // note yet. Keyed by the game's own archive name inside the hook, so it
  // switches with `game` the same way `defs` does.
  const { consumers } = useCustomParams(
    selected?.enginePath,
    selected?.rootPath,
    game?.primaryArchive.name,
  );

  const projectId = project?.id ?? "";
  const edits = project?.edits ?? EMPTY_EDITS;
  // `clones` is deliberately not taken here. The project owns the units copied
  // on this page, and the name `clones` belongs to that set plus the units the
  // lego builder put in the game folder, which the project must never hold.
  const { overrides, menus, text, disabled } = edits;
  const ownClones = edits.clones;
  // Absent on a project saved before the library existed (issue #2640).
  const library = edits.weapons ?? NO_LIBRARY;
  const equipped = edits.equipped ?? NO_EQUIPPED;
  // Absent on a project saved before collections existed (issue #2654).
  const collections = edits.collections ?? NO_COLLECTIONS;
  const checkpoints = checkpointsFor(projectId);

  // What "this same game" means for "Add from another project" (issue
  // #3108): the identity already on the project, or, for one not started
  // yet, the same read `startProject` gives it the moment it is.
  const currentGameIdentity =
    project?.game ?? gameIdentityForName(gameName, games) ?? undefined;
  const otherProjectCollections = useMemo(
    () =>
      collectionsFromOtherProjects(projects, {
        id: project?.id,
        gameName,
        game: currentGameIdentity,
      }).map(({ project: p, collections: cs }) => ({
        id: p.id,
        name: p.name,
        collections: cs,
      })),
    [projects, project?.id, gameName, currentGameIdentity],
  );

  /**
   * Record one change, as one undo step.
   *
   * Every edit on the page goes through here, so an action that touches four
   * stores at once (deleting a copied unit) is still one press of undo, and an
   * edit that turned out to change nothing costs no step at all: all five
   * stores return what they were given when there is nothing to record,
   * `editSlot` passes that through, and `applyEdits` writes nothing and reports
   * nothing to record.
   */
  const commit = (update: (current: GameEdits) => GameEdits) => {
    // Nothing to write into yet. The change is tried against an empty project
    // first, so blurring a field nobody touched does not leave a project behind.
    if (!project && update(EMPTY_EDITS) === EMPTY_EDITS) return;
    const target =
      project ??
      startProject(defaultProjectName(gameName, projects), EMPTY_EDITS);
    const changed = applyEdits(target.id, update);
    if (changed) history.push(target.id, changed.before);
  };

  /**
   * Make a project for this game and open it, which is what the first edit on
   * `/workshop/new` does. The URL becomes the project's own, replacing rather
   * than pushing so that going back leaves the workshop rather than landing on
   * a `/workshop/new` that would start a second empty project.
   */
  const startProject = (name: string, edits: GameEdits): ModProject => {
    const started = createProject({
      name,
      gameName,
      game: gameIdentityForName(gameName, games) ?? undefined,
      authoredChecksum: defs?.checksum,
      edits,
    });
    pathRef.current = started.id;
    // The tab and the weapon slot come along, so the first edit on the
    // weapons tab does not drop its author back on the fields (issue #2639),
    // and so does a supporting definition (issue #2641).
    const path = projectPath(started.id, unitKey);
    const kept = new URLSearchParams();
    for (const key of ["tab", "slot", "support", "explosion"]) {
      const value = params.get(key);
      if (value) kept.set(key, value);
    }
    // The section comes along too (issue #3111): adding a weapon from the
    // Weapons section starts the project there and stays there. The unit
    // editor's own query is not in this URL, so the one Units last had is
    // kept for the way back, less the game a project no longer needs.
    if (section !== "units") {
      const units = new URLSearchParams(unitsSearch.current);
      units.delete("game");
      unitsSearch.current = units.size > 0 ? `?${units}` : "";
      navigate(sectionPath(started.id, section), { replace: true });
    } else
      navigate(
        kept.size > 0
          ? `${path}${path.includes("?") ? "&" : "?"}${kept}`
          : path,
        { replace: true },
      );
    return started;
  };

  /** Change exactly one of the five stores, which is most of what the page does. */
  const editing =
    <K extends keyof GameEdits>(slot: K) =>
    (update: (current: GameEdits[K]) => GameEdits[K]) =>
      commit((current) => editSlot(current, slot, update));
  const updateOverrides = editing("overrides");
  const updateMenus = editing("menus");
  const updateText = editing("text");
  const updateDisabled = editing("disabled");
  const updateWeapons = editing("weapons");
  const updateEquipped = editing("equipped");
  const updateCollections = editing("collections");

  const [view, setView] = useState<FieldView>("relevant");

  const gameUnits = defs?.units ?? NO_UNITS;

  // Every unit built in the lego builder and exported into this game's folder
  // (issue #2651). Derived rather than seeded into the state above, for the
  // reason `legoUnits.ts` gives: a lego unit is a file already sitting in the
  // game, so it is a fact to read each time rather than an edit somebody made
  // on this page and could lose. Mostly it only attributes a unit the game's
  // own read already has, since the exported file is a file in the game.
  const { projects: legoProjects } = useLegoProjects();
  const built = useMemo(
    () =>
      withLegoUnits(
        ownClones,
        legoProjects,
        game?.primaryArchive.path,
        gameUnits,
      ),
    [ownClones, legoProjects, game, gameUnits],
  );
  const clones = built.clones;

  // The curated dataset describes the game's units, so it is not asked about
  // one of ours: a copy that stands in for `armcom` would otherwise be handed
  // the game's name for `armcom` and show it instead of the one it was given.
  //
  // A name the user has typed wins over all of it, so every list, heading,
  // roster and picker on this page calls the unit what its owner calls it
  // (issue #2650). It travels with the project, so an export carries the name
  // and so does a copy of the project.
  const nameOf = useCallback(
    (key: string, def: Record<string, unknown> | undefined) => {
      // The unit this def borrows its name from, where it borrows one
      // (issue #2686). A copy is asked the same question as the unit it was
      // copied from, because the redirect travels with the def.
      const borrowed = textRedirect(def);
      return (
        nameEdit(key, def, overrides, text)?.trim() ||
        unitDisplayName(
          key,
          def,
          clones[key] ? undefined : named.get(key),
          borrowed === undefined ? undefined : named.get(borrowed),
        )
      );
    },
    [named, clones, overrides, text],
  );

  const units = useMemo(
    () => unitsWithClones(gameUnits, clones),
    [gameUnits, clones],
  );

  /**
   * Copy a collection in from another project (issue #3108). Computed
   * against the units this render already has, the same way `createClone`
   * works out its copy before handing it to `commit`, so what lands is what
   * was actually shown, and `updateCollections` still goes through the
   * project's normal edit path so undo reaches an import too.
   */
  const importCollectionFromProject = (source: Collection) => {
    const liveUnitKeys = new Set(Object.keys(units));
    const result = importCollection(collections, source, liveUnitKeys);
    updateCollections(() => result.collections);
    return { name: result.name, droppedUnits: result.droppedUnits };
  };

  // The archive behind the game, so a field that names a file in it can offer
  // the file rather than ask for a path (issue #2648). The listing is the one
  // the archive browser already uses and is cached per archive for the session,
  // so a second visit to the page costs nothing. Nothing on the page waits for
  // it: until it lands, the fields are plain text boxes.
  const { tree } = useUnitsyncArchiveTree(
    selected?.enginePath,
    selected?.rootPath,
    game?.primaryArchive.name,
  );
  const index = useMemo(() => assetIndex(tree?.files ?? []), [tree]);
  // Read off the game's own table rather than off `units`, so adding a copy of
  // a unit does not send the whole game's definitions round again. A copy is a
  // copy of a game unit, so it has nothing to add about which fields are paths.
  const derivedAssets = useMemo(
    () => deriveAssetFields(gameUnits, index),
    [gameUnits, index],
  );
  const assets: AssetBrowsing | undefined =
    game && selected
      ? {
          index,
          derived: derivedAssets,
          archive: game.primaryArchive.name,
          archiveLabel: game.name,
          enginePath: selected.enginePath,
          dataDir: selected.rootPath,
        }
      : undefined;
  const unit = units[unitKey];
  const clone = clones[unitKey];
  /** The lego project this unit came out of, when it came out of one. */
  const builtBy = built.builtBy[unitKey];
  // Which fields the unit builder keeps up to date on a unit built in it
  // (issue #4242). Read against the unit's file as the game has it and what the
  // last export wrote there.
  const builderMarkOf = useMemo(() => {
    const folder = game?.primaryArchive.path;
    if (!builtBy?.projectId || builtBy.stale || !folder) return undefined;
    const lego = legoProjects.find((p) => p.id === builtBy.projectId);
    const receipt = lego && receiptFor(lego, folder);
    if (!lego || !receipt) return undefined;
    return (row: FieldRow): BuilderMark | undefined => {
      const kind = builderFieldMark(row.path, unit, receipt);
      return kind
        ? { kind, projectId: lego.id, projectName: lego.name }
        : undefined;
    };
  }, [builtBy, game, legoProjects, unit]);
  // The unit as the page has it, edits and all. The movement fields need it
  // because they are about each other, and both are usually the two somebody
  // has just changed.
  const edited = useMemo(
    () => resolvedDef(unit, overrides[unitKey]),
    [unit, overrides, unitKey],
  );
  const fields = useMemo(
    () =>
      unitFieldView(
        unit,
        overrides,
        unitKey,
        view,
        // A field a link named is drawn whether Relevant would otherwise hide
        // it or not, the same way a missing movement class already is (issue
        // #3118, the command palette's own "zeus range" opens a field the
        // Relevant filter may not show). `unitFieldView` drops a weapon path
        // out of this list regardless, so passing one through here costs
        // nothing when the link is actually about the Weapons tab.
        [
          ...(asksAboutMovement(edited) ? ["movementClass"] : []),
          ...(fieldKey ? [fieldKey] : []),
        ],
      ),
    [unit, overrides, unitKey, view, edited, fieldKey],
  );

  // The unit's weapons, one slot at a time (issue #2639). Read off the def as
  // the game has it, with the game's own table of every weapon definition for
  // a slot that names one the unit does not carry. A copy's slots still name
  // the unit it was copied from, so that name finds the copy's own table too.
  const weaponDefs = defs?.weaponDefs ?? NO_UNITS;
  const cloneSource = clone?.source;
  // What the game's post files changed in this unit, for a copy of it or of a
  // weapon it carries to put back (issue #3054). A unit the project copied
  // carries its own. Empty rather than absent when the game said and there
  // was nothing, so a copy made from it is not taken for one made before
  // coilbox asked.
  const unitBeforePost: PostChange | undefined = Object.hasOwn(
    ownClones,
    unitKey,
  )
    ? ownClones[unitKey].beforePost
    : defs?.beforePost && (defs.beforePost.units[unitKey] ?? {});
  const gameWeaponBeforePost = (name: string): PostChange | undefined =>
    defs?.beforePost && (defs.beforePost.weaponDefs[name] ?? {});
  // What the game's post files do to each field on screen, for the note
  // beside it (issue #3057). Asked of the game's own unit, or of the one a
  // copy was made from, since that is the unit the game post-processes. A copy
  // whose source the game no longer has falls back on what it carries.
  const postSource = ownClones[unitKey]?.source;
  const unitPost: {
    change: PostChange | undefined;
    loaded: Record<string, unknown> | undefined;
  } = !ownClones[unitKey]
    ? { change: defs?.beforePost?.units[unitKey], loaded: gameUnits[unitKey] }
    : postSource && defs?.beforePost && gameUnits[postSource]
      ? {
          change: defs.beforePost.units[postSource],
          loaded: gameUnits[postSource],
        }
      : {
          change: ownClones[unitKey].beforePost,
          loaded: ownClones[unitKey].def,
        };
  const unitPostOf = (row: { path: string }): PostNote | undefined =>
    postNoteOf(unitPost.change, row.path, unitPost.loaded);
  const libraryPostOf = (
    key: string | undefined,
    row: { path: string },
  ): PostNote | undefined => {
    const weapon = key ? library[key] : undefined;
    if (!weapon) return undefined;
    const source = defs?.weaponDefs[weapon.source];
    return defs?.beforePost && source
      ? postNoteOf(defs.beforePost.weaponDefs[weapon.source], row.path, source)
      : postNoteOf(weapon.beforePost, row.path, weapon.def);
  };
  const owners = useMemo(
    () => (cloneSource ? [unitKey, cloneSource] : [unitKey]),
    [unitKey, cloneSource],
  );
  const slots = useMemo(
    () => weaponSlots(unit, weaponDefs, owners),
    [unit, weaponDefs, owners],
  );
  // The definitions the unit carries and no slot mounts (issue #2641), read
  // off the game's unit for what it carries and off the edited one for what
  // names each.
  const supporting = useMemo(
    () => supportingDefs(unit, edited, slots, owners, weaponDefs),
    [unit, edited, slots, owners, weaponDefs],
  );
  // The tab and the slot are in the URL, so a link can name them. A link from
  // the change ledger names a field instead (issue #2653), and a weapon field
  // is only drawn on the weapons tab, so that link opens it on the right slot,
  // or on the supporting definition it belongs to.
  const linkedSlot =
    fieldKey && isWeaponPath(fieldKey)
      ? slotOfPath(slots, fieldKey)
      : undefined;
  const linkedSupport =
    fieldKey && isWeaponPath(fieldKey) && !linkedSlot
      ? supportOfPath(supporting, fieldKey)
      : undefined;
  const tabParam = params.get("tab");
  // The unit's two death explosions (issue #2642), named in the URL the same
  // way a slot is.
  const explosions = useMemo(
    () => deathExplosions(unit, edited, weaponDefs, owners),
    [unit, edited, weaponDefs, owners],
  );
  const explosionParam = params.get("explosion") ?? "";
  // A tab click always writes "weapons", "explosions" or "fields" (issue
  // #3097), so it wins outright over whatever else is open. Only a
  // `tab`-less arrival, such as a link that only names a slot, a support
  // weapon or an explosion, falls back to inferring the tab from what that
  // link opened. Death explosions get their own tab rather than reopening
  // Weapons (issue #3105): they are not something the unit fires, and
  // sharing a selection with the weapon slots used to make picking one
  // quietly unselect the other.
  const tab: UnitTab =
    tabParam === "weapons" || tabParam === "explosions"
      ? tabParam
      : tabParam === null && (linkedSlot || linkedSupport)
        ? "weapons"
        : tabParam === null && explosionParam
          ? "explosions"
          : "fields";
  const slotParam = params.get("slot") ?? linkedSlot?.step;
  const supportParam =
    params.get("support") ?? (linkedSlot ? undefined : linkedSupport?.key);
  // A unit with nothing mounted opens on the first thing it carries.
  const support =
    supporting.find((s) => s.key === supportParam) ??
    (slots.length === 0 ? supporting[0] : undefined);
  const slot = slots.find((s) => s.step === slotParam) ?? slots[0];
  // Only while the explosions tab is open. `explosion` in the URL survives a
  // switch to another tab, on purpose, so coming back to Explosions restores
  // it (issue #3097's own restore-on-return behaviour), but that means it is
  // still there to read while Weapons is open, and this is the one thing
  // that decides which of the three `weaponView` below draws. Read it there
  // and a slot's own tab would show the death explosion's fields instead.
  // The explosions tab always has one on screen, the way the fields tab
  // always shows a field group: the named one, or the first when none is
  // named or the name does not resolve.
  const explosion =
    tab === "explosions"
      ? ((isDeathMount(explosionParam)
          ? explosions.find((e) => e.mount === explosionParam)
          : undefined) ?? explosions[0])
      : undefined;
  const explosionFires = explosion
    ? equippedKey(equipped, unitKey, explosion.mount)
    : undefined;
  const explosionShared =
    explosion?.definition.kind === "shared" && !explosion.follows
      ? explosion.definition.key
      : undefined;
  const explodingAs = useMemo(
    () =>
      explosionShared === undefined
        ? 0
        : unitsExplodingAs(gameUnits, weaponDefs, explosionShared),
    [explosionShared, gameUnits, weaponDefs],
  );
  const sharedName =
    slot?.definition.kind === "shared" ? slot.definition.key : undefined;
  const mountedBy = useMemo(
    () =>
      sharedName === undefined
        ? 0
        : unitsMounting(gameUnits, weaponDefs, sharedName),
    [sharedName, gameUnits, weaponDefs],
  );
  const unitName = nameOf(unitKey, unit);
  // The library weapon the slot on screen fires instead of the game's, when
  // the project equipped one (issue #2640).
  const firesKey = slot ? equippedKey(equipped, unitKey, slot.step) : undefined;
  const firesWeapon = firesKey ? library[firesKey] : undefined;
  const firesMounts = firesKey ? mountsOf(equipped, firesKey).length : 0;
  /**
   * What a copy of a death explosion is called (issue #2642): its own name
   * with `_copy` on the end, numbered past any name the library or the
   * unit's own definitions already use, since it goes into the unit's
   * `weapondefs` under that name.
   */
  const explosionCopyKey = (e: DeathExplosion) =>
    suggestWeaponKeyWhere(
      e.definition.kind === "own" ? e.definition.key : e.name,
      (key) =>
        Object.hasOwn(library, key) ||
        Object.keys(ownWeaponDefs(unit).defs).some(
          (k) => k.toLowerCase() === key,
        ),
    );
  const explosionFiresWeapon = explosionFires
    ? library[explosionFires]
    : undefined;
  const explosionMounts = explosionFires
    ? mountsOf(equipped, explosionFires).length
    : 0;
  const explosionKey = explosion ? explosionCopyKey(explosion) : "";
  const weaponView = useMemo(
    () =>
      explosion
        ? deathExplosionView(explosion, overrides, unitKey, view, unitName, {
            fires: explosionFiresWeapon
              ? { weapon: explosionFiresWeapon, mounts: explosionMounts }
              : undefined,
            usedBy: explodingAs,
            copyKey: explosionKey,
          })
        : support
          ? supportingView(
              support,
              overrides,
              unitKey,
              view,
              unitName,
              fieldKey,
            )
          : slot
            ? weaponSlotView(
                slot,
                overrides,
                unitKey,
                view,
                unitName,
                mountedBy,
                firesWeapon
                  ? { weapon: firesWeapon, mounts: firesMounts }
                  : undefined,
                fieldKey,
              )
            : null,
    [
      explosion,
      explosionFiresWeapon,
      explosionMounts,
      explodingAs,
      explosionKey,
      support,
      slot,
      overrides,
      unitKey,
      view,
      unitName,
      mountedBy,
      firesWeapon,
      firesMounts,
      fieldKey,
    ],
  );
  // References on this unit that name nothing (issue #2641): its own
  // definitions, and the library weapons its slots fire.
  const unitEquipped = equipped?.[unitKey];
  const refIssues = useMemo(
    () =>
      refProblems(
        edited,
        unitName,
        owners,
        weaponDefs,
        library,
        Object.values(unitEquipped ?? {}).flatMap((key) =>
          library[key] ? [library[key]] : [],
        ),
      ),
    [edited, unitName, owners, weaponDefs, library, unitEquipped],
  );

  // DPS, alpha damage and the rest of the numbers players argue about (issue
  // #2644), off the same resolved values everything else on the page reads:
  // a library weapon equipped into a slot stands in for the game's own
  // (issue #2640), and a definition the unit carries itself reads through
  // the project's overrides the same way a field row does. Shared with the
  // reference table (issue #3081) as `unitEffectiveWeapons`, so an equipped
  // weapon's numbers agree between the editor and the table.
  const derivedWeapons = useMemo(
    () =>
      unitEffectiveWeapons(edited, weaponDefs, owners, library, unitEquipped),
    [edited, weaponDefs, owners, library, unitEquipped],
  );
  const derived = useMemo(
    () => unitDerivedStats({ def: edited }, derivedWeapons),
    [edited, derivedWeapons],
  );

  // The same numbers, off the game's own unit rather than this project's edit
  // (issue #3114), so the strip can show what an edit changed. `unitEquipped`
  // is left unset: a project's own weapon-library equip is an edit in its own
  // right, not something the game had.
  const gameWeapons = useMemo(
    () => unitEffectiveWeapons(unit, weaponDefs, owners, library, undefined),
    [unit, weaponDefs, owners, library],
  );
  const gameDerived = useMemo(
    () => unitDerivedStats({ def: unit }, gameWeapons),
    [unit, gameWeapons],
  );

  // Which of the fields on screen the edit-in-place route could write into
  // the unit's own file (issue #2633), asked at edit time so a field it
  // cannot is read only before the user types into it rather than refused at
  // the write. Only on a game that route can write, and never for a unit the
  // project copied, which has no file of its own in the game to write into.
  const inPlaceDir =
    game &&
    isEditInPlaceEligible(game.primaryArchive.path) &&
    !ownClones[unitKey]
      ? game.primaryArchive.path
      : undefined;
  const inPlaceProbes = useMemo((): FieldProbe[] => {
    if (!inPlaceDir) return [];
    // The weapon slot on screen as well, whichever tab is showing, so moving
    // to the weapons tab finds its answers already there. A definition the
    // unit does not carry is left out: nothing on the page offers it.
    const groups = [
      ...fields.groups,
      ...(weaponView?.groups.filter((group) => !group.readOnly) ?? []),
    ];
    return groups.flatMap((group) =>
      group.sections.flatMap((section) =>
        section.rows
          .filter((row) => controlKind(row) !== "raw")
          .map((row) => ({ field: row.path, value: row.value ?? null })),
      ),
    );
  }, [inPlaceDir, fields, weaponView]);
  const inPlaceChecks = useInPlaceChecks(
    inPlaceDir,
    defs?.checksum,
    unitKey,
    inPlaceProbes,
    gameUnits[unitKey],
  );
  const mutatorOnly = project?.mutatorOnly;
  const inPlaceOf = (row: { path: string }): InPlaceField | undefined => {
    const check = inPlaceChecks.checks[row.path];
    const routed = isMutatorOnly(mutatorOnly, unitKey, row.path);
    if (!check || (!check.refusal && !routed)) return undefined;
    return {
      check,
      routed,
      onRoute: (on) => {
        // Sending a change somewhere is worth a project on `/workshop/new`
        // as much as the change itself is.
        const target =
          project ??
          startProject(defaultProjectName(gameName, projects), EMPTY_EDITS);
        routeThroughMutator(target.id, unitKey, row.path, on);
      },
    };
  };

  // Whether the copy on screen could be written into the game as a unit file
  // of its own (issue #3035), asked while it is being edited the same way a
  // game unit's fields are. Only a copy made from a unit in the game, under a
  // name the game did not use: one that replaces a game unit has no in-place
  // form to check, and the write already reports it under "still needs a
  // mutator" (`inplace.rs`). A unit built in the lego builder is not one of
  // the project's copies either, since `withLegoUnits` adds its definition to
  // the page's merged list and never to `edits.clones`. Its field changes are
  // ordinary overrides, and `prepare` in `inplace.rs` patches them into
  // `units/<unit>.lua` like any game unit's.
  const ownClone = ownClones[unitKey];
  const cloneInPlaceDir =
    game &&
    isEditInPlaceEligible(game.primaryArchive.path) &&
    ownClone?.source &&
    !ownClone.replacesGameUnit
      ? game.primaryArchive.path
      : undefined;
  const cloneSourceDef =
    ownClone?.source && gameUnits[ownClone.source]
      ? gameUnits[ownClone.source]
      : undefined;
  const cloneInPlaceCheck = useCloneInPlaceCheck(
    cloneInPlaceDir,
    defs?.checksum,
    ownClone,
    overrides[unitKey],
    menus[unitKey],
    cloneSourceDef,
  );
  const cloneRouted = isCloneMutatorOnly(project?.cloneMutatorOnly, unitKey);
  const onRouteClone = (on: boolean) => {
    const target =
      project ??
      startProject(defaultProjectName(gameName, projects), EMPTY_EDITS);
    routeCloneThroughMutator(target.id, unitKey, on);
  };

  // The row a link's field is drawn on, under the library weapon's own path
  // where the slot fires one. A tab somebody opened by hand is not a link.
  const landing =
    fieldKey && tabParam === null ? (
      <LandOnField path={weaponView?.linked ?? fieldKey} visit={location.key} />
    ) : null;

  // Cmd+K (Ctrl+K elsewhere), only while a project is open (issue #3118).
  // Nothing else in coilbox binds it, so this is a plain window listener
  // rather than something that has to defer to a focused control: even a
  // field's own input should still open the palette, the way it does in
  // every other command-palette app.
  useEffect(() => {
    if (!project) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || (!e.metaKey && !e.ctrlKey)) return;
      e.preventDefault();
      setPaletteOpen((current) => !current);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [project]);

  // What this game's units actually move on, so the class is picked out of a
  // list rather than spelled from memory against a file nobody has open (issue
  // #2651). Off the game's own table, never the one with our units in it: a
  // built unit has nothing to say about which classes exist.
  const moveClasses = useMemo(() => moveClassesOf(gameUnits), [gameUnits]);

  // The game's own armour classes, from `gamedata/armordefs.lua` (issue
  // #2645). Unlike a movement class this is never a key on the unit's own
  // definition, so it is read here rather than folded into `choices` below,
  // and moving a unit writes to its own store rather than to `overrides`.
  const armorDefs = useMemo(
    () => normaliseArmorDefs(defs?.armorDefs),
    [defs?.armorDefs],
  );
  const armorMoves = edits.armorClasses?.moves;
  const inheritedArmorClass = armorClassOf(armorDefs, undefined, unitKey);
  const currentArmorClass = armorClassOf(armorDefs, armorMoves, unitKey);
  const armorClassOptions = useMemo(
    () => armorClassesOf(armorDefs, armorMoves),
    [armorDefs, armorMoves],
  );
  const onChangeArmorClass = (className: string) =>
    commit((current) =>
      editSlot(current, "armorClasses", (ac) =>
        setArmorClass(ac, armorDefs, unitKey, className, inheritedArmorClass),
      ),
    );

  // A project's armour-class snapshot is only ever taken once, the moment it
  // moves its first unit, and the compiler never sees the game to check it
  // against (issue #3062). Left alone, a game update to `armordefs.lua`
  // silently reverts every unit the project never touched to whatever class
  // the game gave it back when the snapshot was taken. Refreshed on load, the
  // same one-step correction `migrateCloneText` and `adoptBeforePost` make
  // above, so opening the project against today's game keeps every untouched
  // unit following the live game. Gated on `defs` so this never runs against
  // the empty class table a page shows before the game's own read lands, which
  // would otherwise wipe a real snapshot out from under it.
  const pendingArmorRebase = useMemo(
    () => (defs ? rebaseArmorClasses(edits.armorClasses, armorDefs) : null),
    [defs, edits.armorClasses, armorDefs],
  );
  const rebaseArmorRef = useRef<() => void>(() => {});
  rebaseArmorRef.current = () => {
    commit((current) => {
      const rebased = rebaseArmorClasses(current.armorClasses, armorDefs);
      if (!rebased) return current;
      return editSlot(current, "armorClasses", () => rebased);
    });
  };
  useEffect(() => {
    if (pendingArmorRebase) rebaseArmorRef.current();
  }, [pendingArmorRebase]);

  // A weapon's damage table naming an armour class this game and this project
  // neither one has (issue #2645), across every definition the unit carries
  // itself and every library weapon its slots fire, the same scope `refIssues`
  // above checks references in. Each carries which definition it is about
  // (issue #3116), the same shape a `RefProblem` already carries, so the
  // weapons and death explosions tabs can mark the one slot or explosion a
  // problem belongs to rather than only listing it above them.
  const armorProblems = useMemo(() => {
    const known = armorClassOptions.map((c) => c.name);
    const asDef = (value: unknown): Record<string, unknown> | undefined =>
      value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : undefined;
    const own = ownWeaponDefs(edited).defs;
    const ownProblems = Object.entries(own).flatMap(([key, value]) => {
      const def = asDef(value);
      return def
        ? unknownDamageClasses(def, known, key).map((p) => ({
            ...p,
            holder: { kind: "own" as const, key },
          }))
        : [];
    });
    const firedProblems = Object.values(unitEquipped ?? {}).flatMap((key) => {
      const weapon = library[key];
      return weapon
        ? unknownDamageClasses(libraryWeaponDef(weapon), known, key).map(
            (p) => ({ ...p, holder: { kind: "library" as const, key } }),
          )
        : [];
    });
    return [...ownProblems, ...firedProblems];
  }, [edited, armorClassOptions, unitEquipped, library]);

  // The same check, project-wide rather than scoped to this unit, so the
  // checks drawer can list the finding without the unit ever being opened
  // (issue #3104).
  const projectArmorProblems = useMemo(
    () =>
      projectDamageClassProblems(
        overrides,
        ownClones,
        gameUnits,
        library,
        armorClassOptions.map((c) => c.name),
      ),
    [overrides, ownClones, gameUnits, library, armorClassOptions],
  );

  const choices = useMemo((): Record<string, FieldChoices> | undefined => {
    if (moveClasses.length === 0) return undefined;
    return {
      movementclass: {
        placeholder: t`Does not move`,
        unknownLabel: () => t`No unit in ${gameName} moves on this`,
        options: moveClasses.map((c) => ({
          value: c.name,
          label: c.name,
          description: plural(c.units, { one: "# unit", other: "# units" }),
        })),
      },
    };
  }, [moveClasses, gameName, t]);
  const warnings = useMemo(() => {
    const problem = moveClassProblem(edited);
    return problem ? { movementclass: problem } : undefined;
  }, [edited]);

  // What the game's own localisation files call its units, which for a game
  // like BAR is the only place a name or a description exists at all. One entry
  // per translation the game ships (issue #2672).
  const texts = useMemo(() => defs?.languageText ?? {}, [defs]);
  // Asked of the game's own units, never the table with our copies in it, for
  // the reason `textHome` gives. A copy is always its own definition's problem.
  const gameTextHome = useMemo(
    () => textHome(gameUnits, texts),
    [gameUnits, texts],
  );
  // The game's answer, for a unit we added as much as for one it shipped. A
  // copy used to be told its name was in its own definition, which is where the
  // engine reads one but not where Beyond All Reason does (issue #2673).
  const home = gameTextHome;
  // The languages on offer and the one on screen. Held here rather than in the
  // panel so that moving to another unit keeps the language you were working
  // in: translating a game is done a language at a time, not a unit at a time.
  const languages = useMemo(() => languageCodes(texts), [texts]);
  const [language, setLanguage] = useState(BASE_LANGUAGE);
  // A game with no translations, or one that has dropped the locale you were
  // in, answers in the base language rather than in a code it does not ship.
  const shownLanguage = languages.includes(language)
    ? language
    : baseLanguage(texts);
  const textRows = useMemo(
    () =>
      unitTextRows({
        unitKey,
        def: unit,
        home,
        texts,
        language: shownLanguage,
        overrides,
        edits: text,
      }),
    [unitKey, unit, home, texts, shownLanguage, overrides, text],
  );

  // A copy made before #2673 put its name in its own definition, which in a
  // game like Beyond All Reason is a key nothing reads. Saved projects hold
  // copies like that and nothing on this page looks wrong, because this page
  // reads the definition, so the move happens on the first render that knows
  // which home the game uses rather than waiting for the user to notice a name
  // that is only wrong in the game. `migrateCloneText` answers `null` once
  // there is nothing left to move, which is every render after the first, so
  // the effect settles rather than writing again.
  const pendingCloneText = useMemo(
    () => migrateCloneText(ownClones, text, home, texts),
    [ownClones, text, home, texts],
  );
  const migrateRef = useRef<() => void>(() => {});
  migrateRef.current = () => {
    commit((current) => {
      const moved = migrateCloneText(current.clones, current.text, home, texts);
      if (!moved) return current;
      const next = editSlot(current, "clones", () => moved.clones);
      return editSlot(next, "text", () => moved.text);
    });
  };
  useEffect(() => {
    if (pendingCloneText) migrateRef.current();
  }, [pendingCloneText]);

  // A copy saved before issue #3054 holds the values the game's post files
  // left, with nothing to say which. Compiled as they are, the game would
  // post-process it a second time. Its source still says, so each such copy
  // takes what still applies on the first render that has the game's read, and
  // `adoptBeforePost` answers `null` from then on, for the reason
  // `migrateCloneText` does above.
  const pendingBeforePost = useMemo(
    () =>
      adoptBeforePost(
        ownClones,
        edits.weapons,
        defs?.beforePost,
        gameUnits,
        weaponDefs,
      ),
    [ownClones, edits.weapons, defs, gameUnits, weaponDefs],
  );
  const adoptRef = useRef<() => void>(() => {});
  adoptRef.current = () => {
    commit((current) => {
      const adopted = adoptBeforePost(
        current.clones,
        current.weapons,
        defs?.beforePost,
        gameUnits,
        weaponDefs,
      );
      if (!adopted) return current;
      const next = editSlot(current, "clones", () => adopted.clones);
      return adopted.weapons === current.weapons
        ? next
        : editSlot(next, "weapons", () => adopted.weapons);
    });
  };
  useEffect(() => {
    if (pendingBeforePost) adoptRef.current();
  }, [pendingBeforePost]);

  /** Rename the unit, or rewrite its tooltip, wherever this game keeps them. */
  const commitText = (field: TextField, value: string) => {
    const row = textRows[field];
    // A def that hands its lookup to another unit has no keys of its own to
    // write, so the panel offers no box and nothing can arrive here.
    if (row.redirect !== undefined) return;
    if (row.path === undefined) {
      updateText((t) =>
        setUnitText(t, unitKey, shownLanguage, field, value, row.inherited),
      );
      return;
    }
    const path = row.path;
    // Emptying a box the game never filled is not an edit, it is the box going
    // back to how it was found. Every other case is `setOverride`'s to decide.
    if (value === "" && !row.present) {
      updateOverrides((o) => clearOverride(o, unitKey, path));
      return;
    }
    updateOverrides((o) =>
      setOverride(o, unitKey, path, value, row.inheritedValue),
    );
  };

  const resetText = (field: TextField) => {
    const path = textRows[field].path;
    if (path === undefined)
      updateText((t) => clearUnitText(t, unitKey, shownLanguage, field));
    else updateOverrides((o) => clearOverride(o, unitKey, path));
  };

  // What the build menu picker offers: the game's own dataset, with the
  // project's units in among it rather than in a list of their own, which is
  // what makes a copied unit addable at all (issue #1272 into #1274). A copy
  // standing in for a game unit takes that unit's entry, the same way it takes
  // its place in the def table.
  const pickerUnits = useMemo(() => {
    const byName = new Map(
      (dataset?.units ?? []).map((u) => [u.name.toLowerCase(), u]),
    );
    for (const clone of Object.values(clones)) {
      const borrowed = textRedirect(clone.def);
      byName.set(clone.key, {
        name: clone.key,
        fullName: unitDisplayName(
          clone.key,
          clone.def,
          undefined,
          borrowed === undefined ? undefined : byName.get(borrowed),
        ),
        buildOptions: buildOptionsOf(clone.def),
      });
    }
    return [...byName.values()];
  }, [dataset, clones]);

  // Every unit's build picture, in one read for the whole game (issue #2692).
  // Both lists on the page draw from it, and so does the build menu's add
  // picker, which used to mount the game's archives and decode the lot a second
  // time on its own the moment it was opened.
  //
  // Over the game's own units and never the table with our copies in it. The
  // read is cached on the id set it was asked for, so a list that grew by one
  // every time somebody copied a unit would send all 564 round again for the
  // sake of one name unitsync has never heard of.
  const picIds = useMemo(() => Object.keys(gameUnits), [gameUnits]);
  const buildpics = useUnitsyncUnitBuildpics(
    selected?.enginePath,
    selected?.rootPath,
    game?.primaryArchive.name,
    picIds,
  );
  // No pictures yet is not the same as no pictures: until the read lands a row
  // says nothing either way, rather than claiming the game ships none.
  const picsPending = !buildpics && picIds.length > 0;
  const picOf = useMemo(
    () => unitPicLookup({ buildpics, clones, units, overrides }),
    [buildpics, clones, units, overrides],
  );

  // Which side reaches each unit, which is the game's own answer and the only
  // thing that tells Beyond All Reason's four "Advanced Aircraft Plant" rows
  // apart. One walk for the page: the left-hand list names the side on the row,
  // and a builder's roster uses the same answer to mark a unit from another one.
  const {
    info: gameInfo,
    status: gameInfoStatus,
    reload: reloadGameInfo,
  } = useUnitsyncGameInfo(
    selected?.enginePath,
    selected?.rootPath,
    game?.primaryArchive.name,
  );

  // The edit-in-place route changes a unit's own file (issue #2635), and the
  // Rust side already bumps the game folder's own mtime so the worker's next
  // read is not served from its own cache (issue #2637). Every unitsync read
  // this page holds is still cached for the session on the frontend too, so
  // each one is dropped and asked for again rather than left to serve what it
  // read before the write.
  const refreshAfterInPlaceWrite = useCallback(() => {
    invalidateGameInfo(
      selected?.enginePath,
      selected?.rootPath,
      game?.primaryArchive.name,
    );
    invalidateUnitDataset(
      selected?.enginePath,
      selected?.rootPath,
      game?.primaryArchive.name,
    );
    reload();
    reloadGameInfo();
    reloadDataset();
  }, [
    selected?.enginePath,
    selected?.rootPath,
    game?.primaryArchive.name,
    reload,
    reloadGameInfo,
    reloadDataset,
  ]);

  /**
   * Follow an edit-in-place action in the project (issue #3023), then read
   * the game again if a file changed. A write moves the fields the game now
   * carries out of the override set, undo puts them back, and both, like
   * accept, let the project's checksum follow the game coilbox changed. See
   * `inPlaceProject.ts`. Moving fields is an undo step, as every other change
   * to the project is.
   */
  const onInPlaceDone = (done: InPlaceDone) => {
    if (project) {
      const changed = settleInPlaceAction(project.id, done, defs?.checksum);
      if (changed) history.push(project.id, changed.before);
    }
    if (done.changed) refreshAfterInPlaceWrite();
  };

  /**
   * Apply a regenerate (issue #3090): the drawer has already worked out which
   * overrides the new run writes and which of the project's own it keeps
   * because a person edited them by hand, so this is one write, and one undo
   * step, like `commit` gives every other change on this page.
   */
  const onRegenerate = (overrides: UnitOverrides, recipe: RandomModRecipe) => {
    if (!project) return;
    const changed = regenerateRandomMod(project.id, overrides, recipe);
    if (changed) history.push(project.id, changed.before);
  };

  const sides = useMemo(
    () => (gameInfo?.sides ?? []).filter((s) => !!s.startUnit),
    [gameInfo],
  );
  const forest = useMemo(
    () =>
      buildTechForest(
        pickerUnits,
        sides.map((s) => s.startUnit as string),
      ),
    [pickerUnits, sides],
  );
  const factionOf = useCallback(
    (key: string): string | undefined => {
      // A one-sided game answers nothing, because the same word on all 379 rows
      // tells nobody anything. Neither does a unit no side's build graph
      // reaches, which includes every unit copied or built here: the game has
      // no opinion about a unit it has never seen, and the row's own "added" or
      // "built" mark already says whose it is.
      if (sides.length < 2) return undefined;
      const root = forest.factionOf.get(key);
      if (root === undefined) return undefined;
      return (
        sides.find((s) => s.startUnit?.toLowerCase() === root)?.name ?? root
      );
    },
    [forest, sides],
  );

  const inheritedMenu = useMemo(() => buildOptionsOf(unit), [unit]);
  const menuOps = menus[unitKey];
  const currentMenu = useMemo(
    () => applyBuildMenu(inheritedMenu, menuOps ?? []),
    [inheritedMenu, menuOps],
  );

  // Whether the engine will let this unit build at all, which is not the same
  // question as whether it has a menu to draw (issue #2714). Read off the def
  // with the project's own edits on it, so switching the field back on in the
  // panel puts the warning away in the same render.
  const builderFlag = useMemo(
    () => builderFlagOf(resolvedDef(unit, overrides[unitKey])),
    [unit, overrides, unitKey],
  );
  // The def's own spelling of the key, so switching it on writes over the value
  // that is there rather than adding a second `builder` beside it. Lowercase
  // for anything out of `gamedata/defs.lua`, which lowercases every key, and
  // lowercase again for a def that has never mentioned it, which is the
  // registry's spelling and what the field row would write.
  const builderPath = useMemo(
    () =>
      Object.keys(unit ?? {}).find((key) => key.toLowerCase() === "builder") ??
      "builder",
    [unit],
  );

  /**
   * Which project the URL is for, ahead of the render that will say so.
   *
   * Copying a unit starts a project and then selects the copy, both in one
   * handler. The second write reads the location the handler started at, so
   * without this it would put the URL back on `/workshop/new` and lose the
   * project the first write had just made.
   */
  const pathRef = useRef(routeId);
  pathRef.current = routeId;

  // Replaces rather than pushes, so backing out of the page does not walk
  // through every unit that was looked at on the way.
  const select = (next: Record<string, string>) => {
    const merged = new URLSearchParams(params);
    // Once a project is open the game comes from the project, so carrying the
    // one the link arrived with would leave a parameter nothing reads.
    if (pathRef.current !== "new") merged.delete("game");
    for (const [key, value] of Object.entries(next)) {
      if (value) merged.set(key, value);
      else merged.delete(key);
    }
    navigate(`/workshop/${pathRef.current}?${merged}`, { replace: true });
  };

  /**
   * Record what the game checksums to for a project that has no answer yet,
   * which is one started from the list against a game nobody had read (issue
   * #2696). Once only, and never over an answer the project already has: see
   * `recordAuthoredChecksum`.
   *
   * Held in a ref so the effect fires on the read landing rather than on every
   * render the project list changes in, which while editing is all of them.
   */
  const checksumRef = useRef<(checksum: string) => void>(() => {});
  checksumRef.current = (checksum: string) => {
    if (!project) return;
    if (project.authoredChecksum === undefined)
      recordAuthoredChecksum(project.id, checksum);
    // The game as coilbox itself just wrote it, read for the first time.
    else adoptInPlaceChecksum(project.id, checksum);
  };
  useEffect(() => {
    if (defs?.checksum) checksumRef.current(defs.checksum);
  }, [defs?.checksum]);

  // The override set and the text set both count as changes, because to the
  // person who made them they are the same thing: an edit to a unit. Only where
  // it lands differs.
  const counts = editCounts(edits);
  const unitEdits =
    Object.keys(overrides[unitKey] ?? {}).length +
    unitTextCount(text, unitKey) +
    Object.keys(equipped[unitKey] ?? {}).length +
    // A rule whose result equals the game's value holds no override key, but
    // is still a change the author made (issue #3180).
    unitRulesWithoutNumber(edits, unitKey);
  // Only the ones copied here. A unit the lego builder exported is already a
  // file in the game folder, so counting it as a project edit would have the
  // project claim work the user never did, and go stale against the file the
  // moment it is edited by hand. `editCounts` reads the project's own stores,
  // so it never sees one.
  //
  // Counted apart from the stale ones beside them (issue #2680). A name a
  // rename left behind is a unit in the game and belongs in this line, but
  // calling it built would say the user meant to put it there.
  const origins = Object.values(built.builtBy);
  const builtCount = origins.filter((origin) => !origin.stale).length;
  const staleCount = origins.length - builtCount;
  const unitDisabled = isUnitDisabled(disabled, unitKey);
  const anythingChanged =
    counts.fields > 0 ||
    counts.added > 0 ||
    counts.menuOps > 0 ||
    counts.off > 0 ||
    counts.weapons > 0 ||
    counts.armorMoves > 0 ||
    counts.effects > 0 ||
    counts.collections > 0;
  const anythingToShow = anythingChanged || origins.length > 0;

  /**
   * Copy the selected unit, as the project has it, under a new name.
   *
   * Two stores in one commit, because in a game like Beyond All Reason the
   * copy's name is not part of its definition: `deriveClone` hands back the
   * definition and, separately, the words that belong in the localisation file
   * instead. One commit so undo takes the copy and its name away together.
   */
  const createClone = (key: string, displayName: string, replaces: boolean) => {
    if (!unit) return;
    const { clone: made, text: words } = deriveClone({
      key,
      source: unitKey,
      sourceDef: unit,
      patch: overrides[unitKey],
      displayName,
      replacesGameUnit: replaces,
      home,
      texts,
      sourceBeforePost: unitBeforePost,
    });
    commit((current) => {
      const next = editSlot(current, "clones", (c) => addClone(c, made));
      if (Object.keys(words).length === 0) return next;
      return editSlot(next, "text", (t) => ({ ...t, [key]: words }));
    });
    select({ unit: key });
  };

  /**
   * Take one of ours back out, edits and all: nothing else refers to it.
   *
   * Every store that names it in one commit, so one press of undo brings the
   * unit back with everything that was on it. Separate commits would have put the copy
   * back stripped of its own edits, which is the failure per-store undo stacks
   * would have made unavoidable (see `history.ts`).
   */
  const deleteClone = () => {
    commit((current) => {
      let next = editSlot(current, "clones", (c) => removeClone(c, unitKey));
      next = resetUnit(next, unitKey);
      next = editSlot(next, "equipped", (e) => unequipUnit(e, unitKey));
      next = editSlot(next, "text", (t) => clearUnitTexts(t, unitKey));
      // Left behind, these two would land on the game's own unit when the copy
      // stood in for one, or on a later copy given the same name (issue #6789).
      next = editSlot(next, "menus", (m) => clearBuildMenu(m, unitKey));
      next = editSlot(next, "armorClasses", (ac) =>
        setArmorClass(ac, armorDefs, unitKey, "", inheritedArmorClass),
      );
      // The mark goes with it. A unit that no longer exists cannot be switched
      // off, and an entry naming one is the empty-entry trap the other
      // stores prune for.
      return editSlot(next, "disabled", (d) =>
        setUnitDisabled(d, unitKey, false),
      );
    });
    select({ unit: "" });
  };

  /** Put the open project back one step, or forward one. */
  const undo = () => {
    if (!project) return;
    const previous = history.undo(project.id, edits);
    if (previous) setEdits(project.id, previous);
  };
  const redo = () => {
    if (!project) return;
    const next = history.redo(project.id, edits);
    if (next) setEdits(project.id, next);
  };

  /**
   * Put the project back to a checkpoint's edits, as one undo step (issue
   * #2657). Through `commit`, the same way every other change on this page
   * is recorded, so restoring is one press of undo away from being undone.
   * State outside `edits` - `writtenInPlace` and its neighbours - is left
   * exactly as it was, for the reason `checkpoints.ts` gives.
   */
  const restoreCheckpoint = (checkpointEdits: GameEdits) => {
    commit(() => checkpointEdits);
  };

  // Autosave a checkpoint on a timer, so a crash costs minutes rather than a
  // session (issue #2657). A ref rather than an effect dependency for the
  // current edits and project id: the interval must keep firing on its own
  // schedule while somebody types, not get pushed back to "five minutes from
  // the last keystroke" every time `edits` changes underneath it.
  const autosaveRef = useRef({
    projectId: "",
    edits,
    isEmpty: true,
    autosaveCheckpoint,
  });
  autosaveRef.current = {
    projectId: project?.id ?? "",
    edits,
    isEmpty: !project || isEmptyEdits(edits),
    autosaveCheckpoint,
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the project id alone, so the interval keeps its own schedule while `edits` changes underneath it, reading the ref for whatever is current when it fires rather than being torn down and rebuilt.
  useEffect(() => {
    if (!project) return;
    const timer = window.setInterval(() => {
      const current = autosaveRef.current;
      if (!current.projectId) return;
      current.autosaveCheckpoint(
        current.projectId,
        current.edits,
        current.isEmpty,
      );
    }, AUTOSAVE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [project?.id]);

  useUndoRedoKeys(undo, redo);

  /**
   * What a game update did to this project's edits (issue #1281).
   *
   * Only when the two checksums disagree, which `compatibilityState` is the
   * gate for. Past that gate it is arithmetic over `defs`, which the page is
   * already holding because it cannot draw its unit list without them, so this
   * costs no read and cannot make opening a project slower. A project whose
   * game has moved opens and edits exactly as it always did, and this only
   * changes what the page can tell you about it.
   *
   * `consumers` is the one part of the input not already sitting on the page
   * for this reason alone: it is the custom parameter scan issue #2661 fetches
   * for the field notes regardless, so a dead `customParams` key (issue
   * #2758) only fills in once that lands rather than this check waiting on a
   * read of its own.
   */
  const compatibility = useMemo(
    () =>
      project && defs
        ? // Through `adoptChecksum`, so the render in which the read of a
          // game coilbox just wrote lands does not flash that game up as
          // updated before the effect above records it (issue #3023).
          compatibilityState(
            adoptChecksum(project, defs.checksum).authoredChecksum,
            defs.checksum,
            {
              edits: project.edits,
              units: defs.units,
              weaponDefs: defs.weaponDefs,
              armorDefs,
              gameName: game?.name ?? project.gameName,
              // Already being fetched for issue #2661's field notes, so a dead
              // `customParams` key only ever fills in once that scan lands
              // rather than costing this check a read of its own.
              customParams: consumers,
            },
          )
        : null,
    [project, defs, armorDefs, game?.name, consumers],
  );
  const moved = compatibility?.kind === "moved" ? compatibility.report : null;

  // Changes that follow the game, worked out again against the game as it is
  // now (issue #3174), once a finished read of this project's own game is on
  // the page. One undo step, and what moved is listed in the checks.
  const followFindings = useFollowGame({
    project,
    units:
      defs && status === "ready" && defsFor === game?.primaryArchive.name
        ? defs.units
        : undefined,
    checksum: defs?.checksum,
    applyEdits,
    onStep: (id, before) => history.push(id, before),
  });
  const markedFindings = useMemo(
    () => [...(moved?.findings ?? []), ...followFindings],
    [moved, followFindings],
  );

  // Where a compatibility finding or an armour class problem names a unit or
  // one of its fields (issue #3116), so the unit list and the field list can
  // mark it without waiting for anybody to open the Checks page and read it
  // there. `projectArmorProblems` below is this same armour class check,
  // project-wide rather than scoped to this unit.
  const unitMarkers = useMemo(
    () => unitCheckMarkers(markedFindings, projectArmorProblems),
    [markedFindings, projectArmorProblems],
  );
  const fieldMarkers = useMemo(
    () => fieldCheckMarkers(markedFindings),
    [markedFindings],
  );
  const unitFieldMarkers = useMemo(
    () => fieldMarkersForUnit(fieldMarkers, unitKey),
    [fieldMarkers, unitKey],
  );

  // Whether this project is in a fit state to use (issue #2748), read
  // whichever section is open so the Checks entry in the section bar can say
  // so (issue #3111). Only against a game whose definitions could be read,
  // which is when the header used to show the checks button at all.
  const checkable = !!game && status !== "error";
  const checksInput: ChecksInput = {
    gameName: game?.name ?? gameName,
    gameArchives: game ? [game.primaryArchive, ...game.dependencyArchives] : [],
    enginePath: checkable ? selected?.enginePath : undefined,
    dataDir: checkable ? selected?.rootPath : undefined,
    diagnosticErrors: defs?.unitErrors ?? [],
    diagnosticsChecking: status !== "ready",
    routeOptions: gameInfo?.options,
    routesChecking: gameInfoStatus === "idle" || gameInfoStatus === "loading",
    project: checkable ? project : undefined,
    gameUnits,
    compatibility,
    followFindings,
    armorClassProblems: projectArmorProblems,
  };
  const checks = useProjectChecks(checksInput, section === "checks");

  // The change ledger, for the Changes section (issue #3112). Read only while
  // that section is open, the same way the Checks page's own copy is: nothing
  // else on the page depends on it, so there is no reason to trace every
  // edit's compiled destination on every keystroke nobody is reading the
  // result of.
  const changeLedger = useChangeLedger(project, section === "changes");

  // One way to change a field, whichever tab it is on. A weapon field is an
  // override like any other: its path already says whether it is written to
  // the slot or to the definition the unit carries (`weaponSlots.ts`).
  const changeField = (row: FieldRow, value: unknown) =>
    updateOverrides((o) =>
      setOverride(o, unitKey, row.path, value, row.inherited),
    );
  /** A field's rule, as the row shows it beside the number (issue #3174). */
  const relativeOf = (row: FieldRow) => {
    const rule = relativeRuleOf(edits.relative, unitKey, row.path);
    return rule && describeRelative(rule);
  };
  // Through `resetField` rather than `clearOverride`, so a change that
  // follows the game loses its rule too, including one whose number equals
  // the game's and so has no override key to clear (issue #3174).
  const resetField = (row: FieldRow) =>
    commit((current) => resetEditedField(current, unitKey, row.path));
  /**
   * The field row's toggle (issue #3175): make an existing change follow the
   * game, or take a rule off and keep its number fixed.
   */
  const toggleRelative = (row: FieldRow) => {
    if (relativeRuleOf(edits.relative, unitKey, row.path)) {
      commit((current) => makeFixed(current, unitKey, row.path));
      return;
    }
    const value = toNumber(row.value);
    const gameValue = toNumber(row.inherited);
    if (value === undefined || gameValue === undefined) return;
    commit((current) =>
      makeRelative(current, unitKey, row.path, value, gameValue),
    );
  };
  /**
   * What copying a slot's weapon into the library copies (issue #2640): the
   * definition as the page shows it, with the project's own changes to it,
   * under the name the game's weapon table gives it. `undefined` for a slot
   * naming a weapon nothing defines.
   */
  const slotCopy = (s: WeaponSlot) => definitionCopy(s.definition);
  /** The same for any definition a unit names, a death explosion's included
   *  (issue #2642). */
  const definitionCopy = (
    definition: SlotDefinition,
  ):
    | {
        source: string;
        def: Record<string, unknown>;
        beforePost: PostChange | undefined;
      }
    | undefined => {
    if (definition.kind === "missing") return undefined;
    if (definition.kind === "shared")
      return {
        source: definition.key,
        def: definition.def,
        beforePost: gameWeaponBeforePost(definition.key),
      };
    const resolved = readPath(
      resolvedDef(unit, overrides[unitKey]),
      definition.path,
    );
    return {
      source: `${cloneSource ?? unitKey}_${definition.key}`.toLowerCase(),
      def:
        resolved !== null && typeof resolved === "object"
          ? (resolved as Record<string, unknown>)
          : definition.def,
      beforePost:
        unitBeforePost &&
        copiedFrom(
          unitBeforePost,
          definition.path,
          Object.keys(overrides[unitKey] ?? {}),
        ),
    };
  };
  /** A weapon out of the game's shared table, to copy. */
  const sharedCopy = (name: string): CopySource | undefined =>
    sharedWeaponCopy(name, weaponDefs, gameWeaponBeforePost);
  /** What a reference on a weapon out of the game's shared table names, to
   *  copy along with it (issue #2641). */
  const gameChildOf = (ref: WeaponRef) => sharedCopy(ref.value.toLowerCase());
  /** What a reference on one of this unit's own weapons names, to copy along
   *  with it: one the unit carries, as the page has it, or one in the game's
   *  shared table. */
  const unitChildOf = (ref: WeaponRef): CopySource | undefined => {
    const own = ownWeaponDefs(edited).defs;
    const target = resolveRef(ref, { own, owners, shared: weaponDefs });
    if (target?.kind === "shared") return sharedCopy(target.key);
    if (target?.kind !== "own") return undefined;
    const path = `${ownWeaponDefs(unit).key}.${target.key}`;
    return {
      source: `${cloneSource ?? unitKey}_${target.key}`.toLowerCase(),
      def: own[target.key] as Record<string, unknown>,
      beforePost:
        unitBeforePost &&
        copiedFrom(unitBeforePost, path, Object.keys(overrides[unitKey] ?? {})),
    };
  };
  /** Copy a game weapon into the library with every weapon it names that the
   *  game can hand over (issue #2641), and fire it from a slot when one is
   *  given, as one undo step. `then` is a change to the copy made in the same
   *  step, which is how editing a shared death explosion copies it (issue
   *  #2642). */
  const addToLibrary = (
    key: string,
    from: CopySource,
    childOf: (ref: WeaponRef) => CopySource | undefined,
    into?: { unit: string; step: string },
    then?: (w: WeaponLibrary | undefined) => WeaponLibrary | undefined,
  ) => {
    const weapons = planLibraryCopy(
      key,
      from,
      library,
      childOf,
      suggestWeaponKeyWhere,
    ).map((p) =>
      copyGameWeapon(
        p.key,
        p.from.source,
        p.from.def,
        defs?.checksum,
        p.from.beforePost,
      ),
    );
    commit((current) => {
      const next = editSlot(current, "weapons", (w) => {
        const added = weapons.reduce(addLibraryWeapon, w);
        return then ? then(added) : added;
      });
      return into
        ? editSlot(next, "equipped", (e) =>
            equipWeapon(e, into.unit, into.step, key),
          )
        : next;
    });
  };
  /** Take a weapon out of the library and out of every slot that fires it. */
  const deleteLibraryWeapon = (key: string) =>
    commit((current) =>
      editSlot(
        editSlot(current, "weapons", (w) => removeLibraryWeapon(w, key)),
        "equipped",
        (e) => unequipEverywhere(e, key),
      ),
    );
  const changeLibraryField = (
    key: string | undefined,
    row: FieldRow,
    value: unknown,
  ) => {
    if (key)
      updateWeapons((w) =>
        setLibraryField(w, key, row.path, value, row.inherited),
      );
  };
  const resetLibraryField = (key: string | undefined, row: FieldRow) => {
    if (key) updateWeapons((w) => clearLibraryField(w, key, row.path));
  };
  const slotLibrary: SlotLibrary = {
    weapons: library,
    unitName,
    equippedIn: (step) => equippedKey(equipped, unitKey, step),
    copySourceOf: (s) => slotCopy(s)?.source,
    mounts: (key) => mountsOf(equipped, key).length,
    refusal: (key) => equipRefusal(unit, unitName, key, library),
    onCopy: (s, key) => {
      const from = slotCopy(s);
      if (from)
        addToLibrary(
          key,
          from,
          s.definition.kind === "own" ? unitChildOf : gameChildOf,
          { unit: unitKey, step: s.step },
        );
    },
    onEquip: (s, key) =>
      updateEquipped((e) => equipWeapon(e, unitKey, s.step, key)),
    onUnequip: (s) => updateEquipped((e) => unequipWeapon(e, unitKey, s.step)),
    onChange: changeLibraryField,
    onReset: resetLibraryField,
    postOf: libraryPostOf,
  };
  /**
   * The unit's death explosions (issue #2642). An edit to one the game
   * shares copies it into the library under the name the page offered, makes
   * the copy this unit's, and writes the edit to the copy, all as one undo
   * step. After that it is a library weapon like any other.
   */
  const explosionCopyFrom = (e: DeathExplosion) =>
    e.follows ? undefined : definitionCopy(e.definition);
  const copyExplosion = (
    e: DeathExplosion,
    key: string,
    then?: (w: WeaponLibrary | undefined) => WeaponLibrary | undefined,
  ) => {
    const from = explosionCopyFrom(e);
    if (!from) return;
    addToLibrary(
      key,
      from,
      e.definition.kind === "own" ? unitChildOf : gameChildOf,
      { unit: unitKey, step: e.mount },
      then,
    );
  };
  const explosionPanel: ExplosionPanel = {
    entries: explosions,
    selected: explosion?.mount,
    equippedIn: (mount) => equippedKey(equipped, unitKey, mount),
    editCount: (e) =>
      explosionEditCount(
        e,
        overrides,
        unitKey,
        equippedKey(equipped, unitKey, e.mount),
      ),
    copyKey: explosionCopyKey,
    onSelect: (mount) =>
      select({ tab: "explosions", explosion: mount, slot: "", support: "" }),
    onChange: (e, row, value) => {
      const fires = equippedKey(equipped, unitKey, e.mount);
      if (fires) return changeLibraryField(fires, row, value);
      if (e.definition.kind === "own") return changeField(row, value);
      if (e.definition.kind !== "shared" || e.follows) return;
      const key = explosionCopyKey(e);
      copyExplosion(e, key, (w) =>
        setLibraryField(w, key, row.path, value, row.inherited),
      );
    },
    onReset: (e, row) => {
      const fires = equippedKey(equipped, unitKey, e.mount);
      if (fires) resetLibraryField(fires, row);
      else if (e.definition.kind === "own") resetField(row);
    },
    postOf: (e, row) => {
      const fires = equippedKey(equipped, unitKey, e.mount);
      if (fires) return libraryPostOf(fires, row);
      if (e.definition.kind === "own") return unitPostOf(row);
      if (e.definition.kind !== "shared" || !defs?.beforePost) return undefined;
      return postNoteOf(
        defs.beforePost.weaponDefs[e.definition.key],
        row.path,
        e.definition.def,
      );
    },
    onCopy: (e, key) => copyExplosion(e, key),
    onEquip: (e, key) =>
      updateEquipped((eq) => equipWeapon(eq, unitKey, e.mount, key)),
    onPutBack: (e) =>
      updateEquipped((eq) => unequipWeapon(eq, unitKey, e.mount)),
  };
  /** A slot that fires a library weapon, as the drawer lists it. */
  const describeMount = (mount: WeaponMount) => {
    const def = units[mount.unit];
    const mountUnit = nameOf(mount.unit, def);
    if (isDeathMount(mount.step))
      return mount.step === "explodeas"
        ? t`${mountUnit}, death explosion`
        : t`${mountUnit}, self-destruct explosion`;
    const owners = [
      mount.unit,
      ...(clones[mount.unit]?.source
        ? [clones[mount.unit].source as string]
        : []),
    ];
    const number =
      weaponSlots(def, weaponDefs, owners).find((s) => s.step === mount.step)
        ?.number ?? Number(mount.step) + 1;
    return t`${mountUnit}, weapon ${number}`;
  };

  /** What the value under an edit is, for a unit whose definition is not the
   *  game's. */
  const inheritedLabel = clone
    ? clone.origin
      ? t`Exported value`
      : t`Copied value`
    : builtBy
      ? t`Value in the game`
      : undefined;
  /** What the count at the top of the open tab's list is counting. */
  const counted =
    tab === "weapons" || tab === "explosions"
      ? (weaponView ?? { shown: 0, hidden: 0 })
      : fields;

  const gameLabel = game?.name ?? "";
  const builtByName = builtBy?.projectName ?? "";
  const copySource = clone?.source ?? "";
  const inPlaceError = inPlaceChecks.error;
  const conflictNames = built.conflicts.join(", ");
  const conflictCount = built.conflicts.length;
  const movedCount = moved?.findings.length ?? 0;
  const movedListed = moved?.findings.slice(0, MOVED_LISTED) ?? [];
  const movedUnlisted = movedCount - movedListed.length;
  const checkpointCount = checkpoints.length;

  // `h-full` against the frame's own scroll container, so from `lg` up the two
  // panes each take the height that is left and scroll themselves rather than
  // the whole page scrolling as one. Below `lg` they stack and the frame
  // scrolls, which is why the height is not claimed there.
  return (
    <div className="flex flex-col gap-4 p-4 lg:h-full lg:min-h-0">
      <PageHeader
        // The way back to the list, as the small link every other detail page
        // in the app draws above its title. It was a Projects button down in
        // the body, which is the one place nothing else in coilbox puts one
        // (issue #2708).
        back={
          <Link
            to="/workshop"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline"
          >
            <ArrowLeft className="size-3.5" /> <Trans>Projects</Trans>
          </Link>
        }
        // A node rather than a string once a project is open, so rename sits
        // beside the name it acts on rather than as a full-sized button at
        // the far end of the toolbar (issue #2748). It reads as a detail of
        // the title rather than an item in the row of things you can do.
        title={
          project ? (
            <span className="inline-flex items-center gap-1.5">
              {project.name}
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-7 shrink-0 text-muted-foreground"
                onClick={() => setRenaming(true)}
                aria-label={t`Rename this project`}
                title={t`Rename this project, or change what it says it is for`}
              >
                <Pencil className="size-3.5" aria-hidden="true" />
              </Button>
            </span>
          ) : (
            t`Unit tweaks`
          )
        }
        // One short line naming which game is open, not the paragraph this
        // used to be (issue #3102). A returning user already knows what the
        // page does and does not need it repeated on every visit. The "only
        // changed fields are recorded" explanation still matters to a
        // first-time user, so it moved behind the help icon rather than off
        // the page.
        description={
          project ? (
            <span className="inline-flex items-center gap-1.5">
              {project.gameName}
              <RecordingExplainer />
            </span>
          ) : gameName ? (
            <span className="inline-flex items-center gap-1.5">
              <Trans>{gameName}. The first change starts a project.</Trans>
              <RecordingExplainer />
            </span>
          ) : (
            t`Change a unit's numbers. No project is open.`
          )
        }
        actions={
          <>
            {/* What is in the project, beside the buttons that step through it:
              a status rather than an action, and the thing undo acts on. First
              in a row pinned to the right, so its width changing as edits are
              made or undone moves nothing to the right of it (issue #2710). */}
            {anythingToShow && (
              <span className="text-xs text-muted-foreground">
                {[
                  anythingChanged && describeEdits(edits),
                  builtCount > 0 &&
                    plural(builtCount, {
                      one: "# built unit",
                      other: "# built units",
                    }),
                  staleCount > 0 && t`${staleCount} left behind by a rename`,
                ]
                  .filter(Boolean)
                  .join(", ")}
              </span>
            )}
            {/* One control with two directions rather than two buttons that
              happen to sit together. */}
            <ButtonGroup>
              <Button
                variant="outline"
                size="sm"
                disabled={!history.canUndo(projectId)}
                onClick={undo}
                aria-label={t`Undo`}
                title={t`Undo the last change`}
              >
                <Undo2 className="size-3.5" />
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={!history.canRedo(projectId)}
                onClick={redo}
                aria-label={t`Redo`}
                title={t`Redo the change you undid`}
              >
                <Redo2 className="size-3.5" />
              </Button>
              {/* Named, described snapshots of the whole project, restorable
                in one action (issue #2657). Needs a project to snapshot.
                Stays beside undo and redo rather than becoming a section
                (issue #3111), because like them it applies to every section.
                An icon rather than a labelled button, with the count as a
                badge, so it keeps the header to one row (issue #3100). */}
              {project && (
                <TooltipProvider delayDuration={150}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setCheckpointsOpen(true)}
                        aria-label={
                          checkpointCount > 0
                            ? t`Checkpoints, ${checkpointCount} saved`
                            : t`Checkpoints`
                        }
                        className="relative"
                      >
                        <History className="size-3.5" />
                        {checkpoints.length > 0 && (
                          <Badge
                            variant="secondary"
                            className="-right-1.5 -top-1.5 absolute h-4 min-w-4 justify-center px-1 text-[10px]"
                            aria-hidden="true"
                          >
                            {checkpoints.length}
                          </Badge>
                        )}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                      <Trans>
                        Named states of the project, to go back to in one action
                      </Trans>
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              )}
            </ButtonGroup>
            {/* Reopens the randomiser drawer against the recipe this project
              was made from, to change the seed or a rule and replay it
              (issue #3090). Only offered when there is a recipe to reopen: a
              project started any other way has nothing to regenerate. */}
            {project?.randomModRecipe && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setRegenerateOpen(true)}
                title={t`Reopen the seed and rules this project was made from, to change one and replay it`}
              >
                <Dice5 className="mr-1 size-3.5" />
                <Trans>Regenerate</Trans>
              </Button>
            )}
            {/* One button that plays the project on your own machine (issue
              #1278). The workshop stops being write only here: everything
              before this point edits a project, and this is the first thing
              that lets you find out whether the edits were right. */}
            {project && (
              <PlayLocallyButton
                project={project}
                unit={
                  unit
                    ? {
                        key: unitKey,
                        label: unitName,
                        inGame: unitKey in gameUnits && clone === undefined,
                      }
                    : undefined
                }
                requestOpen={testRequest}
              />
            )}
          </>
        }
      >
        {/* The project's sections (issue #3111), each a page, in place of
          the row of drawer buttons this header used to wrap onto two lines
          with. */}
        {(project || gameName) && (
          <ProjectSectionBar
            current={section}
            hrefOf={sectionHref}
            shown={(s) => s !== "package" || !!project}
            counts={{
              changes: counts.fields + counts.added,
              weapons: counts.weapons,
              collections: counts.collections,
            }}
            checks={checkable ? checks : undefined}
            tools={
              game &&
              defs && (
                <>
                  {/* The sortable table and comparison view over every unit
                    in the project, resolved through its own edits (issue
                    #1316). A page of its own. Needs a saved project:
                    `/workshop/new` has no id for the route to name and
                    nothing of its own to resolve yet. It is also where many
                    units are changed at once (issue #3113), which is what
                    the Batch edit drawer that used to sit here did. */}
                  {project && (
                    <Link
                      to={referencePath(project.id)}
                      className={buttonVariants({
                        variant: "ghost",
                        size: "sm",
                      })}
                      title={t`Every unit in this project, to compare side by side and change many at once`}
                    >
                      <Table2 className="mr-1 size-3.5" />
                      <Trans>Reference</Trans>
                    </Link>
                  )}
                </>
              )
            }
          />
        )}
      </PageHeader>

      {/* The list's own form, not a second one: the fields, the defaults and
        the one call that writes both are `ProjectDetailsDrawer`'s, so a rename
        here and a rename from a card cannot drift apart. */}
      {project && (
        <ProjectDetailsDrawer
          open={renaming}
          onOpenChange={setRenaming}
          project={project}
          games={pickableGames}
          scanning={scan.loading}
          existing={projects}
          onSubmit={(details) => {
            updateProjectDetails(project.id, details);
            setRenaming(false);
          }}
        />
      )}

      {project && (
        <CheckpointsDrawer
          open={checkpointsOpen}
          onOpenChange={setCheckpointsOpen}
          checkpoints={checkpoints}
          onSave={(name, description) =>
            saveCheckpoint(project.id, name, description, edits)
          }
          onRestore={(checkpoint) => {
            restoreCheckpoint(checkpoint.edits);
            // So the field the restore changed is back on screen straight
            // away, the same way picking a checkpoint is meant to feel: one
            // action, not a restore followed by a second click to see it.
            setCheckpointsOpen(false);
          }}
          onRename={(id, name, description) =>
            renameCheckpoint(project.id, id, { name, description })
          }
          onDelete={(id) => removeCheckpoint(project.id, id)}
        />
      )}

      {project?.randomModRecipe && (
        <RegenerateRandomModDrawer
          open={regenerateOpen}
          onOpenChange={setRegenerateOpen}
          project={project}
          games={pickableGames}
          projects={projects}
          enginePath={selected?.enginePath}
          dataDir={selected?.rootPath}
          onRegenerate={onRegenerate}
        />
      )}

      {/* Cmd+K, jumping to a unit, a field, a section or an action (issue
        #3118). Needs a saved project: `projectPath` and `sectionPath` both
        need an id to link into, which `/workshop/new` has not made yet.
        Mounted only while open, rather than always mounted with `open={false}`:
        `CommandDialog`'s own accessible title sits outside the part Radix
        gates on `open`, so an always-mounted palette would leave a second,
        screen-reader-only heading on every page a project is open on. */}
      {project && paletteOpen && (
        <CommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          projectId={project.id}
          units={units}
          overrides={overrides}
          weaponDefs={weaponDefs}
          library={library}
          equipped={equipped}
          clones={clones}
          nameOf={nameOf}
          currentUnitKey={unitKey}
          onRequestTest={() => {
            setPaletteOpen(false);
            setTestRequest(Date.now());
          }}
        />
      )}

      {/* The game has been updated and it broke something the project names
        (issue #1281). Only then: this used to fire on any checksum change and
        say the edits "may" have moved, which after a routine game update is a
        banner that never goes away and never tells you anything. Now the
        comparison has actually been run, so the page either has something to
        say or says nothing. The findings and the offers are in Checks, because
        a list with a button per row does not belong in a banner. */}
      {moved && moved.findings.length > 0 && (
        <Alert variant={moved.broken > 0 ? "destructive" : "default"}>
          <AlertTitle>
            {plural(movedCount, {
              one: `One edit no longer fits ${gameLabel}`,
              other: `# edits no longer fit ${gameLabel}`,
            })}
          </AlertTitle>
          <AlertDescription>
            <p>
              <Trans>
                {gameLabel} has been updated since this project was written.
                Open{" "}
                <Link to={sectionHref("checks")} className="underline">
                  Checks
                </Link>{" "}
                to read what changed underneath it and what can be done about
                each one.
              </Trans>
            </p>
            <ul className="mt-2 list-disc pl-5">
              {movedListed.map((finding) => (
                <li key={finding.id}>{finding.detail}</li>
              ))}
            </ul>
            {movedUnlisted > 0 && (
              <p className="mt-1">
                {plural(movedUnlisted, {
                  one: "One more is in Checks.",
                  other: "# more are in Checks.",
                })}
              </p>
            )}
          </AlertDescription>
        </Alert>
      )}

      {built.conflicts.length > 0 && (
        <Alert variant="destructive">
          <AlertTitle>
            {plural(conflictCount, {
              one: "# built unit is not shown",
              other: "# built units are not shown",
            })}
          </AlertTitle>
          <AlertDescription>
            <Trans>
              {conflictNames} exported into {gameLabel} under a name another
              unit here already uses. Rename the unit in the builder and export
              again, or take the other one out.
            </Trans>
          </AlertDescription>
        </Alert>
      )}

      {scan.error && !scan.data && missing && (
        <Alert variant="destructive">
          <AlertDescription className="break-words">
            {scan.error}
          </AlertDescription>
        </Alert>
      )}

      {missing ? (
        // A link to a project that has been deleted, or one from a machine that
        // never had it. Nothing is started in its place: the edits it named are
        // gone, and an empty project under the same link would say they were not.
        <EmptyState
          label={t`That project is not on this machine. Pick one under Unit tweaks.`}
        />
      ) : section === "package" && project ? (
        // Ahead of the game's own read, the way the Package button used to
        // be: a project whose game is not installed here can still be
        // packaged, and one whose game is still being read need not wait.
        <div className={SECTION_BODY}>
          <PackagePanel
            project={project}
            units={units}
            onPackaged={(version) => recordPackagedVersion(project.id, version)}
            routeOptions={gameInfo?.options}
            weaponDefs={weaponDefs}
            library={library}
            equipped={equipped}
            clones={clones}
          />
        </div>
      ) : !game ? (
        <GameMissingState
          initFailure={scan.error}
          label={
            scan.loading
              ? t`Scanning for installed games…`
              : games.length === 0
                ? t`No games are installed. Add one from the Library.`
                : gameName
                  ? // An imported project naming a game this machine has not
                    // got. Its edits are safe, there is just nothing to apply
                    // them against until the game is installed.
                    t`${gameName} is not installed here, so there are no units to show. The project's edits are kept.`
                  : t`Start a project under Unit tweaks to edit a game's units.`
          }
        />
      ) : status === "error" ? (
        <Alert
          variant="destructive"
          className="flex items-center justify-between gap-3"
        >
          <span className="break-words">
            {error ?? t`This game's unit definitions could not be read.`}
          </span>
          <Button variant="outline" size="sm" onClick={reload}>
            <Trans>Retry</Trans>
          </Button>
        </Alert>
      ) : status !== "ready" || !defs ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">
            <Trans>
              Reading every unit definition in {gameLabel}. This mounts the
              game's archives and can take a while the first time.
            </Trans>
          </p>
          <SkeletonList />
        </div>
      ) : section === "weapons" ? (
        <div className={SECTION_BODY}>
          <WeaponLibraryPanel
            gameName={game.name}
            gameWeapons={weaponDefs}
            library={library}
            equipped={equipped}
            consumers={consumers}
            describeMount={describeMount}
            onAdd={(key, source) => {
              const from = sharedCopy(source);
              if (from) addToLibrary(key, from, gameChildOf);
            }}
            onDelete={deleteLibraryWeapon}
            onChange={changeLibraryField}
            onReset={resetLibraryField}
            postOf={libraryPostOf}
            // Back to Units, on the slot or death explosion that fires it.
            onOpenMount={(mount) =>
              select(
                isDeathMount(mount.step)
                  ? {
                      unit: mount.unit,
                      tab: "explosions",
                      explosion: mount.step,
                      slot: "",
                      support: "",
                    }
                  : {
                      unit: mount.unit,
                      tab: "weapons",
                      slot: mount.step,
                      support: "",
                      explosion: "",
                    },
              )
            }
          />
        </div>
      ) : section === "collections" ? (
        <div className={SECTION_BODY}>
          <CollectionsPanel
            collections={collections}
            units={units}
            overrides={overrides}
            nameOf={nameOf}
            weaponDefs={weaponDefs}
            library={library}
            equipped={equipped}
            clones={clones}
            onCreate={(name, parentId) =>
              updateCollections(
                (c) =>
                  createCollection(c ?? NO_COLLECTIONS, name, parentId)
                    .collections,
              )
            }
            onRename={(id, name) =>
              updateCollections((c) =>
                renameCollection(c ?? NO_COLLECTIONS, id, name),
              )
            }
            onDelete={(id) => {
              updateCollections((c) =>
                removeCollection(c ?? NO_COLLECTIONS, id),
              );
              if (activeCollectionId === id) setActiveCollectionId(undefined);
            }}
            onSetParent={(id, parentId) =>
              updateCollections((c) =>
                setCollectionParent(c ?? NO_COLLECTIONS, id, parentId),
              )
            }
            onToggleMember={(id, unit, member) =>
              updateCollections((c) =>
                setCollectionMembership(c ?? NO_COLLECTIONS, id, unit, member),
              )
            }
            onSetRule={(id, rule) =>
              updateCollections((c) =>
                setCollectionRule(c ?? NO_COLLECTIONS, id, rule),
              )
            }
            otherProjects={otherProjectCollections}
            onImport={importCollectionFromProject}
          />
        </div>
      ) : section === "changes" ? (
        <div className={SECTION_BODY}>
          <ChangesPanel
            projectId={project?.id}
            ledger={changeLedger.ledger}
            loading={changeLedger.loading}
            error={changeLedger.error}
            gameUnits={gameUnits}
            units={units}
            clones={ownClones}
            overrides={overrides}
            nameOf={nameOf}
            picOf={picOf}
            picsPending={picsPending}
            factionOf={factionOf}
            weaponDefs={weaponDefs}
            library={library}
            equipped={equipped}
            relative={edits.relative}
            onRevertField={(unit, path) =>
              commit((current) => resetEditedField(current, unit, path))
            }
          />
        </div>
      ) : section === "checks" ? (
        <div className={SECTION_BODY}>
          <ChecksPanel
            input={checksInput}
            checks={checks}
            // Through `commit`, so taking a dead reference out is one undo
            // step like every other edit on this page. Nothing here is
            // irreversible, which is what makes an offer safe to press.
            onApplyFix={(finding) => commit(finding.fix?.apply ?? ((e) => e))}
            onInPlaceWrite={onInPlaceDone}
          />
        </div>
      ) : (
        <div className="grid gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[18rem_minmax(0,1fr)]">
          <div className="flex min-h-0 flex-col gap-2 lg:h-full">
            {Object.keys(collections).length > 0 && (
              <OptionSelect
                value={
                  activeCollectionId && collections[activeCollectionId]
                    ? activeCollectionId
                    : ""
                }
                onValueChange={(v) => setActiveCollectionId(v || undefined)}
                options={[
                  { value: "", label: t`All units` },
                  ...collectionTree(collections).map((n) => ({
                    value: n.collection.id,
                    label: `${"— ".repeat(n.depth)}${n.collection.name}`,
                  })),
                ]}
                size="sm"
                ariaLabel={t`Filter the unit list to a collection`}
              />
            )}
            <UnitList
              units={units}
              selected={unitKey}
              overrides={overrides}
              text={text}
              clones={clones}
              builtBy={built.builtBy}
              menus={menus}
              disabled={disabled}
              nameOf={nameOf}
              picOf={picOf}
              picsPending={picsPending}
              factionOf={factionOf}
              weaponDefs={weaponDefs}
              library={library}
              equipped={equipped}
              armorMoves={armorMoves}
              relative={edits.relative}
              restrictTo={
                activeCollectionId && collections[activeCollectionId]
                  ? collectionUnits(collections, activeCollectionId, {
                      units,
                      overrides,
                      weapons: { weaponDefs, library, equipped, clones },
                    })
                  : undefined
              }
              markerOf={(key) => unitMarkers.get(key.toLowerCase())}
              onSelect={(key) => select({ unit: key })}
            />
          </div>

          {!unit ? (
            <EmptyState label={t`Pick a unit to see its fields.`} />
          ) : (
            <Tabs
              value={tab}
              // Always writes the tab explicitly (issue #3097), so clicking
              // Fields wins outright over a death explosion, a weapon slot or
              // a support weapon still named in the URL, rather than clearing
              // `tab` and leaving those to reopen the weapons tab.
              onValueChange={(next) => select({ tab: next })}
              className="flex min-w-0 flex-col gap-3 lg:min-h-0"
            >
              {/* Who the unit is on the left, everything that acts on it on the
                right, and what is worth saying about it underneath.

                One row for the controls or, once they no longer fit beside the
                name, one row under it: `shrink-0` keeps them together so they
                drop as a block rather than half of them wrapping, and their own
                `flex-wrap` is the last resort at a width where a single line
                would run off the edge. Which of those happens depends on the
                window and on the unit's name, never on the state of a control.

                Nothing that changes when a control is pressed is inside this
                row (issue #2710). The note a disabled unit gets used to sit
                under the unit's key, in the left half, where it widened that
                half and wrapped the controls beside it onto their own line, so
                the switch that had just been pressed was somewhere else. It is
                below the whole row now. The three controls that come and go
                are first, so a copy taking the details link away and putting
                the delete button there moves nothing that was pressed.

                The Relevant/All toggle and the field count used to sit here
                too, but they describe the list on whichever tab is open, not
                the unit, so each tab now draws its own at the top of its own
                list (issue #3103). */}
              <div className="flex flex-col gap-2 lg:shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    {/* The same picture the row in the list beside it draws, off
                      the same whole-game read (issue #2692). The two halves of
                      the screen used to disagree: every row had a picture and
                      the heading for the row you had picked had none. Bigger
                      than the list's own, and bigger than it was, because it
                      stands against a name, a key and a row of controls. */}
                    <UnitIcon
                      display={picOf(unitKey)}
                      pending={picsPending}
                      size="xl"
                    />
                    <div className="flex flex-col">
                      <h2 className="text-base font-semibold">
                        {nameOf(unitKey, unit)}
                      </h2>
                      <span className="font-mono text-xs text-muted-foreground">
                        {unitKey}
                      </span>
                    </div>
                  </div>

                  <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">
                    {/* A copy the project added has no entry of its own in the
                        game's real unit dataset, so there is nothing for this
                        to open there (issue #2652). Every game unit, including
                        one a clone replaces, still has one. */}
                    {!clone && (
                      <Link
                        to={`/library/games/${encodeURIComponent(game.name)}/units/${encodeURIComponent(unitKey)}`}
                        className={cn(
                          buttonVariants({ variant: "outline", size: "sm" }),
                        )}
                      >
                        <Trans>View unit details</Trans>
                      </Link>
                    )}
                    {/* Only a unit copied here. Taking a built one out would
                      have to delete a file in the game folder, which is the
                      builder's export to undo and not this page's. */}
                    {clone && !clone.origin && (
                      <DeleteCloneButton
                        name={nameOf(unitKey, unit)}
                        edits={unitEdits}
                        onDelete={deleteClone}
                      />
                    )}
                    {unitEdits > 0 && (
                      <Button
                        variant="outline"
                        size="sm"
                        // One commit over both stores, so undoing a reset brings
                        // back every edit it cleared rather than half of them.
                        onClick={() =>
                          commit((current) =>
                            editSlot(
                              editSlot(
                                resetUnit(current, unitKey),
                                "text",
                                (t) => clearUnitTexts(t, unitKey),
                              ),
                              "equipped",
                              (e) => unequipUnit(e, unitKey),
                            ),
                          )
                        }
                      >
                        <RotateCcw className="size-3.5" />
                        {plural(unitEdits, {
                          one: "Reset # change",
                          other: "Reset # changes",
                        })}
                      </Button>
                    )}
                    <DisableUnitSwitch
                      unitKey={unitKey}
                      unitName={nameOf(unitKey, unit)}
                      disabled={unitDisabled}
                      onChange={(off) =>
                        updateDisabled((d) => setUnitDisabled(d, unitKey, off))
                      }
                    />
                    <CloneUnitButton
                      sourceKey={unitKey}
                      sourceName={nameOf(unitKey, unit)}
                      gameUnits={gameUnits}
                      clones={clones}
                      nameOf={nameOf}
                      onCreate={createClone}
                    />
                  </div>
                </div>

                {/* The unit's own fields, its weapons (issue #2639), or its
                  death explosions (issue #3105). Which of a unit's fields the
                  Relevant/All toggle picks used to show here too, but it
                  describes only the list under the tab that is open, so it
                  now sits at the top of each tab's own list instead (issue
                  #3103). */}
                <TabsList aria-label={t`Which part of the unit to edit`}>
                  <TabsTrigger value="fields">
                    <Trans>Fields</Trans>
                  </TabsTrigger>
                  <TabsTrigger value="weapons">
                    <Trans>Weapons</Trans>
                    <span className="text-xs text-muted-foreground">
                      {slots.length}
                    </span>
                  </TabsTrigger>
                  <TabsTrigger value="explosions">
                    <Trans>Explosions</Trans>
                    <span className="text-xs text-muted-foreground">
                      {explosions.length}
                    </span>
                  </TabsTrigger>
                </TabsList>

                {/* What is true of this unit: where it came from, and whether
                  it is switched off. The width cap is for reading length now,
                  not for holding a row together. */}
                {builtBy ? (
                  builtBy.stale ? (
                    <p className="max-w-prose text-xs text-destructive">
                      <Trans>
                        Left behind when {builtByName} was renamed. Its files
                        are still in {gameLabel}, so the game has this unit and
                        the renamed one. The unit builder's export drawer clears
                        them.
                      </Trans>
                    </p>
                  ) : (
                    <p className="max-w-prose text-xs text-muted-foreground">
                      {clone
                        ? t`Built in the unit builder as ${builtByName} and exported into ${gameLabel}. Not in this game's definitions yet, so this is what the export wrote.`
                        : t`Built in the unit builder as ${builtByName} and exported into ${gameLabel}`}
                    </p>
                  )
                ) : (
                  clone && (
                    <p className="max-w-prose text-xs text-muted-foreground">
                      {clone.replacesGameUnit
                        ? t`Yours, copied from ${copySource}, in place of the game's own`
                        : t`Yours, copied from ${copySource}`}
                    </p>
                  )
                )}
                {unitDisabled && (
                  <p className="max-w-prose text-xs text-muted-foreground">
                    <Trans>
                      Disabled: it comes off every build menu when this is
                      compiled. The definition is kept, so switching it back on
                      restores it.
                    </Trans>
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-1">
                {/* DPS, alpha damage and the rest of the numbers players
                  argue about (issue #2644), recomputed as the project's
                  overrides change. Nothing is drawn for a figure
                  `derivedStats.ts` could not compute honestly. Scrolls away
                  with the fields below it, unlike the name, picture and tabs
                  above, so the field list keeps the height (issue #3099). */}
                <DerivedStatsStrip stats={derived} gameStats={gameDerived} />
                {inPlaceChecks.error && (
                  <p className="text-xs text-destructive">
                    <Trans>
                      Coilbox could not check which fields can be written into
                      the game's own files: {inPlaceError}
                    </Trans>
                  </p>
                )}
                {cloneInPlaceDir && (
                  <CloneInPlaceNotice
                    unitName={nameOf(unitKey, unit)}
                    unwritable={cloneInPlaceCheck.check?.unwritable ?? null}
                    checking={
                      !cloneInPlaceCheck.check && !cloneInPlaceCheck.error
                    }
                    error={cloneInPlaceCheck.error}
                    routed={cloneRouted}
                    onRoute={onRouteClone}
                  />
                )}
                <TabsContent
                  value="weapons"
                  className="flex flex-none flex-col gap-3"
                >
                  <FieldViewBar
                    view={view}
                    onViewChange={setView}
                    counted={counted}
                  />
                  <WeaponSlotsPanel
                    slots={slots}
                    selected={slot}
                    view={weaponView}
                    overrides={overrides}
                    unitKey={unitKey}
                    consumers={consumers}
                    assets={assets}
                    inheritedLabel={inheritedLabel}
                    inPlace={inPlaceDir ? inPlaceOf : undefined}
                    post={unitPostOf}
                    relative={relativeOf}
                    onSelect={(step) =>
                      select({
                        tab: "weapons",
                        slot: step,
                        support: "",
                        explosion: "",
                      })
                    }
                    onChange={changeField}
                    onReset={resetField}
                    onToggleRelative={toggleRelative}
                    library={slotLibrary}
                    supporting={supporting}
                    selectedSupport={support?.key}
                    onSelectSupport={(key) =>
                      select({
                        tab: "weapons",
                        support: key,
                        slot: "",
                        explosion: "",
                      })
                    }
                    problems={[...refIssues, ...armorProblems]}
                    cegLibrary={{
                      generators: edits.explosionGenerators ?? {},
                      onChange: (next) =>
                        commit((current) =>
                          editSlot(current, "explosionGenerators", () => next),
                        ),
                    }}
                  />
                  {landing}
                </TabsContent>
                <TabsContent
                  value="explosions"
                  className="flex flex-none flex-col gap-3"
                >
                  <FieldViewBar
                    view={view}
                    onViewChange={setView}
                    counted={counted}
                  />
                  <DeathExplosionsPanel
                    view={weaponView}
                    consumers={consumers}
                    assets={assets}
                    inheritedLabel={inheritedLabel}
                    inPlace={inPlaceDir ? inPlaceOf : undefined}
                    library={slotLibrary}
                    explosions={explosionPanel}
                    problems={[...refIssues, ...armorProblems]}
                    cegLibrary={{
                      generators: edits.explosionGenerators ?? {},
                      onChange: (next) =>
                        commit((current) =>
                          editSlot(current, "explosionGenerators", () => next),
                        ),
                    }}
                  />
                </TabsContent>
                <TabsContent
                  value="fields"
                  className="flex flex-none flex-col gap-3"
                >
                  <FieldViewBar
                    view={view}
                    onViewChange={setView}
                    counted={counted}
                  />
                  <ArmorClassPanel
                    unitName={nameOf(unitKey, unit)}
                    current={currentArmorClass}
                    inherited={inheritedArmorClass}
                    options={armorClassOptions}
                    onChange={onChangeArmorClass}
                  />
                  <UnitTextPanel
                    rows={textRows}
                    home={home}
                    isClone={clone !== undefined}
                    languages={languages}
                    language={shownLanguage}
                    onLanguage={setLanguage}
                    onChange={commitText}
                    onReset={resetText}
                  />
                  {isBuilder(unit) && (
                    <BuildMenuPanel
                      builderKey={unitKey}
                      builderName={nameOf(unitKey, unit)}
                      builderFlag={builderFlag}
                      inherited={inheritedMenu}
                      menu={currentMenu}
                      edited={(menuOps?.length ?? 0) > 0}
                      units={pickerUnits}
                      clones={clones}
                      disabled={disabled}
                      nameOf={(key) => nameOf(key, units[key])}
                      picOf={picOf}
                      picsPending={picsPending}
                      buildpics={buildpics}
                      factionOf={factionOf}
                      gameName={game.name}
                      gameArchive={game.primaryArchive.name}
                      enginePath={selected?.enginePath}
                      dataDir={selected?.rootPath}
                      onAdd={(target) =>
                        updateMenus((m) =>
                          addToBuildMenu(m, unitKey, target, inheritedMenu),
                        )
                      }
                      onRemove={(target) =>
                        updateMenus((m) =>
                          removeFromBuildMenu(
                            m,
                            unitKey,
                            target,
                            inheritedMenu,
                          ),
                        )
                      }
                      onMoveBefore={(target, before) =>
                        updateMenus((m) =>
                          moveBeforeInBuildMenu(
                            m,
                            unitKey,
                            target,
                            before,
                            inheritedMenu,
                          ),
                        )
                      }
                      // The one edit on this panel that touches the unit's own
                      // definition, and it goes through the same `setOverride`
                      // every field row uses, so it counts and undoes as a field
                      // change rather than as a menu edit.
                      onEnableBuilder={() =>
                        updateOverrides((o) =>
                          setOverride(
                            o,
                            unitKey,
                            builderPath,
                            true,
                            unit?.[builderPath],
                          ),
                        )
                      }
                      onReset={() =>
                        updateMenus((m) => clearBuildMenu(m, unitKey))
                      }
                    />
                  )}
                  <UnitFieldGroups
                    view={fields}
                    inPlace={inPlaceDir ? inPlaceOf : undefined}
                    consumers={consumers}
                    assets={assets}
                    choices={choices}
                    warnings={warnings}
                    checkMarkers={unitFieldMarkers}
                    builderMark={builderMarkOf}
                    inheritedLabel={inheritedLabel}
                    post={unitPostOf}
                    relative={relativeOf}
                    onChange={changeField}
                    onReset={resetField}
                    onToggleRelative={toggleRelative}
                  />
                  {landing}
                </TabsContent>
              </div>
            </Tabs>
          )}
        </div>
      )}
    </div>
  );
}
