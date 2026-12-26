import { plural, t } from "@lingui/core/macro";
import { useLingui as useLocale } from "@lingui/react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import {
  ChevronRight,
  Download,
  FolderSync,
  Loader2,
  Trash2,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useId, useState } from "react";
import { Badge } from "@/components/ui/badge";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { describeError } from "@/i18n/uiError";
import { isGeneratedGame } from "@/lib/generatedGames";
import { notify } from "@/notify/notify";
import {
  type GameMissionEntry,
  type RuntimeMarker,
  scenarioDeleteMission,
  scenarioGameMissions,
  scenarioListMissions,
  scenarioRuntimeConsolidate,
  scenarioRuntimeInstall,
  scenarioRuntimeStatus,
} from "@/scenario/bindings";
import {
  type Capability,
  capabilityNote,
  runtimeCapabilities,
  supportedCount,
} from "@/scenario/capabilities";
import {
  type RuntimeInstallState,
  runtimeInstallState,
} from "@/scenario/install";
import { type GameMission, gameMissions } from "@/scenario/missions";
import { mutatorOffer } from "@/scenario/offer";
import { useScenarios } from "@/scenario/scenarios";
import type { GameItem } from "../../bindings";
import { isSdd } from "../../format";

const msg = (e: unknown): string => describeError(e);

/** What the button says, per {@link runtimeInstallState}. */
function installLabel(state: RuntimeInstallState): string {
  switch (state) {
    case "unavailable":
      return t`Mission runtime unavailable`;
    case "missing":
      return t`Install the mission runtime`;
    case "broken":
      return t`Repair the mission runtime`;
    case "outdated":
      return t`Update the mission runtime`;
    case "current":
      return t`Reinstall the mission runtime`;
    case "newer":
      return t`Replace with coilbox's mission runtime`;
  }
}

/** Where this game stands, in a sentence. */
function summary(
  state: RuntimeInstallState,
  installed: RuntimeMarker | null,
  available: RuntimeMarker | null,
  installedError: string | null,
): string {
  const installedVersion = installed?.version ?? "";
  const availableVersion = available?.version ?? "";
  const loadError = installedError ?? "";
  switch (state) {
    case "unavailable":
      return installed
        ? t`This game bundles runtime version ${installedVersion}. This build of coilbox has no runtime of its own to measure it against.`
        : t`This build of coilbox has no mission runtime to install.`;
    case "missing":
      return t`Coilbox found no runtime marker in this game, so it cannot play scenarios yet. Installing writes coilbox's luarules, luaui and missions folders into the game folder.`;
    case "broken":
      // The error names the file and the line itself, so this does not repeat
      // the path it used to spell out (issue #915).
      return t`This game has a runtime marker, but it would not load: ${loadError}. Until that is fixed the engine will not read it either, so coilbox cannot tell what this runtime supports. Repairing overwrites it with the version ${availableVersion} coilbox ships.`;
    case "newer":
      return t`This game bundles runtime version ${installedVersion}, newer than the version ${availableVersion} coilbox ships. Installing would take it backwards.`;
    default:
      return t`This game bundles runtime version ${installedVersion}. Coilbox ships version ${availableVersion}.`;
  }
}

/**
 * The mission format each side speaks. A mismatch matters more than the runtime
 * version does: it is the number that decides whether the game can read a
 * mission this coilbox compiled at all.
 */
function formatNote(
  installed: RuntimeMarker | null,
  available: RuntimeMarker | null,
): string | null {
  if (!installed) return null;
  const installedFormat = installed.schemaVersion;
  if (available && installedFormat !== available.schemaVersion) {
    const availableFormat = available.schemaVersion;
    return t`It reads mission format ${installedFormat}, and coilbox compiles format ${availableFormat}. A scenario compiled here may not load until those match.`;
  }
  return t`It reads mission format ${installedFormat}.`;
}

/** What the capability list is counting, above the list itself. */
function capabilityHeadline(
  installed: RuntimeMarker | null,
  conditions: Capability[],
  actions: Capability[],
): string {
  const conditionCount = conditions.length;
  const actionCount = actions.length;
  if (!installed)
    return t`Installing adds ${conditionCount} conditions and ${actionCount} actions`;
  const supportedConditions = supportedCount(conditions);
  const supportedActions = supportedCount(actions);
  return t`Supports ${supportedConditions} of ${conditionCount} conditions and ${supportedActions} of ${actionCount} actions`;
}

function CapabilityList({
  heading,
  items,
  installed,
  available,
}: {
  heading: string;
  items: Capability[];
  installed: RuntimeMarker | null;
  available: RuntimeMarker | null;
}) {
  return (
    <div className="flex flex-col gap-1">
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {heading}
      </h3>
      <ul className="flex flex-col gap-1">
        {items.map((c) => {
          const note = capabilityNote(c.status, installed, available);
          return (
            <li key={c.name} className="flex flex-wrap items-center gap-2">
              <span
                className={cn(
                  "font-mono text-xs",
                  c.status === "added" && "text-muted-foreground",
                )}
              >
                {c.name}
              </span>
              {note && (
                <Badge
                  variant={c.status === "extra" ? "secondary" : "outline"}
                  className="text-[10px]"
                >
                  {note}
                </Badge>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The two capability lists behind one collapsible line that counts them. */
function CapabilityPanel({
  headline,
  conditions,
  actions,
  installed,
  available,
}: {
  headline: string;
  conditions: Capability[];
  actions: Capability[];
  installed: RuntimeMarker | null;
  available: RuntimeMarker | null;
}) {
  const { t } = useLingui();
  if (conditions.length + actions.length === 0) return null;
  return (
    <Collapsible className="border-t border-border/50 pt-3">
      <CollapsibleTrigger className="group flex w-full cursor-pointer items-center gap-1 text-left text-sm text-muted-foreground hover:text-foreground">
        <ChevronRight className="size-4 shrink-0 transition-transform group-data-[state=open]:rotate-90" />
        {headline}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <CapabilityList
            heading={t`Conditions`}
            items={conditions}
            installed={installed}
            available={available}
          />
          <CapabilityList
            heading={t`Actions`}
            items={actions}
            installed={installed}
            available={available}
          />
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** One mission folder coilbox wrote: what it is called, and a way to take it out. */
function MissionRow({
  mission,
  busy,
  onRemove,
}: {
  mission: GameMission;
  busy: boolean;
  onRemove: () => void;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className={cn("truncate text-sm", !mission.name && "font-mono")}>
          {mission.name ?? mission.id}
        </span>
        {!mission.name && (
          <Badge variant="outline" className="text-[10px]">
            <Trans>no scenario here any more</Trans>
          </Badge>
        )}
      </div>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={onRemove}
      >
        {busy ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <Trash2 className="size-4" />
        )}
        <Trans>Remove</Trans>
      </Button>
    </li>
  );
}

/**
 * The missions this game ships inside its own archive (issue #2160).
 *
 * A game that bundles the mission runtime can bundle finished missions too, and
 * those are the game's content: coilbox did not write them and nothing here
 * removes them. So this is a list and nothing else, beside
 * {@link WrittenMissions}, which is the opposite question and the only one with
 * a Remove button.
 *
 * Each is named from the `scenario.json` beside its compiled mission, which is
 * what {@link useScenarios} already read and parsed for the lists of scenarios. A
 * mission that ships only `mission.lua` has no name to show, so it is listed by
 * its folder, which is also what `coilbox_mission` carries. So is a Hidden one,
 * because its name is not for players yet (issue #6214).
 *
 * Works on a packaged `.sd7`/`.sdz` as well as a loose `.sdd`, unlike every
 * other read on this page, because a packaged game shipping its own missions is
 * the whole point.
 */
function ShippedMissions({ root }: { root: string }) {
  const { scenarios } = useScenarios();
  const [shipped, setShipped] = useState<GameMissionEntry[]>([]);

  useEffect(() => {
    let cancelled = false;
    scenarioGameMissions({ root })
      .then(({ missions }) => {
        if (!cancelled) setShipped(missions);
      })
      .catch(() => {
        // A game whose archive cannot be read simply shows none, the same way
        // the scenario list skips it. There is nothing here to act on.
      });
    return () => {
      cancelled = true;
    };
  }, [root]);

  if (shipped.length === 0) return null;

  /** The name in the mission's own document, when it ships one a player may
   *  read. */
  const named = (folder: string): string | null => {
    const found = scenarios.find(
      (l) => l.origin?.archivePath === root && l.origin.folder === folder,
    )?.scenario;
    if (!found || found.release?.players === "hidden") return null;
    return found.name;
  };

  return (
    <Collapsible className="border-t border-border/50 pt-3">
      <CollapsibleTrigger className="group flex w-full cursor-pointer items-center gap-1 text-left text-sm text-muted-foreground hover:text-foreground">
        <ChevronRight className="size-4 shrink-0 transition-transform group-data-[state=open]:rotate-90" />
        <Plural
          value={shipped.length}
          one="This game ships # mission"
          other="This game ships # missions"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <p className="mt-3 max-w-prose text-sm text-muted-foreground">
          <Trans>
            These come with the game and play as the game itself. They are
            listed under Play, and coilbox neither wrote them nor removes them.
          </Trans>
        </p>
        <ul className="mt-3 flex flex-col gap-2">
          {shipped.map((mission) => {
            const name = named(mission.folder);
            return (
              <li key={mission.folder} className="flex min-w-0 flex-col">
                <span className={cn("truncate text-sm", !name && "font-mono")}>
                  {name ?? mission.folder}
                </span>
                {name && (
                  <span className="truncate font-mono text-xs text-muted-foreground">
                    {mission.folder}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * The missions coilbox has written into this game, and a way to take them back
 * out (issue #814).
 *
 * Launching a scenario here writes `missions/<scenario id>/` and nothing has
 * ever removed it, so a game a player tests against collects a folder per
 * scenario, and one whose scenario was deleted since is still launchable by
 * hand. The game's own missions share that folder and are listed by
 * {@link ShippedMissions} instead, because they are the game's content and
 * nothing here removes them.
 */
function WrittenMissions({ root }: { root: string }) {
  const { t } = useLingui();
  const { scenarios: loaded } = useScenarios();
  const scenarios = loaded.map((l) => l.scenario);
  const [folders, setFolders] = useState<string[]>([]);
  const [removing, setRemoving] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    scenarioListMissions({ root })
      .then(({ missions }) => {
        if (!cancelled) setFolders(missions);
      })
      .catch(() => {
        // A game whose missions cannot be listed simply shows none. There is
        // nothing here a player has to be told about.
      });
    return () => {
      cancelled = true;
    };
  }, [root]);

  const missions = gameMissions(folders, scenarios).filter((m) => m.ours);
  if (missions.length === 0) return null;

  const headline = plural(missions.length, {
    one: "Coilbox has written # mission into this game",
    other: "Coilbox has written # missions into this game",
  });

  const remove = async (mission: GameMission) => {
    setRemoving(mission.id);
    try {
      const missionName = mission.name ?? mission.id;
      await scenarioDeleteMission({ root, scenarioId: mission.id });
      setFolders((current) => current.filter((id) => id !== mission.id));
      void notify({
        title: t`Removed ${missionName} from the game.`,
        level: "success",
      });
    } catch (e) {
      void notify({ title: msg(e), level: "error" });
    } finally {
      setRemoving(null);
    }
  };

  return (
    <Collapsible className="border-t border-border/50 pt-3">
      <CollapsibleTrigger className="group flex w-full cursor-pointer items-center gap-1 text-left text-sm text-muted-foreground hover:text-foreground">
        <ChevronRight className="size-4 shrink-0 transition-transform group-data-[state=open]:rotate-90" />
        {headline}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <p className="mt-3 max-w-prose text-sm text-muted-foreground">
          <Trans>
            Testing a scenario here leaves its compiled mission in the game
            folder. Removing one takes the folder and its dialogue clips, and
            nothing else. The mission runtime stays, and testing that scenario
            again writes it back.
          </Trans>
        </p>
        <ul className="mt-3 flex flex-col gap-2">
          {missions.map((mission) => (
            <MissionRow
              key={mission.id}
              mission={mission}
              busy={removing === mission.id}
              onRemove={() => remove(mission)}
            />
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * The offer to put a game holding two spellings of a runtime folder back
 * together (issue #950).
 *
 * A Linux player who installed the runtime before coilbox followed the game's own
 * casing has the game's `LuaRules/` and a `luarules/` beside it. The engine reads
 * a path case-insensitively, so those are one folder to it and one of the two
 * copies of a file is loaded and the other is invisible. An update only ever
 * writes and prunes one of them, so the other keeps whatever it was left with.
 *
 * Shown only to a game that has them, because no game on Windows or macOS can.
 * The preview is a fresh dry run rather than the list the status read carried, so
 * what the confirm removes is what was counted a moment ago. Nothing goes without
 * that confirm: this is the one path where coilbox removes a file from a folder
 * the game may have written, so it says what it will take first, as the clip
 * sweep does (issue #916).
 */
function DuplicateFolders({
  root,
  onDone,
}: {
  root: string;
  onDone: () => void;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [preview, setPreview] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const onOpenChange = async (next: boolean) => {
    setOpen(next);
    if (!next) return;
    setLoading(true);
    setError(null);
    setPreview(null);
    try {
      const result = await scenarioRuntimeConsolidate({ root, apply: false });
      setPreview(result.files);
    } catch (e) {
      setError(msg(e));
    } finally {
      setLoading(false);
    }
  };

  const apply = async () => {
    setApplying(true);
    setError(null);
    try {
      const result = await scenarioRuntimeConsolidate({ root, apply: true });
      const removedCount = result.files.length;
      void notify({
        title: plural(removedCount, {
          one: "Merged the runtime folders, # duplicate file removed.",
          other: "Merged the runtime folders, # duplicate files removed.",
        }),
        level: "success",
      });
      setOpen(false);
      onDone();
    } catch (e) {
      setError(msg(e));
    } finally {
      setApplying(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="gap-1.5">
          <FolderSync className="size-4" />
          <Trans>Merge the runtime folders</Trans>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        {loading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            <Trans>Looking for duplicate runtime files...</Trans>
          </p>
        ) : error ? (
          <p className="break-words text-sm text-destructive">{error}</p>
        ) : preview ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm">
              {preview.length === 0 ? (
                <Trans>
                  Nothing to merge - this game has one of each runtime folder.
                </Trans>
              ) : (
                <Plural
                  value={preview.length}
                  one="Removes # runtime file from the folder coilbox no longer writes to, then installs again into the game's own."
                  other="Removes # runtime files from the folder coilbox no longer writes to, then installs again into the game's own."
                />
              )}
            </p>
            {preview.length > 0 && (
              <>
                <ul className="max-h-40 overflow-auto text-xs text-muted-foreground">
                  {preview.map((file) => (
                    <li key={file} className="break-all">
                      {file}
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-muted-foreground">
                  <Trans>
                    Only coilbox's own files. The game's gadgets, widgets and
                    missions stay where they are. This can't be undone.
                  </Trans>
                </p>
              </>
            )}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setOpen(false)}
              >
                {preview.length === 0 ? t`Close` : t`Cancel`}
              </Button>
              {preview.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  disabled={applying}
                  onClick={apply}
                >
                  {applying ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <FolderSync className="size-4" />
                  )}
                  <Trans>Merge</Trans>
                </Button>
              )}
            </div>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

/**
 * The "Mission runtime" heading both branches below share. It stays open,
 * because the game page has tabs now and this section is how a player finds
 * the install button (issue #5749). The lists inside it still collapse.
 */
function RuntimeSectionShell({ children }: { children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-medium">
        <Trans>Mission runtime</Trans>
      </h2>
      {children}
    </section>
  );
}

/**
 * What a packaged `.sd7`/`.sdz` gets: the install button, disabled, with why
 * the runtime cannot go into it beside it, and the test mutator coilbox
 * generates instead below.
 *
 * The capabilities are listed against the runtime coilbox ships, because that is
 * the one the mutator carries, so every type it declares is one a scenario
 * tested here can use.
 */
function PackagedOffer({
  root,
  gameName,
  available,
}: {
  root: string;
  gameName: string;
  available: RuntimeMarker | null;
}) {
  const { t } = useLingui();
  const reasonId = useId();
  const { reason, offer, limit } = mutatorOffer(gameName, available);
  const { conditions, actions } = runtimeCapabilities(available, available);
  const conditionCount = conditions.length;
  const actionCount = actions.length;
  return (
    <RuntimeSectionShell>
      <div className="flex flex-col gap-3 rounded-lg border border-border/50 bg-card p-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p
            id={reasonId}
            className="max-w-prose text-sm text-muted-foreground"
          >
            {reason}
          </p>
          <Button type="button" size="sm" disabled aria-describedby={reasonId}>
            <Download className="size-4" />
            {installLabel("missing")}
          </Button>
        </div>
        <div className="flex max-w-prose flex-col gap-2 text-sm text-muted-foreground">
          <p>{offer}</p>
          {limit && <p>{limit}</p>}
        </div>
        <CapabilityPanel
          headline={t`The test mutator brings ${conditionCount} conditions and ${actionCount} actions`}
          conditions={conditions}
          actions={actions}
          installed={available}
          available={available}
        />
        <ShippedMissions root={root} />
      </div>
    </RuntimeSectionShell>
  );
}

/**
 * Installing coilbox's mission runtime into a game, and what the installed one
 * supports, so a player knows before building a scenario which triggers this
 * game can actually run.
 *
 * Only a loose `.sdd` can be installed into. Adoption means the game bundles
 * `luarules/`, `luaui/` and `missions/`, which coilbox cannot write into a
 * packaged `.sd7`/`.sdz`. A packaged game gets {@link PackagedOffer}, which
 * shows the button disabled and says why.
 *
 * Coilbox's own generated games get neither (issue #817). They are loose
 * `.sdd`s, so this used to offer to install a runtime into one, but coilbox
 * rewrites the whole folder on the next test launch and puts the runtime it
 * ships there itself. Nothing here is a player's to maintain.
 */
export function MissionRuntimeSection({ game }: { game: GameItem }) {
  useLocale();
  const archive = game.primaryArchive;
  const root = archive.path;
  const generated = isGeneratedGame(archive.name);
  const loose = isSdd(archive) && !!root;
  const [installed, setInstalled] = useState<RuntimeMarker | null>(null);
  const [installedError, setInstalledError] = useState<string | null>(null);
  const [available, setAvailable] = useState<RuntimeMarker | null>(null);
  const [duplicates, setDuplicates] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!root || generated) return;
    try {
      const status = await scenarioRuntimeStatus({ root });
      setInstalled(status.installed);
      setInstalledError(status.installedError);
      setAvailable(status.available);
      setDuplicates(status.duplicates);
    } catch (e) {
      setError(msg(e));
    }
  }, [root, generated]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  if (generated || !root) return null;
  if (!loose)
    return (
      <PackagedOffer root={root} gameName={game.name} available={available} />
    );

  const state = runtimeInstallState(installed, available, installedError);

  const install = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await scenarioRuntimeInstall({ root });
      setInstalled(result.installed);
      setInstalledError(null);
      const installedVersion = result.installed.version;
      const fileCount = result.files.length;
      void notify({
        title: plural(fileCount, {
          one: `Mission runtime version ${installedVersion} installed, # file.`,
          other: `Mission runtime version ${installedVersion} installed, # files.`,
        }),
        level: "success",
      });
      // An install can leave the game with a second spelling of a tree it did
      // not write to, so what is duplicated is asked again rather than assumed.
      refresh();
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  };

  const { conditions, actions } = runtimeCapabilities(installed, available);
  const note = formatNote(installed, available);

  return (
    <RuntimeSectionShell>
      <div className="flex flex-col gap-3 rounded-lg border border-border/50 bg-card p-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-prose text-sm text-muted-foreground">
            {summary(state, installed, available, installedError)}
            {note && ` ${note}`}
          </p>
          {state !== "unavailable" && (
            <Button
              type="button"
              size="sm"
              variant={state === "current" ? "outline" : "default"}
              disabled={busy}
              onClick={install}
            >
              {busy ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Download className="size-4" />
              )}
              {installLabel(state)}
            </Button>
          )}
        </div>
        {duplicates.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border/50 p-2">
            <p className="max-w-prose text-sm text-muted-foreground">
              <Plural
                value={duplicates.length}
                one="This game has # runtime file under a second spelling of a runtime folder. The engine reads both folders as one, so it may load the older copy of a file rather than the one coilbox wrote."
                other="This game has # runtime files under a second spelling of a runtime folder. The engine reads both folders as one, so it may load the older copy of a file rather than the one coilbox wrote."
              />
            </p>
            <DuplicateFolders root={root} onDone={refresh} />
          </div>
        )}
        <CapabilityPanel
          headline={capabilityHeadline(installed, conditions, actions)}
          conditions={conditions}
          actions={actions}
          installed={installed}
          available={available}
        />
        <ShippedMissions root={root} />
        <WrittenMissions root={root} />
      </div>
      {error && <p className="break-words text-sm text-destructive">{error}</p>}
    </RuntimeSectionShell>
  );
}
