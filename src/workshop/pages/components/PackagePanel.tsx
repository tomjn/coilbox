/**
 * Package the open project as a `.sdz` somebody else can play (issue #1283),
 * or pack it across a game's numbered tweak slots for somebody else's lobby
 * (issue #1277).
 *
 * The two are kept as one toolbar control rather than two. Both are "hand
 * this project to somebody who is not at this machine" and both need the
 * same preflight gate first, and the toolbar had already grown a checks
 * control, Lua, Test and Package by the time this was written (issue #2748).
 * A fifth button for a second export route would have made that worse for a
 * feature most projects will never reach for (most players are not hosting
 * their own lobby), so the tweak-slot route is a second mode inside this
 * drawer instead, chosen with the toggle at its top. The default mode and
 * every element the existing tests look for are unchanged: opening the
 * drawer still shows the mutator export first.
 *
 * The Test button (`PlayLocallyButton.tsx`) writes into
 * `WORKSHOP_MUTATOR_FOLDER`, a name coilbox owns on purpose: testing twice
 * reuses the one folder, and deleting it undoes everything that route ever
 * wrote. Handing a mutator to somebody else is the opposite case. It needs a
 * name the author chose, which the project's own name already is, and a
 * version that changes, because two people playing different builds under
 * the same archive name is a sync error rather than an error message. So
 * this drawer shows the version as a fact about the export rather than a box
 * to type in, and bumps it every time a package actually gets written.
 *
 * Preflight runs before anything is written, the same guard
 * `PlayLocallyButton` uses before a local launch: a blocker here would reach
 * whoever downloads the file broken, which is exactly the case issue #2748's
 * checks control exists to stop before it leaves the app. The Rust command
 * checks again regardless, since a file going out to other people is not a
 * check worth trusting to the frontend alone. The tweak-slot mode runs the
 * same gate before packing, for the same reason: a lobby chat line is going
 * out to other people too.
 *
 * The drawer is now the project's Package section (issue #3111), a page of
 * its own, with the generated Lua beside the export rather than behind a
 * header button of its own (issue #3101). It is the Lua for whatever the
 * export is restricted to, since that is what would ship. Both export modes
 * pack the same compiled output, so one view covers both.
 */
import { t as coreT, plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { join } from "@tauri-apps/api/path";
import { ask, open, save } from "@tauri-apps/plugin-dialog";
import { Check, Copy, Package } from "lucide-react";
import { useMemo, useState } from "react";
import { OptionSelect } from "@/components/OptionSelect";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { ConfigOption } from "@/content/bindings";
import { useUnitsyncScan } from "@/content/config";
import { describeError, parseUiError, UI_ERROR_CODES } from "@/i18n/uiError";
import { usePreferredTarget } from "@/play/config";
import type { UnitClones } from "../../clones";
import {
  collectionTree,
  collectionUnits,
  restrictEditsToUnits,
} from "../../collections";
import { useCompiledProject } from "../../compile";
import { tweakSlotsUncheckedNote } from "../../deliveryRoutes";
import {
  gameNotFoundNote,
  settledSummary,
  settleTypedValues,
  settleTypedValuesTweaks,
} from "../../loadsAs";
import {
  packagedMutatorFileName,
  packagedSddFolderName,
  workshopPackageMutator,
} from "../../package";
import { workshopPreflight } from "../../preflight";
import type { ModProject } from "../../project";
import { compilesVerbatim } from "../../readOnlyLua";
import {
  type TweakSlotPack,
  tweakSlotFit,
  workshopPackTweakSlots,
} from "../../tweakPack";
import type { EquippedWeapons, WeaponLibrary } from "../../weaponLibrary";
import { CompiledLuaPanel } from "./CompiledLuaPanel";

type Phase =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "settling" }
  | { state: "packaging" }
  | { state: "done"; path: string; version: number; typedNote: string | null }
  | { state: "failed"; message: string };

type ExportMode = "mutator" | "tweak-slots";

/** The mutator mode's own output shape: a zipped `.sdz` archive, or an
 *  unpacked `.sdd` folder for a game kept as a loose directory under version
 *  control (issue #3160). */
type ExportShape = "sdz" | "sdd";

type TweakSlotPhase =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "settling" }
  | { state: "packing" }
  | { state: "done"; pack: TweakSlotPack; typedNote: string | null }
  | { state: "failed"; message: string };

/** The tweak-slot mode's phase, and which project and collection it is for. The
 *  lines are only right for that one. */
interface TweakSlotRun {
  key: string;
  phase: TweakSlotPhase;
}

/** What to say when preflight found blockers. `forLobby` is the tweak-slot
 *  route, where the line goes out in a lobby's chat. */
function blockersMessage(blockers: string[], forLobby: boolean): string {
  const [first, ...rest] = blockers;
  const more = rest.length;
  const lead = forLobby
    ? plural(blockers.length, {
        one: `# blocker would reach the lobby broken: ${first}`,
        other: `# blockers would reach the lobby broken: ${first}`,
      })
    : plural(blockers.length, {
        one: `# blocker would reach whoever plays this broken: ${first}`,
        other: `# blockers would reach whoever plays this broken: ${first}`,
      });
  return more > 0 ? coreT`${lead} (and ${more} more)` : lead;
}

/** One press to put a line on the clipboard. Local to this file rather than
 *  shared, matching the copy button `LuaTableValue.tsx` already rolls for
 *  itself: small enough that a shared component would cost more to find and
 *  read than to repeat. */
function CopyLineButton({ value, slot }: { value: string; slot: string }) {
  const { t } = useLingui();
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="h-6 shrink-0 gap-1 px-2"
      aria-label={t`Copy ${slot}`}
      onClick={() => {
        navigator.clipboard
          .writeText(value)
          .then(() => setCopied(true))
          .catch(() => {});
      }}
    >
      {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
      {copied ? t`Copied` : t`Copy`}
    </Button>
  );
}

/**
 * Whether packing needed more of one kind of slot than the game declares
 * (issue #1277's "say so before the export rather than after"), plus every
 * chunk that could not be placed at all regardless of the game's own count.
 */
function TweakFitWarning({
  pack,
  routeOptions,
}: {
  pack: TweakSlotPack;
  routeOptions: ConfigOption[] | undefined;
}) {
  const { t } = useLingui();
  const fit = tweakSlotFit(pack, routeOptions ?? []);
  const available = fit.available;
  const messages: string[] = [];
  if (!fit.fits) {
    messages.push(
      plural(fit.needed, {
        one: `This pack needs # tweakdefs slot, but this game only declares ${available}.`,
        other: `This pack needs # tweakdefs slots, but this game only declares ${available}.`,
      }),
    );
  }
  for (const title of pack.oversized) {
    messages.push(
      t`${title} would exceed the per-slot limit even alone in an empty slot, so it was left out.`,
    );
  }
  for (const title of pack.unplaced) {
    messages.push(
      t`${title} would have fit a slot on its own, but every slot the game exposes was already used, so it was left out.`,
    );
  }
  if (messages.length === 0) return null;
  return (
    <ul className="flex list-disc flex-col gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 pl-6 text-xs text-amber-700 dark:text-amber-400">
      {messages.map((message) => (
        <li key={message}>{message}</li>
      ))}
    </ul>
  );
}

/**
 * The numbered tweak-slot export mode: pack the project across numbered
 * tweak slots and show one `!bset` line per slot, each with its own copy
 * button. Nothing is written by coilbox itself: pasting a line into the
 * target lobby's chat is the player's own action, since a player who is not
 * hosting has no other way to set the mod option (see this file's own doc
 * comment).
 */
function TweakSlotExportSection({
  project,
  runKey,
  latest,
  setLatest,
  routeOptions,
  game,
  scanFailure,
}: {
  project: ModProject;
  /** Which project and collection `project` is, as `TweakSlotRun` keeps it. */
  runKey: string;
  /** Held by the panel, so the lines are still there after a look at the other
   *  export (issue #6853). */
  latest: TweakSlotRun;
  setLatest: (run: TweakSlotRun) => void;
  routeOptions: ConfigOption[] | undefined;
  /** Why the scan could not list the game, or `null` when it could. */
  scanFailure: string | null;
  /** Where to load the game to check typed values (issue #3092), or `null`
   *  when it is not installed here. */
  game: { enginePath: string; dataDir: string; archive: string } | null;
}) {
  const { t } = useLingui();
  const running =
    latest.phase.state === "checking" ||
    latest.phase.state === "settling" ||
    latest.phase.state === "packing";
  // One pack at a time, whichever collection it is for, since each one loads
  // the game. What it ends with shows only beside what it was made from.
  const phase: TweakSlotPhase =
    running || latest.key === runKey ? latest.phase : { state: "idle" };
  const setPhase = (next: TweakSlotPhase) =>
    setLatest({ key: runKey, phase: next });

  async function run() {
    setPhase({ state: "checking" });
    try {
      const preflight = await workshopPreflight({ project });
      if (preflight.blockers.length > 0) {
        setPhase({
          state: "failed",
          message: blockersMessage(preflight.blockers, true),
        });
        return;
      }
      // A value the game's own Lua would turn into something else is
      // written as one they turn into the typed number, checked by loading
      // the game with these very slots (issue #3092).
      setPhase({ state: "settling" });
      const settled = game
        ? await settleTypedValuesTweaks({ ...game, project, route: "numbered" })
        : ({
            ok: false,
            message: gameNotFoundNote(project.gameName, scanFailure),
          } as const);
      setPhase({ state: "packing" });
      const pack = await workshopPackTweakSlots({
        project,
        written: settled.ok ? settled.settled.written : undefined,
      });
      setPhase({
        state: "done",
        pack,
        typedNote: settled.ok
          ? settledSummary(settled.settled)
          : settled.message,
      });
    } catch (error) {
      setPhase({
        state: "failed",
        message: describeError(error),
      });
    }
  }

  const lines = phase.state === "done" ? phase.pack.tweakdefs : [];
  const unchecked = tweakSlotsUncheckedNote(project.gameName);

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        <Trans>
          Packs this project into `!bset` lines for the game's numbered tweak
          slots. Paste each line into the target lobby's chat, in order, for a
          server that answers to `!bset` (a SPADS-based autohost).
        </Trans>
      </p>
      {unchecked ? (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {unchecked}
        </p>
      ) : null}
      <Button onClick={() => void run()} disabled={running}>
        <Package className="size-4" />
        {phase.state === "checking"
          ? t`Checking`
          : phase.state === "settling"
            ? t`Checking typed values against the game`
            : phase.state === "packing"
              ? t`Packing`
              : t`Pack for tweak slots`}
      </Button>

      {phase.state === "failed" ? (
        <p className="text-xs text-destructive">{phase.message}</p>
      ) : null}

      {phase.state === "done" ? (
        <div className="flex flex-col gap-3">
          <TweakFitWarning pack={phase.pack} routeOptions={routeOptions} />
          {phase.typedNote ? (
            <p className="text-xs text-muted-foreground">{phase.typedNote}</p>
          ) : null}
          {lines.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              <Trans>
                This project has nothing that packs into a tweak slot.
              </Trans>
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {lines.map((line, index) => (
                // Lines are stable for one pack result and never reordered.
                // biome-ignore lint/suspicious/noArrayIndexKey: see above
                <li key={index} className="flex items-start gap-2">
                  <code className="min-w-0 flex-1 break-all rounded bg-muted/40 px-2 py-1 text-xs">
                    {line}
                  </code>
                  <CopyLineButton value={line} slot={line.split(" ")[1]} />
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function PackagePanel({
  project,
  units,
  onPackaged,
  routeOptions,
  weaponDefs,
  library,
  equipped,
  clones,
}: {
  project: ModProject;
  /** The game's units with the project's own already in among them, the same
   *  set `UnitList` draws from. Needed to resolve a rule-based collection
   *  (issue #2656) into a concrete set for the export restriction below. */
  units: Record<string, Record<string, unknown>>;
  /** Called with the version a package was just written under, so the page
   *  can record it and offer the next number after this one. */
  onPackaged: (version: number) => void;
  /** The selected game's mod options, so the tweak-slot mode can compare what
   *  it packed against how many tweak slots the game actually declares.
   *  `undefined` while unread, in which case the tweak-slot mode is offered
   *  but cannot yet warn about a shortfall. */
  routeOptions?: ConfigOption[];
  /** The game's own weapon table, the project's weapon library and what is
   *  equipped where (issue #3085), so the export restriction's rule can match
   *  a `derivedStats.ts` number the same way `UnitPage`'s own filter does. */
  weaponDefs: Record<string, Record<string, unknown>>;
  library: WeaponLibrary;
  equipped: EquippedWeapons;
  clones: UnitClones;
}) {
  const { t } = useLingui();
  const [phase, setPhase] = useState<Phase>({ state: "idle" });
  const busy =
    phase.state === "checking" ||
    phase.state === "settling" ||
    phase.state === "packaging";
  const [mode, setMode] = useState<ExportMode>("mutator");
  const [tweakRun, setTweakRun] = useState<TweakSlotRun>({
    key: "",
    phase: { state: "idle" },
  });
  const [shape, setShape] = useState<ExportShape>("sdz");
  // The game, so typed values can be checked against it before packaging or
  // packing (issues #3059 and #3092).
  const { target } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const game = scan.data?.games.find((g) => g.name === project.gameName);

  // Restrict what gets compiled to one collection's units (issue #2654), or
  // "" for the whole project. Drawer-local rather than the page's own active
  // filter: what you are looking at while editing and what you choose to ship
  // are different questions, and answering "no" to the second should not
  // require clearing the first.
  const collections = project.edits.collections;
  const [restrictTo, setRestrictTo] = useState("");
  const restriction =
    restrictTo && collections
      ? collectionUnits(collections, restrictTo, {
          units,
          overrides: project.edits.overrides,
          weapons: { weaponDefs, library, equipped, clones },
        })
      : undefined;
  const scopedProject = useMemo(
    () =>
      restriction
        ? {
            ...project,
            edits: restrictEditsToUnits(project.edits, restriction),
          }
        : project,
    [project, restriction],
  );

  // The units as well as the collection, because a rule matches more of them
  // once the game has been read.
  const scopeKey = restriction
    ? `${restrictTo}:${[...restriction].sort().join(",")}`
    : "";
  const compiled = useCompiledProject(scopedProject, true, scopeKey);

  const nextVersion = (project.distributionVersion ?? 0) + 1;
  const projectName = project.name;
  const gameName = project.gameName;
  const bumpedFrom = project.distributionVersion;
  const writtenVersion = phase.state === "done" ? phase.version : 0;
  const nothingToPackage =
    !compiled.loading && (compiled.compiled?.files.length ?? 0) === 0;

  async function run() {
    if (!compiled.compiled || nothingToPackage) return;
    setPhase({ state: "checking" });
    try {
      // Nothing leaves the app unchecked (issue #1276), and a file handed to
      // somebody else is exactly the case a blocker should stop rather than
      // only flag (issue #2748).
      const preflight = await workshopPreflight({ project: scopedProject });
      if (preflight.blockers.length > 0) {
        setPhase({
          state: "failed",
          message: blockersMessage(preflight.blockers, false),
        });
        return;
      }

      let dest: string;
      if (shape === "sdd") {
        // A directory picker rather than a file save dialog, since an .sdd
        // is a folder the engine expects to find at that name (issue #3160).
        const parentDir = await open({
          title: t`Choose where to write the .sdd`,
          directory: true,
          multiple: false,
        });
        if (typeof parentDir !== "string") {
          setPhase({ state: "idle" });
          return;
        }
        dest = await join(
          parentDir,
          packagedSddFolderName(project, nextVersion),
        );
      } else {
        const picked = await save({
          title: t`Package tweak project`,
          defaultPath: packagedMutatorFileName(project, nextVersion),
          filters: [{ name: t`Mutator archive`, extensions: ["sdz"] }],
        });
        if (!picked) {
          setPhase({ state: "idle" });
          return;
        }
        dest = picked;
      }

      // A value the game's own Lua would turn into something else is written
      // as one it turns into the typed number, checked by loading the game
      // with these very files (issue #3059).
      setPhase({ state: "settling" });
      const settled =
        target && game
          ? await settleTypedValues({
              enginePath: target.enginePath,
              dataDir: target.dataDir,
              archive: game.primaryArchive.name,
              project: scopedProject,
            })
          : ({
              ok: false,
              message: gameNotFoundNote(project.gameName, scan.error),
            } as const);

      setPhase({ state: "packaging" });
      const packageArgs = {
        project: scopedProject,
        version: nextVersion,
        dest,
        format: shape,
        written: settled.ok ? settled.settled.written : undefined,
      };
      let written: Awaited<ReturnType<typeof workshopPackageMutator>>;
      try {
        written = await workshopPackageMutator(packageArgs);
      } catch (error) {
        // A folder picker offers no native "replace?" prompt the way the
        // save dialog already does for a `.sdz` on disk, so an existing
        // `.sdd` is confirmed here instead, then packaged again with the
        // author's go-ahead to clear it (this file's own doc comment).
        if (
          shape === "sdd" &&
          error instanceof Error &&
          parseUiError(error.message).code ===
            UI_ERROR_CODES.packageTargetExists
        ) {
          const replace = await ask(
            t`${dest} already exists. Replace it? Anything already there will be deleted first.`,
            { title: t`Replace existing folder?`, kind: "warning" },
          );
          if (!replace) {
            setPhase({ state: "idle" });
            return;
          }
          written = await workshopPackageMutator({
            ...packageArgs,
            overwrite: true,
          });
        } else {
          throw error;
        }
      }
      onPackaged(written.version);
      setPhase({
        state: "done",
        path: written.path,
        version: written.version,
        typedNote: settled.ok
          ? settledSummary(settled.settled)
          : settled.message,
      });
    } catch (error) {
      setPhase({
        state: "failed",
        message: describeError(error),
      });
    }
  }

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      <section className="flex flex-col gap-5">
        <p className="text-sm text-muted-foreground">
          {mode === "mutator"
            ? shape === "sdd"
              ? t`Write ${projectName} out as an unpacked .sdd folder for ${gameName}, for a game you keep as a loose directory under version control.`
              : t`Write ${projectName} out as a .sdz for ${gameName}, ready to hand to somebody else or upload.`
            : t`Pack ${projectName} across ${gameName}'s numbered tweak slots, for a lobby you are not hosting yourself.`}
        </p>
        {/* Which export to prepare. Kept ahead of everything else so
            switching modes never disturbs a run already under way in the
            other one: `phase` and `tweakRun` are separate and both held
            here, so flipping this back and forth does not lose either
            result. */}
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={mode}
          onValueChange={(v) => v && setMode(v as ExportMode)}
          aria-label={t`Which export to prepare`}
        >
          <ToggleGroupItem value="mutator">
            <Trans>Mutator archive</Trans>
          </ToggleGroupItem>
          <ToggleGroupItem value="tweak-slots">
            <Trans>Tweak slots</Trans>
          </ToggleGroupItem>
        </ToggleGroup>

        {/* The mutator mode's own output shape: a zipped .sdz somebody else
            can download and play, or the same compiled files written out as
            a loose .sdd folder for a game kept in version control (issue
            #3160). Only offered in mutator mode: the tweak-slot mode has no
            output shape of its own. */}
        {mode === "mutator" && (
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={shape}
            onValueChange={(v) => v && setShape(v as ExportShape)}
            aria-label={t`What shape to write the export as`}
          >
            <ToggleGroupItem value="sdz">
              <Trans>Archive (.sdz)</Trans>
            </ToggleGroupItem>
            <ToggleGroupItem value="sdd">
              <Trans>Folder (.sdd)</Trans>
            </ToggleGroupItem>
          </ToggleGroup>
        )}

        {/* Restrict what gets exported to one collection's units (issue
            #2654). Only offered once the project has a collection to name,
            so a project with none sees exactly what it saw before this
            existed. */}
        {collections && Object.keys(collections).length > 0 && (
          <OptionSelect
            value={restrictTo}
            onValueChange={setRestrictTo}
            options={[
              { value: "", label: t`Whole project` },
              ...collectionTree(collections).map((n) => ({
                value: n.collection.id,
                label: `${"— ".repeat(n.depth)}${n.collection.name}`,
              })),
            ]}
            size="sm"
            ariaLabel={t`Restrict this export to a collection`}
          />
        )}
        {restriction && project.readOnlyLua?.some(compilesVerbatim) ? (
          <p className="text-xs text-muted-foreground">
            <Trans>Includes all imported Lua, which can change any unit.</Trans>
          </p>
        ) : null}

        {mode === "tweak-slots" ? (
          nothingToPackage ? (
            <p className="text-xs text-muted-foreground">
              {restriction ? (
                <Trans>
                  This collection has no edits, so there is nothing to pack.
                </Trans>
              ) : (
                <Trans>
                  This project has no edits yet, so there is nothing to pack.
                </Trans>
              )}
            </p>
          ) : (
            <TweakSlotExportSection
              project={scopedProject}
              runKey={`${project.id}:${project.updatedAt}:${scopeKey}`}
              latest={tweakRun}
              setLatest={setTweakRun}
              routeOptions={routeOptions}
              scanFailure={scan.error}
              game={
                target && game
                  ? {
                      enginePath: target.enginePath,
                      dataDir: target.dataDir,
                      archive: game.primaryArchive.name,
                    }
                  : null
              }
            />
          )
        ) : (
          <>
            <div className="flex flex-col gap-1 rounded border border-border/60 px-3 py-2 text-sm">
              <span className="font-medium">
                <Trans>Version {nextVersion}</Trans>
              </span>
              <span className="text-xs text-muted-foreground">
                {bumpedFrom
                  ? t`Bumped from ${bumpedFrom} automatically. Two players on different builds of the same name is a sync error, so the number always moves on rather than being typed in.`
                  : t`This project has not been packaged before. Coilbox bumps this number itself on every export after this one, so a re-download never lands on the same version as a different build.`}
              </span>
            </div>

            <div className="flex flex-col gap-2 border-t border-border/60 pt-4">
              <Button
                onClick={() => void run()}
                disabled={busy || nothingToPackage}
              >
                <Package className="size-4" />
                {phase.state === "checking"
                  ? t`Checking`
                  : phase.state === "settling"
                    ? t`Checking typed values against the game`
                    : phase.state === "packaging"
                      ? shape === "sdd"
                        ? t`Writing the folder`
                        : t`Writing the archive`
                      : nothingToPackage
                        ? t`Nothing to package yet`
                        : shape === "sdd"
                          ? t`Save as .sdd…`
                          : t`Save as .sdz…`}
              </Button>
            </div>

            {nothingToPackage ? (
              <p className="text-xs text-muted-foreground">
                {restriction ? (
                  <Trans>
                    This collection has no edits, so there is nothing to
                    package.
                  </Trans>
                ) : (
                  <Trans>
                    This project has no edits yet, so there is nothing to
                    package.
                  </Trans>
                )}
              </p>
            ) : null}

            {phase.state === "failed" ? (
              <p className="text-xs text-destructive">{phase.message}</p>
            ) : null}

            {phase.state === "done" ? (
              <div className="flex flex-col gap-2 text-xs text-muted-foreground">
                <p>
                  <Trans>Wrote version {writtenVersion} to:</Trans>
                </p>
                <p className="break-all">
                  <code>{phase.path}</code>
                </p>
                {phase.typedNote ? <p>{phase.typedNote}</p> : null}
              </div>
            ) : null}
          </>
        )}
      </section>
      <CompiledLuaPanel
        project={project}
        state={compiled}
        scope={restriction ? collections?.[restrictTo]?.name : undefined}
      />
    </div>
  );
}
