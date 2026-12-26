/**
 * Open a model into the builder by choosing a game and then a model.
 *
 * The file dialog asks for a path, and somebody working on a game knows the unit
 * as "Commander" rather than as `objects3d/armcom.s3o` (#1817). Two tiers answer
 * that: the games coilbox can see, then what that game holds, named after its
 * units and drawn with their build pics.
 *
 * Every game, not only the loose `.sdd` ones. A `.sdd` is what somebody editing
 * a game has, so those sort to the top, but the same reads work on a `.sdz`, an
 * `.sd7` and a rapid `.sdp`, and hiding those would be a limit with no reason
 * behind it. What differs is only how the model reaches disk, which is
 * `gameImport.ts`.
 */

import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { Blocks, ChevronLeft, Search, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useMemo, useRef, useState } from "react";
import { CheckField } from "@/components/Field";
import { Badge } from "@/components/ui/badge";
import type { GameItem, UnitDisplay } from "@/content/bindings";
import {
  useUnitsyncArchiveTree,
  useUnitsyncScan,
  useUnitsyncUnitBuildpics,
  useUnitsyncUnitDataset,
} from "@/content/config";
import { isSdd } from "@/content/format";
import { SddBadge } from "@/content/pages/components/SddBadge";
import { ScanFailed } from "@/content/pages/components/states";
import { UnitIcon } from "@/content/pages/components/UnitIcon";
import { describeError } from "@/i18n/uiError";
import { withoutGeneratedGames } from "@/lib/generatedGames";
import { usePreferredTarget } from "@/play/config";
import {
  type AdoptedScript,
  adoptGameScript,
  applyRoles,
} from "../../adoptGameScript";
import { modelSource, stageModel, stageTextures } from "../../gameImport";
import { type GameModelRow, gameModelRows } from "../../gameModels";
import type { RoleFindings } from "../../inferRoles";
import type { LegoProject } from "../../model";
import { useLegoProjects } from "../../projects";
import { gameRecordFor } from "../../unitGame";
import {
  defaultTakenRoles,
  defaultTakeScript,
  GameScriptPanel,
} from "./GameScriptPanel";
import {
  ImportResult,
  type ImportStage,
  readModel,
  stageProject,
} from "./ImportResult";

/** What a unit whose script would not read is left with: nothing, and the
 *  reason in its notes. */
const NO_SCRIPT: AdoptedScript = {
  script: null,
  member: null,
  kind: null,
  declared: null,
  findings: null,
  converted: null,
  compiled: null,
  unitDef: null,
  includes: {},
  notes: [],
};

/** How many rows are drawn at once. Balanced Annihilation is 727 models and a
 *  big game is thousands, so the search narrows rather than the list growing. */
const ROW_CAP = 200;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A newly opened unit, for the page to save and open, with the roles to
   *  propose a skeleton from when that was asked for (#5185). */
  onOpened: (project: LegoProject, proposeFrom?: RoleFindings) => void;
  /** A model already open as a project, so the page opens that one instead of
   *  quietly making a second copy of it. */
  onExisting: (projectId: string) => void;
}

export function GameModelDrawer({
  open: isOpen,
  onOpenChange,
  onOpened,
  onExisting,
}: Props) {
  const { t } = useLingui();
  const [game, setGame] = useState<GameItem | null>(null);
  const [query, setQuery] = useState("");
  const [stage, setStage] = useState<ImportStage>({ state: "idle" });
  /**
   * What the game's own script said about this unit, once its model has been
   * read. Null while there is nothing read yet, and for a model no unit
   * definition points at.
   */
  const [adopted, setAdopted] = useState<AdoptedScript | null>(null);
  /** Whether the script is still being read. The unit is not offered for
   *  opening until it is, or it would open without its animation. */
  const [adopting, setAdopting] = useState(false);
  /** Counts picks, so a script read that lands after somebody has gone back
   *  or picked another model is dropped rather than shown against it. */
  const pickCount = useRef(0);
  const [takeScript, setTakeScript] = useState(true);
  /** Piece names whose proposed role is taken when the unit is accepted. */
  const [takenRoles, setTakenRoles] = useState<Set<string>>(new Set());
  /** Whether the unit opens with a skeleton proposed from its roles. */
  const [propose, setPropose] = useState(true);

  const { target } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const { projects } = useLegoProjects();

  const games = useMemo(
    () => sortedGames(withoutGeneratedGames(scan.data?.games ?? [])),
    [scan.data],
  );

  // Only once a game is chosen, so a closed drawer and the games list cost
  // nothing. Both are session cached, so going back and forth is free.
  const archive = isOpen && game ? game.primaryArchive.name : undefined;
  const { tree, loading: treeLoading } = useUnitsyncArchiveTree(
    target?.enginePath,
    target?.dataDir,
    archive,
  );
  const { dataset, status } = useUnitsyncUnitDataset(
    target?.enginePath,
    target?.dataDir,
    archive,
  );
  const units = useMemo(() => dataset?.units ?? [], [dataset]);
  const buildpics = useUnitsyncUnitBuildpics(
    target?.enginePath,
    target?.dataDir,
    archive,
    useMemo(() => units.map((u) => u.name), [units]),
  );

  const models = useMemo(() => {
    if (!tree || !archive) return null;
    return gameModelRows({
      files: tree.files,
      units,
      projects,
      archive,
      archivePath: tree.archivePath,
    });
  }, [tree, units, projects, archive]);

  const matched = useMemo(() => {
    if (!models) return [];
    const needle = query.trim().toLowerCase();
    if (!needle) return models.rows;
    return models.rows.filter(
      (row) =>
        row.label.toLowerCase().includes(needle) ||
        row.member.toLowerCase().includes(needle) ||
        (row.unit?.includes(needle) ?? false),
    );
  }, [models, query]);

  function back() {
    pickCount.current += 1;
    setAdopting(false);
    setGame(null);
    setQuery("");
    setStage({ state: "idle" });
    setAdopted(null);
    setTakenRoles(new Set());
    setTakeScript(true);
    setPropose(true);
  }

  async function pick(row: GameModelRow) {
    if (row.openedAs) {
      onExisting(row.openedAs);
      return;
    }
    if (!game || !archive || !tree || !target) return;

    const picked = {
      archive,
      archivePath: tree.archivePath,
      member: row.member,
    };
    const thisPick = ++pickCount.current;
    setStage({ state: "reading" });
    setAdopted(null);
    setTakenRoles(new Set());
    setTakeScript(true);
    try {
      const staged = await stageModel(target, picked, tree.files);
      const read = await readModel({
        path: staged.path,
        name: row.label,
        unitName: row.unit ?? row.label,
        source: modelSource(picked),
        unpacked: staged.staged !== null,
        game: {
          name: game.name,
          archive,
          member: row.member,
          ...(row.unit ? { unit: row.unit } : {}),
        },
        beforeImport: (textures) =>
          stageTextures(target, picked, staged, tree.files, textures),
      });
      if (thisPick !== pickCount.current) return;
      setStage(read);

      // After the model rather than alongside it. Reading the script means
      // running it, and running it needs the piece names the model just
      // produced. A unit whose model did not import has nothing to run against.
      const project = stageProject(read);
      if (project) await adoptFor(project, thisPick);
    } catch (error) {
      if (thisPick !== pickCount.current) return;
      setStage({
        state: "failed",
        message: describeError(error),
      });
    }
  }

  /** Read the unit's script. A script that will not read is a note under the
   *  animation rather than a failed import, since the model itself is fine. */
  async function adoptFor(project: LegoProject, thisPick: number) {
    if (!target) return;
    setAdopting(true);
    let found: AdoptedScript;
    try {
      found = await adoptGameScript(project, target);
    } catch (error) {
      const reason = describeError(error);
      found = {
        ...NO_SCRIPT,
        notes: [t`The animation could not be read: ${reason}`],
      };
    }
    if (thisPick !== pickCount.current) return;
    setAdopted(found);
    setTakenRoles(defaultTakenRoles(found));
    setTakeScript(defaultTakeScript(found));
    setAdopting(false);
  }

  function accept() {
    const project = stageProject(stage);
    if (!project) return;
    // The roles first, so a piece the script named opens with its job already
    // set rather than needing it typed in again.
    const withRoles = adopted
      ? applyRoles(
          project,
          (adopted.findings?.proposals ?? []).filter((proposal) =>
            takenRoles.has(proposal.pieceName),
          ),
        )
      : project;
    const script = takeScript ? adopted?.script : null;
    // Both can be set at once: a conversion taken on leaves the compiled file
    // it came from still worth carrying, and the unit plays the text it owns.
    const compiled = adopted?.compiled;
    const findings = adopted?.findings;
    onOpened(
      {
        ...withRoles,
        ...(game ? { game: gameRecordFor(game, scan.data?.games ?? []) } : {}),
        ...(script ? { script } : {}),
        ...(compiled ? { compiledScript: compiled } : {}),
        ...(adopted?.unitDef ? { gameUnitDef: adopted.unitDef } : {}),
        ...(adopted && Object.keys(adopted.includes).length > 0
          ? { gameScriptIncludes: adopted.includes }
          : {}),
      },
      propose && findings && proposable(findings)
        ? takenFindings(findings, takenRoles)
        : undefined,
    );
  }

  const loading = Boolean(archive) && (treeLoading || status === "loading");

  return (
    <DialogPrimitive.Root
      open={isOpen}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) back();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/55 backdrop-blur-[1px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content className="fixed inset-y-0 right-0 z-50 flex w-[460px] max-w-[92vw] flex-col border-l border-border bg-background shadow-xl duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right">
          <div className="flex items-center gap-2 border-b border-border/60 px-5 py-4">
            {game ? (
              <Button
                variant="ghost"
                size="icon"
                aria-label={t`Back to the games`}
                onClick={back}
              >
                <ChevronLeft className="size-4" />
              </Button>
            ) : null}
            <DialogPrimitive.Title className="flex-1 truncate text-base font-semibold">
              {game ? game.name : t`Open a model from a game`}
            </DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon" aria-label={t`Close`}>
                <X className="size-4" />
              </Button>
            </DialogPrimitive.Close>
          </div>

          {!game ? (
            <GameList
              games={games}
              loading={scan.loading}
              error={scan.error}
              onPick={(picked) => setGame(picked)}
            />
          ) : stage.state !== "idle" ? (
            <div className="flex flex-col gap-5 overflow-y-auto px-5 py-4">
              <ImportResult
                stage={stage}
                onAtlasChange={(atlas) =>
                  setStage((current) =>
                    current.state === "recovered"
                      ? { ...current, atlas }
                      : current,
                  )
                }
                onAccept={accept}
                pending={adopting ? t`Reading the animation` : null}
              >
                {adopting || adopted ? (
                  <GameScriptPanel
                    adopted={adopting ? null : adopted}
                    takeScript={takeScript}
                    onTakeScript={setTakeScript}
                    taken={takenRoles}
                    onToggleRole={(pieceName) =>
                      setTakenRoles((current) => {
                        const next = new Set(current);
                        if (!next.delete(pieceName)) next.add(pieceName);
                        return next;
                      })
                    }
                  />
                ) : null}
                {!adopting &&
                adopted?.findings &&
                proposable(adopted.findings) ? (
                  <CheckField
                    label={t`Propose a skeleton`}
                    checked={propose}
                    onChange={setPropose}
                  />
                ) : null}
              </ImportResult>
              {stage.state === "failed" ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setStage({ state: "idle" })}
                >
                  <Trans>Pick another</Trans>
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col gap-3 px-5 py-4">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t`Search this game's models`}
                  aria-label={t`Search this game's models`}
                  className="h-8 pl-8"
                />
              </div>

              {loading ? (
                <p className="text-xs text-muted-foreground">
                  <Trans>Reading what this game holds.</Trans>
                </p>
              ) : !models ? (
                <p className="text-xs text-muted-foreground">
                  <Trans>Could not read this game's archive.</Trans>
                </p>
              ) : (
                <>
                  <ModelList
                    rows={matched.slice(0, ROW_CAP)}
                    buildpics={buildpics?.units}
                    // No pics yet is not the same as no pics: a row says
                    // nothing about a unit's picture until the read lands.
                    pending={!buildpics && units.length > 0}
                    onPick={(row) => void pick(row)}
                  />
                  <Footnotes
                    shown={Math.min(matched.length, ROW_CAP)}
                    matched={matched.length}
                    unresolved={models.unresolvedUnits}
                    unopenable={models.unopenableUnits}
                  />
                </>
              )}
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Whether the script proposed any roles, so there is a skeleton to propose. */
function proposable(findings: RoleFindings): boolean {
  return findings.proposals.length > 0;
}

/** The findings with only the roles taken, so a role unticked here is not
 *  proposed for a bone either. A leg is kept only when all of its pieces are
 *  taken. */
function takenFindings(
  findings: RoleFindings,
  taken: Set<string>,
): RoleFindings {
  return {
    ...findings,
    proposals: findings.proposals.filter((p) => taken.has(p.pieceName)),
    legs: findings.legs.filter((leg) =>
      Object.values(leg.chain).every((name) => taken.has(name)),
    ),
  };
}

/** Loose games first, since a `.sdd` is what somebody editing a game has, then
 *  by name so a long list can be read down. */
function sortedGames(games: GameItem[]): GameItem[] {
  return [...games].sort((a, b) => {
    const loose =
      Number(isSdd(b.primaryArchive)) - Number(isSdd(a.primaryArchive));
    return loose || a.name.localeCompare(b.name);
  });
}

export function GameList({
  games,
  loading,
  error,
  onPick,
}: {
  games: GameItem[];
  loading: boolean;
  /** Why the scan could not list games, or null. */
  error: string | null;
  onPick: (game: GameItem) => void;
}) {
  const { t } = useLingui();
  if (loading) {
    return (
      <p className="px-5 py-4 text-xs text-muted-foreground">
        <Trans>Looking for installed games.</Trans>
      </p>
    );
  }
  if (error) {
    return (
      <div className="px-5 py-4">
        <ScanFailed noun={t`games`} reason={error} />
      </div>
    );
  }
  if (games.length === 0) {
    return (
      <p className="px-5 py-4 text-xs text-muted-foreground">
        <Trans>
          No games are installed, so there is nothing to open a model out of.
          Add one under Library &gt; Games.
        </Trans>
      </p>
    );
  }
  return (
    <ul className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-4">
      {games.map((game) => (
        <li key={game.primaryArchive.name}>
          <button
            type="button"
            onClick={() => onPick(game)}
            className="flex w-full items-center gap-2 rounded px-2 py-2 text-left hover:bg-accent/50"
          >
            <span className="flex-1 truncate text-sm">{game.name}</span>
            {isSdd(game.primaryArchive) ? <SddBadge /> : null}
          </button>
        </li>
      ))}
    </ul>
  );
}

function ModelList({
  rows,
  buildpics,
  pending,
  onPick,
}: {
  rows: GameModelRow[];
  buildpics?: Record<string, UnitDisplay | undefined>;
  /** The pics have not come back yet, so a row claims nothing about them. */
  pending: boolean;
  onPick: (row: GameModelRow) => void;
}) {
  if (rows.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        <Trans>Nothing in this game matched.</Trans>
      </p>
    );
  }
  return (
    <ul className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      {rows.map((row) => (
        <li key={`${row.member}:${row.unit ?? ""}`}>
          <button
            type="button"
            onClick={() => onPick(row)}
            className="flex w-full items-center gap-3 rounded px-2 py-1.5 text-left hover:bg-accent/50"
            title={row.member}
          >
            <BuildPic
              row={row}
              display={row.unit ? buildpics?.[row.unit] : undefined}
              pending={pending}
            />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm">{row.label}</span>
              <span className="truncate font-mono text-[0.6875rem] text-muted-foreground">
                {row.member}
              </span>
            </span>
            {row.openedAs ? (
              <Badge variant="ghost" className="shrink-0 text-[0.625rem]">
                <Trans>Already open</Trans>
              </Badge>
            ) : null}
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * The unit's build pic, or why there is not one.
 *
 * A model no unitdef names has no unit to have a pic at all, which `UnitIcon`
 * has no way to say (it only knows about a unit whose picture is missing or
 * unreadable), so that case keeps its own mark here rather than growing
 * `UnitIcon` a state none of its other callers need.
 */
function BuildPic({
  row,
  display,
  pending,
}: {
  row: GameModelRow;
  display?: UnitDisplay;
  pending: boolean;
}) {
  const { t } = useLingui();
  if (!row.unit) {
    return (
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded bg-muted text-muted-foreground"
        title={t`No unit in this game is drawn with this model, so it is a feature, a wreck or something else the game places itself.`}
      >
        <Blocks className="size-4" />
      </span>
    );
  }
  return <UnitIcon display={display} pending={pending} size="lg" />;
}

/** What the list is not showing, and why. Every one of these is a real state
 *  that would otherwise look like the picker being broken. */
function Footnotes({
  shown,
  matched,
  unresolved,
  unopenable,
}: {
  shown: number;
  matched: number;
  unresolved: number;
  unopenable: number;
}) {
  const { t } = useLingui();
  const notes: string[] = [];
  if (matched > shown) {
    notes.push(
      t`Showing the first ${shown} of ${matched}. Search to narrow it down.`, // i18n: not a plural
    );
  }
  if (unresolved > 0) {
    notes.push(
      plural(unresolved, {
        one: "# unit names a model this archive does not hold at all, usually one that lives in a game this one depends on.",
        other:
          "# units name a model this archive does not hold at all, usually one that lives in a game this one depends on.",
      }),
    );
  }
  // A different sentence from the one above on purpose. Saying a model is
  // absent when it is sitting in the archive sends somebody looking for a file
  // that is already there.
  if (unopenable > 0) {
    notes.push(
      plural(unopenable, {
        one: "# unit names a model in a format the builder cannot open, which the archive does hold.",
        other:
          "# units name models in a format the builder cannot open, which the archive does hold.",
      }),
    );
  }
  if (notes.length === 0) return null;
  return (
    <div className="flex flex-col gap-1 border-t border-border/60 pt-2">
      {notes.map((note) => (
        <p key={note} className="text-[0.6875rem] text-muted-foreground">
          {note}
        </p>
      ))}
    </div>
  );
}
