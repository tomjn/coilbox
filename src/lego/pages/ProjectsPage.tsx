import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { ask } from "@tauri-apps/plugin-dialog";
import {
  Blocks,
  ChevronDown,
  ChevronRight,
  Dices,
  FileUp,
  GitFork,
  ImageOff,
  Package,
  Pencil,
  Rows3,
  Search,
  Trash2,
  VectorPolygon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { PageHeader } from "@/components/PageHeader";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { describeError } from "@/i18n/uiError";
import { legoThumbUrl } from "../../lib/assetUrl";
import { atlasName } from "../atlasName";
import { BODY_PLANS, type BodyPlan, projectFromPlan } from "../bodyPlans";
import type { RoleFindings } from "../inferRoles";
import { type LegoProject, newProject, type SkeletonTarget } from "../model";
import {
  type LegoLibraries,
  libraryName,
  libraryOf,
  loadLibraries,
} from "../pack";
import {
  carryFoldedKeys,
  filterGrouped,
  groupProjects,
  type LegoGameGroup,
} from "../projectGroups";
import { validateProjectName } from "../projectNames";
import {
  deleteProject,
  documentBeingSaved,
  saveProject,
  saveThumbnailPng,
  useLegoProjects,
} from "../projects";
import { projectFromTarget } from "../skeletonSize";
import { gameRecordFor } from "../unitGame";
import { GameModelDrawer } from "./components/GameModelDrawer";
import { GenerateDrawer } from "./components/GenerateDrawer";
import { ImportDrawer } from "./components/ImportDrawer";
import { NewUnitPopover } from "./components/NewUnitPopover";
import { RosterDrawer } from "./components/RosterDrawer";
import { ScanSkeletons } from "./components/ScanSkeletons";
import { ShowMe } from "./components/ShowMe";
import { useTestGame } from "./components/useTestGame";
import { openNewProject } from "./openNewProject";

/** Radix's select has no empty value, so "No game" needs one of its own. */
const NO_GAME = "coilbox:no-game";

/** A section label, sized as a label rather than as a title so the game names
 *  under it stay the thing you read. */
const SECTION =
  "text-xs font-medium uppercase tracking-wide text-muted-foreground";

/** Where the folded game sections are remembered between visits. Opening a
 *  model leaves this page, so a fold that lasted only as long as the page
 *  would be gone every time you came back. */
const COLLAPSED_GAMES_KEY = "coilbox.lego.collapsedGames";

/** The game sections folded away, by group key, and a toggle that remembers
 *  the answer. Storage that cannot be read or written leaves every section
 *  open, and folding then lasts for the visit. Sections used to be remembered
 *  by archive name, so once the groups are known those are carried over to the
 *  game's key (#4328). */
function useCollapsedGames(
  groups: readonly LegoGameGroup[],
): [ReadonlySet<string>, (key: string) => void] {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => {
    try {
      const stored = JSON.parse(
        localStorage.getItem(COLLAPSED_GAMES_KEY) ?? "[]",
      );
      return new Set(
        Array.isArray(stored)
          ? stored.filter((key) => typeof key === "string")
          : [],
      );
    } catch {
      return new Set();
    }
  });

  useEffect(() => {
    const carried = carryFoldedKeys(collapsed, groups);
    if (carried === collapsed) return;
    setCollapsed(carried);
    try {
      localStorage.setItem(COLLAPSED_GAMES_KEY, JSON.stringify([...carried]));
    } catch {}
  }, [collapsed, groups]);

  function toggle(key: string) {
    setCollapsed((was) => {
      const next = new Set(was);
      if (!next.delete(key)) next.add(key);
      try {
        localStorage.setItem(COLLAPSED_GAMES_KEY, JSON.stringify([...next]));
      } catch {}
      return next;
    });
  }

  return [collapsed, toggle];
}

/** The name field being edited, and why it cannot be saved yet, if at all. */
interface Renaming {
  id: string;
  draft: string;
  error: string | null;
}

/**
 * The models you have built.
 *
 * Creating one needs the parts pack, because a project records which pack it
 * was built against. Without a pack there is nothing to build from, so the page
 * says so rather than making an empty model that cannot be opened.
 *
 * A model is built from one parts library, which is chosen with the plan when
 * there is more than one. It is also bound to one atlas, since that is all an
 * s3o can name, so the atlas is chosen here when its library has several. It can still be
 * changed while editing: the parts are the same in every atlas, so switching
 * costs nothing.
 *
 * A model can also come from somebody else's file rather than being started
 * empty, either by choosing a game and then a model in it (`GameModelDrawer`)
 * or by pointing at a file (`ImportDrawer`). Both cover a project recovered
 * from an export and a model imported whole as raw geometry.
 *
 * Those arrive in sections rather than in one list, because a model you built
 * and a model you opened look alike in a list and neither says where it came
 * from (#1819). The sections only appear once there is something to separate,
 * so somebody who has never opened a model sees the page exactly as it was.
 */
export default function ProjectsPage() {
  const { t, i18n } = useLingui();
  const { projects, unread, root, loading, error } = useLegoProjects();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [renaming, setRenamingState] = useState<Renaming | null>(null);
  /** The same, as it is now. Closing the field can take its focus away, and
   *  that blur comes before the next render. */
  const renamingNow = useRef<Renaming | null>(null);
  function setRenaming(next: Renaming | null) {
    renamingNow.current = next;
    setRenamingState(next);
  }
  const [libraries, setLibraries] = useState<LegoLibraries | null>(null);
  /** The parts library a new unit is built from. Empty for the first. */
  const [libraryId, setLibraryId] = useState("");
  const library = libraries ? libraryOf(libraries, libraryId) : null;
  const atlases = library?.library.atlases ?? [];
  const [atlas, setAtlas] = useState<string | null>(null);
  /** The game a new unit is for, by archive. "No game" unless one is picked. */
  const [newGame, setNewGame] = useState(NO_GAME);
  const { target, games, game: testGame, scan } = useTestGame();
  const [opening, setOpening] = useState(false);
  const [picking, setPicking] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [rostering, setRostering] = useState(false);
  /** The units whose thumbnail would not load, so the card says so instead. */
  const [noPicture, setNoPicture] = useState<Set<string>>(new Set());
  const navigate = useNavigate();
  const installed = scan.data?.games;
  const grouped = useMemo(
    () => groupProjects(projects, installed ?? []),
    [projects, installed],
  );
  const [query, setQuery] = useState("");
  const shown = useMemo(() => filterGrouped(grouped, query), [grouped, query]);
  const searchTerm = query.trim();
  const searching = searchTerm !== "";
  const [collapsedGames, toggleGame] = useCollapsedGames(grouped.games);
  /** Whether anything here came from somebody else's model, which is the only
   *  reason to split the page up at all. */
  const sectioned =
    grouped.games.length > 0 ||
    grouped.files.length > 0 ||
    grouped.rosters.length > 0;

  // Only to know whether there is a choice to offer. Creating a unit loads them
  // again, which is the same cached promise.
  useEffect(() => {
    let live = true;
    loadLibraries().then(
      (loaded) => live && setLibraries(loaded),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);

  /** The Library field of the New model popover, when there is a choice. */
  const libraryChoice =
    libraries && library && libraries.all.length > 1
      ? {
          value: library.manifest.id,
          onChange: (id: string) => {
            setLibraryId(id);
            // An atlas is drawn for one library's parts.
            setAtlas(null);
          },
          options: libraries.all.map((pack) => ({
            value: pack.manifest.id,
            label: libraryName(pack),
          })),
        }
      : undefined;

  /** The Game field of the New model popover. Only when a game is installed,
   *  since "No game" alone is no choice. */
  const gameChoice =
    games.length > 0
      ? {
          value: newGame,
          onChange: setNewGame,
          options: [
            { value: NO_GAME, label: t`No game` },
            ...games.map((g) => ({
              value: g.primaryArchive.name,
              label: g.name,
            })),
          ],
        }
      : undefined;

  /** Starts a unit blank, or from a body plan with its skeleton in place,
   *  fitted to the size given. */
  async function create(plan: BodyPlan | null, target?: SkeletonTarget) {
    setBusy(true);
    setProblem(null);
    try {
      const pack = libraryOf(await loadLibraries(), libraryId);
      const modelNumber = projects.length + 1;
      const picked = games.find((g) => g.primaryArchive.name === newGame);
      const options = {
        id: crypto.randomUUID(),
        rootPieceId: crypto.randomUUID(),
        name: t`Model ${modelNumber}`,
        packId: pack.manifest.id,
        packVersion: pack.manifest.version,
        // Left off for the base pack's atlas, so a unit built with one atlas
        // installed is stored exactly as it always was.
        ...(atlas ? { atlas } : {}),
        game: picked ? gameRecordFor(picked, scan.data?.games ?? []) : null,
        now: new Date().toISOString(),
      };
      const project = plan
        ? target
          ? projectFromTarget(plan, target, {
              ...options,
              newId: () => crypto.randomUUID(),
            })
          : projectFromPlan(plan, {
              ...options,
              newId: () => crypto.randomUUID(),
            })
        : newProject(options);
      await saveProject(project);
      navigate(`/lego/${project.id}`);
    } catch (e) {
      const reason = describeError(e);
      setProblem(t`Could not start a model: ${reason}`);
    } finally {
      setBusy(false);
    }
  }

  /** Save a newly opened unit and open it. */
  async function opened(project: LegoProject, proposeFrom?: RoleFindings) {
    setOpening(false);
    setPicking(false);
    setGenerating(false);
    setProblem(null);
    try {
      await openNewProject(project, navigate, proposeFrom);
    } catch (e) {
      const reason = describeError(e);
      setProblem(t`Could not save the model: ${reason}`);
    }
  }

  /** A roster's units, saved together and shown in their group, each with the
   *  picture the drawer drew of it. The picture goes first, so the card that
   *  appears when the unit is saved finds it. */
  async function savedRoster(units: LegoProject[], pictures: string[]) {
    setProblem(null);
    try {
      for (const [index, unit] of units.entries()) {
        const picture = pictures[index];
        if (picture) await saveThumbnailPng(unit.id, picture);
        await saveProject(unit);
      }
      setRostering(false);
    } catch (e) {
      const reason = describeError(e);
      setProblem(t`Could not save the roster: ${reason}`);
    }
  }

  async function remove(id: string, name: string) {
    const yes = await ask(t`Delete "${name}"? This cannot be undone.`, {
      title: t`Delete model?`,
      kind: "warning",
    });
    if (!yes) return;
    setProblem(null);
    try {
      await deleteProject(id);
    } catch (e) {
      const reason = describeError(e);
      setProblem(t`Could not delete "${name}": ${reason}`);
    }
  }

  function startRename(id: string, name: string) {
    setRenaming({ id, draft: name, error: null });
  }

  function cancelRename() {
    setRenaming(null);
  }

  /**
   * Enter and blur both land here. An empty or clashing name keeps the field
   * open with a reason rather than reverting, so a mistyped name does not
   * quietly vanish: the fix is to correct it or press Escape to give up.
   */
  async function commitRename() {
    const current = renamingNow.current;
    if (!current) return;
    const error = validateProjectName(projects, current.id, current.draft);
    if (error) {
      setRenaming({ ...current, error });
      return;
    }
    setRenaming(null);
    const trimmed = current.draft.trim();
    // The listed one is the older version while a save is still running.
    const project =
      documentBeingSaved(current.id) ??
      projects.find((p) => p.id === current.id);
    if (!project || trimmed === project.name) return;
    const { name } = project;
    setProblem(null);
    try {
      await saveProject({ ...project, name: trimmed });
    } catch (e) {
      const reason = describeError(e);
      setProblem(t`Could not rename "${name}": ${reason}`);
    }
  }

  /**
   * One unit's card.
   *
   * A function rather than a component so that renaming, which lives in this
   * component's state, does not have to be threaded through props, and so a
   * re-render never remounts the card and loses the open name field.
   */
  function card(project: LegoProject) {
    const isRenaming = renaming?.id === project.id;
    const projectName = project.name;
    const pieceCount = project.pieces.length;
    const unitName = project.unitName;
    const parentName = project.variantOf
      ? projects.find((p) => p.id === project.variantOf)?.name
      : undefined;
    return (
      <li
        key={project.id}
        className="group relative rounded border border-border transition-colors hover:border-foreground/30"
      >
        <Link to={`/lego/${project.id}`} className="block">
          {noPicture.has(project.id) ? (
            // Said rather than left blank: a unit gets its picture the first
            // time it is drawn, so one with nothing to show has either never
            // been opened or has nothing in it yet.
            <div className="flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-t bg-muted px-3 text-center">
              <ImageOff className="text-muted-foreground" size={20} />
              <span className="text-xs text-muted-foreground">
                <Trans>No picture yet. Open it to make one.</Trans>
              </span>
            </div>
          ) : (
            <img
              src={legoThumbUrl(project.id)}
              alt=""
              className="aspect-square w-full rounded-t bg-muted object-cover"
              onError={() =>
                setNoPicture((known) => new Set(known).add(project.id))
              }
            />
          )}
          <div className="px-3 py-2">
            <p className="truncate text-sm font-medium">
              {isRenaming ? "" : project.name}
            </p>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {parentName !== undefined && !isRenaming ? (
                <GitFork
                  size={12}
                  className="mr-1 inline-block align-[-2px]"
                  aria-label={t`Variant of ${parentName}`}
                />
              ) : null}
              {isRenaming
                ? ""
                : plural(pieceCount, {
                    one: `# piece · ${unitName}`,
                    other: `# pieces · ${unitName}`,
                  })}
            </p>
          </div>
        </Link>
        {isRenaming ? (
          // A sibling of the Link, not a descendant, so a click here never
          // bubbles into its navigation.
          <div className="absolute inset-x-0 bottom-0 rounded-b bg-background px-3 py-2">
            <Input
              autoFocus
              value={renaming.draft}
              onChange={(event) =>
                setRenaming({
                  id: project.id,
                  draft: event.target.value,
                  error: null,
                })
              }
              onFocus={(event) => event.target.select()}
              onBlur={() => void commitRename()}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void commitRename();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  cancelRename();
                }
              }}
              aria-label={t`Rename ${projectName}`}
              aria-invalid={renaming.error ? true : undefined}
              className="h-6 text-sm"
            />
            {renaming.error ? (
              <p className="mt-0.5 truncate text-xs text-destructive">
                {renaming.error}
              </p>
            ) : null}
          </div>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          className="absolute left-1 top-1 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
          aria-label={t`Rename ${projectName}`}
          onClick={() => startRename(project.id, project.name)}
        >
          <Pencil size={14} />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="absolute right-1 top-1 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
          aria-label={t`Delete ${projectName}`}
          onClick={() => remove(project.id, project.name)}
        >
          <Trash2 size={14} />
        </Button>
      </li>
    );
  }

  function grid(items: LegoProject[]) {
    return (
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(147px,1fr))] content-start gap-4">
        {items.map((project) => card(project))}
      </ul>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        className="border-b border-border px-6 py-4"
        title={
          <>
            <VectorPolygon size={18} /> <Trans>Models</Trans>
          </>
        }
        actions={
          <>
            {/* Only when there is something to choose between. With one atlas
                installed a control with one option is noise. */}
            {atlases.length > 1 ? (
              <Select
                value={atlas ?? atlases[0].tex1}
                onValueChange={(value) =>
                  setAtlas(value === atlases[0].tex1 ? null : value)
                }
              >
                <SelectTrigger size="sm" className="w-52" aria-label={t`Atlas`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {atlases.map((option) => (
                    <SelectItem key={option.tex1} value={option.tex1}>
                      {atlasName(option, i18n)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            <Button variant="outline" onClick={() => setPicking(true)}>
              <Package size={16} /> <Trans>Open from a game</Trans>
            </Button>
            <Button variant="outline" onClick={() => setOpening(true)}>
              <FileUp size={16} /> <Trans>Open a model</Trans>
            </Button>
            <Button variant="outline" onClick={() => setGenerating(true)}>
              <Dices size={16} /> <Trans>Generate</Trans>
            </Button>
            {/* A roster's names are checked against the saved units, so not
                until those have been read. */}
            <Button
              variant="outline"
              disabled={loading || error !== null}
              onClick={() => setRostering(true)}
            >
              <Rows3 size={16} /> <Trans>Roster</Trans>
            </Button>
            <ScanSkeletons
              rootPath={target?.dataDir}
              enginePath={target?.enginePath}
              games={games}
              picked={testGame?.name ?? null}
              busy={busy}
            />
            <NewUnitPopover
              plans={BODY_PLANS}
              label={t`New model`}
              busy={busy}
              library={libraryChoice}
              game={gameChoice}
              onChoose={(plan, target) => void create(plan, target)}
            />
          </>
        }
      />

      <GameModelDrawer
        open={picking}
        onOpenChange={setPicking}
        onOpened={(project, proposeFrom) => void opened(project, proposeFrom)}
        onExisting={(id) => {
          setPicking(false);
          navigate(`/lego/${id}`);
        }}
      />

      <GenerateDrawer
        open={generating}
        onOpenChange={setGenerating}
        onOpened={(project) => void opened(project)}
      />

      <RosterDrawer
        open={rostering}
        onOpenChange={setRostering}
        projects={projects}
        onSaved={(units, pictures) => void savedRoster(units, pictures)}
      />

      <ImportDrawer
        open={opening}
        onOpenChange={setOpening}
        onOpened={(project) => void opened(project)}
      />

      {problem ? (
        <p className="border-b border-border px-6 py-3 text-sm text-muted-foreground">
          {problem}
        </p>
      ) : null}
      {error ? (
        <p className="border-b border-border px-6 py-3 text-sm text-muted-foreground">
          <Trans>Could not read your saved models: {error}</Trans>
        </p>
      ) : null}
      {unread.map((file) => {
        const reference = `lego/${file}`;
        return (
          <div
            key={file}
            className="flex flex-wrap items-center gap-3 border-b border-border px-6 py-3 text-sm text-muted-foreground"
          >
            <p>
              <Trans>Could not read {reference}</Trans>
            </p>
            <ShowMe path={`${root}/${file}`}>
              <Trans>Show in folder</Trans>
            </ShowMe>
          </div>
        );
      })}

      {loading ? (
        <p className="px-6 py-10 text-center text-sm text-muted-foreground">
          <Trans>Reading your saved models.</Trans>
        </p>
      ) : projects.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <Blocks className="text-muted-foreground" size={28} />
          <h2 className="text-base font-medium">
            <Trans>No models yet</Trans>
          </h2>
          <p className="max-w-prose text-sm text-muted-foreground">
            <Trans>
              Start one, then drop parts into it. Browse what is available under
              Lego parts.
            </Trans>
          </p>
          <NewUnitPopover
            plans={BODY_PLANS}
            label={t`New unit`}
            busy={busy}
            library={libraryChoice}
            game={gameChoice}
            onChoose={(plan, target) => void create(plan, target)}
          />
        </div>
      ) : (
        <div className="flex-1 space-y-6 overflow-y-auto p-6">
          <div className="relative max-w-sm">
            <Search
              size={14}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t`Search models and games`}
              aria-label={t`Search models and games`}
              className="pl-8"
            />
          </div>

          {searching &&
          shown.own.length +
            shown.games.length +
            shown.files.length +
            shown.rosters.length ===
            0 ? (
            <p className="text-sm text-muted-foreground">
              <Trans>No models match "{searchTerm}".</Trans>
            </p>
          ) : null}

          {shown.rosters.length > 0 ? (
            <section className="space-y-4">
              <h2 className={SECTION}>
                <Trans>Rosters</Trans>
              </h2>
              {shown.rosters.map((roster) => {
                const key = `roster:${roster.key}`;
                const open = searching || !collapsedGames.has(key);
                return (
                  <div key={roster.key} className="space-y-3">
                    <h3>
                      <button
                        type="button"
                        onClick={() => toggleGame(key)}
                        aria-expanded={open}
                        disabled={searching}
                        className="flex items-center gap-1.5 rounded text-sm font-medium hover:text-foreground/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {open ? (
                          <ChevronDown size={14} />
                        ) : (
                          <ChevronRight size={14} />
                        )}
                        {roster.label}
                        <span className="text-xs font-normal text-muted-foreground">
                          {roster.projects.length}
                        </span>
                      </button>
                    </h3>
                    {open ? grid(roster.projects) : null}
                  </div>
                );
              })}
            </section>
          ) : null}

          {shown.games.length > 0 ? (
            <section className="space-y-4">
              <h2 className={SECTION}>
                <Trans>Games</Trans>
              </h2>
              {shown.games.map((game) => {
                // A search opens every game it found something in, since a
                // match hidden in a folded section reads as no match at all.
                const open = searching || !collapsedGames.has(game.key);
                return (
                  <div key={game.key} className="space-y-3">
                    <h3>
                      <button
                        type="button"
                        onClick={() => toggleGame(game.key)}
                        aria-expanded={open}
                        disabled={searching}
                        className="flex items-center gap-1.5 rounded text-sm font-medium hover:text-foreground/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {open ? (
                          <ChevronDown size={14} />
                        ) : (
                          <ChevronRight size={14} />
                        )}
                        {game.label}
                        <span className="text-xs font-normal text-muted-foreground">
                          {game.projects.length}
                        </span>
                      </button>
                    </h3>
                    {open ? grid(game.projects) : null}
                  </div>
                );
              })}
            </section>
          ) : null}

          {/* A heading over units for no game only earns its space once there
              is something else on the page to tell it apart from. */}
          {shown.own.length > 0 ? (
            <section className="space-y-3">
              {sectioned ? (
                <h2 className={SECTION}>
                  <Trans>No game</Trans>
                </h2>
              ) : null}
              {grid(shown.own)}
            </section>
          ) : null}

          {shown.files.length > 0 ? (
            <section className="space-y-3">
              <h2 className={SECTION}>
                <Trans>Opened from a file</Trans>
              </h2>
              {grid(shown.files)}
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
