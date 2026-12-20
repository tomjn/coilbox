import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { open } from "@tauri-apps/plugin-dialog";
import { File, FolderOpen, Link, Loader2 } from "lucide-react";
import { type ReactNode, useCallback, useId, useMemo, useState } from "react";
import { Label } from "@/components/ui/label";
import {
  contentOpenPath,
  contentWidgetFetch,
  contentWidgetPlan,
  type WidgetAddOutcome,
  type WidgetConflict,
  type WidgetPlan,
} from "@/content/bindings";
import { useReportHubInstall } from "@/hub/installCount";
import { describeError } from "@/i18n/uiError";
import { destinationsFor, namesToSwitch, nestedWarning } from "../addWidget";
import type { GameHandler } from "../widgetList";
import { addWidgetFiles, type FetchedFrom } from "../widgetSources";
import { switchAddedWidgets } from "../widgetSync";
import { HubWidgetListing } from "./HubWidgetListing";
import { CheckProblem } from "./WidgetUpdateMark";

type Added = Extract<WidgetAddOutcome, { kind: "added" }>;

/** What is being added: a pick from disk, or the file fetched from an address. */
interface Picked {
  /** The path planned and added. */
  source: string;
  from?: FetchedFrom;
  /** The hub listing this came from, when the address is the one it gave. */
  listing?: string;
}

/**
 * Add a widget from a `.lua` file, a folder or a zip (issue #1286), or from the
 * address of one (issue #5551). A hub link fills that address in from the
 * widget's listing (issue #5552).
 *
 * Picking reads what is in it. Adding copies it into the folder each game reads
 * and keeps its layout. A widget already there with the same name, or a file the
 * new ones would overwrite, is shown first and only replaced once the player
 * says so, with the old files copied aside.
 */
export function AddWidgetDrawer({
  widgetDir,
  writeDir,
  games,
  caseSensitive,
  game,
  setKey,
  hubWidget,
  onAdded,
}: {
  /** The content root, whose `LuaUI/` the widget is copied into. */
  widgetDir: string;
  /** The engine's write folder, where the games keep their widget config. */
  writeDir: string;
  games: readonly GameHandler[];
  caseSensitive: boolean;
  /** The game picked on the page, which the widget is added for alone. */
  game?: GameHandler;
  /** The set the page shows: a game's key, or `null` for the one every game
   *  uses. The widget is switched on there. */
  setKey: string | null;
  /** The id of the hub listing a link asked to add. */
  hubWidget?: string;
  /** Called after files are copied, so the page reads them. */
  onAdded: () => void;
}) {
  const { t } = useLingui();
  const reportInstall = useReportHubInstall("widgets");
  /** What the player picked or pasted. */
  const [shown, setShown] = useState<string | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [address, setAddress] = useState("");
  const addressId = useId();
  /** The address the hub listing gave, which the listing shows. */
  const [listed, setListed] = useState<string | null>(null);
  const takeListed = useCallback((url: string) => {
    setListed(url);
    // Anything typed while the listing was read is the player's.
    setAddress((typed) => typed || url);
  }, []);
  const [plan, setPlan] = useState<WidgetPlan | null>(null);
  const [conflicts, setConflicts] = useState<WidgetConflict[] | null>(null);
  const [added, setAdded] = useState<Added | null>(null);
  const [unwritten, setUnwritten] = useState<string[]>([]);
  const [error, setError] = useState<ReactNode>(null);
  const [busy, setBusy] = useState(false);

  const where = useMemo(
    () =>
      plan
        ? destinationsFor(games, {
            rml: plan.rml,
            caseSensitive,
            only: game?.game,
          })
        : null,
    [plan, games, caseSensitive, game],
  );
  const nested = useMemo(
    () =>
      plan && where ? nestedWarning(plan, games, where.destinations) : null,
    [plan, where, games],
  );

  /** Forget what was being added, then read what `find` answers with. `null`
   *  means it has already said why there is nothing to read. */
  const take = async (label: string, find: () => Promise<Picked | null>) => {
    setShown(label);
    setPicked(null);
    setPlan(null);
    setConflicts(null);
    setAdded(null);
    setUnwritten([]);
    setError(null);
    setBusy(true);
    try {
      const found = await find();
      if (!found) return;
      setPicked(found);
      setPlan(await contentWidgetPlan({ source: found.source }));
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const pick = async (directory: boolean) => {
    let path: string | string[] | null;
    try {
      path = await open({
        directory,
        multiple: false,
        title: directory ? t`Choose a widget folder` : t`Choose a widget`,
        filters: directory
          ? undefined
          : [{ name: t`Widget`, extensions: ["lua", "zip"] }],
      });
    } catch (e) {
      setError(describeError(e));
      return;
    }
    if (typeof path !== "string") return;
    const source = path;
    await take(source, async () => ({ source }));
  };

  const takeAddress = (url: string) =>
    take(url, async () => {
      const answer = await contentWidgetFetch({ url });
      if (answer.kind === "failed") {
        setError(<CheckProblem problem={answer.problem} />);
        return null;
      }
      if (answer.kind === "otherAddress") {
        const other = answer.updateUrl;
        setError(
          <Trans>
            The file's @updateURL line names another address. Paste that one
            instead: <span className="select-all font-mono">{other}</span>
          </Trans>,
        );
        return null;
      }
      const { source, sha256, etag } = answer;
      return {
        source,
        from: { url: answer.url, sha256, etag },
        // Only the address the listing gave counts. One the player typed instead
        // is not from the listing.
        listing: hubWidget && url === listed ? hubWidget : undefined,
      };
    });

  const add = async (replace: boolean) => {
    if (!picked || !plan || !where) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = await addWidgetFiles(
        {
          writeDir: widgetDir,
          source: picked.source,
          folders: where.destinations.map((d) => d.folder),
          replace,
        },
        picked.from,
      );
      if (outcome.kind === "conflicts") {
        setConflicts(outcome.conflicts);
        return;
      }
      const replaced = (conflicts ?? []).flatMap((c) =>
        c.reason === "name" && c.name !== null ? [c.name] : [],
      );
      setConflicts(null);
      setAdded(outcome);
      onAdded();
      // Replacing a widget of the same name is an update, which is not counted.
      if (replaced.length === 0) reportInstall(picked.listing);
      setUnwritten(
        await switchAddedWidgets({
          widgetDir,
          writeDir,
          games,
          key: setKey,
          names: namesToSwitch(outcome.widgets, replaced),
        }),
      );
      onAdded();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const target = game ? game.game : t`All games`;
  const folderList = added?.folders.join(", ") ?? "";
  const backupPath = added?.backup ?? "";
  const canAdd =
    !!plan &&
    !!where &&
    where.destinations.length > 0 &&
    plan.widgets.length > 0 &&
    !added &&
    !conflicts &&
    !busy;

  return (
    <div className="flex flex-col gap-4 overflow-auto p-4 text-sm">
      {hubWidget && <HubWidgetListing id={hubWidget} onAddress={takeListed} />}

      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => void pick(false)}
        >
          <File />
          <Trans>Choose a file or zip</Trans>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => void pick(true)}
        >
          <FolderOpen />
          <Trans>Choose a folder</Trans>
        </Button>
      </div>

      <form
        className="flex flex-col gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          const url = address.trim();
          if (url && !busy) void takeAddress(url);
        }}
      >
        <Label htmlFor={addressId}>
          <Trans>Address</Trans>
        </Label>
        <div className="flex gap-2">
          <Input
            id={addressId}
            className="min-w-0 flex-1"
            placeholder="https://"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
          <Button
            type="submit"
            variant="outline"
            size="sm"
            disabled={busy || !address.trim()}
          >
            <Link />
            <Trans>Add from address</Trans>
          </Button>
        </div>
      </form>

      {shown && shown !== listed && (
        <p className="break-all font-mono text-xs text-muted-foreground">
          {shown}
        </p>
      )}
      {busy && !plan && <Loader2 className="size-4 animate-spin" />}
      {error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}
        </p>
      )}

      {plan && where && !added && (
        <div className="flex flex-col gap-3">
          <ul className="flex flex-col gap-1">
            {plan.widgets.map((w) => (
              <li key={w.path} className="break-words">
                <span className="font-medium">{w.name ?? w.path}</span>
                {w.nested && (
                  <span className="text-muted-foreground">
                    {" "}
                    <Trans>in a subfolder</Trans>
                  </span>
                )}
                {w.error && (
                  <span className="block text-xs text-destructive">
                    {t`Could not read: ${w.error}`}
                  </span>
                )}
              </li>
            ))}
          </ul>

          {plan.tooDeep.length > 0 && (
            <p role="status" className="break-words text-xs text-destructive">
              <Plural
                value={plan.tooDeep.length}
                one="# file is more than one folder down, which no game loads:"
                other="# files are more than one folder down, which no game loads:"
              />{" "}
              {plan.tooDeep.join(", ")}
            </p>
          )}

          {where.destinations.length > 0 ? (
            <ul className="flex flex-col gap-1">
              {where.destinations.map((d) => (
                <li key={d.folder} className="break-words">
                  <span className="font-mono text-xs">{d.folder}</span>
                  <span className="block text-xs text-muted-foreground">
                    {d.games.join(", ")}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p role="status" className="text-muted-foreground">
              <Trans>No installed game with a folder for this widget.</Trans>
            </p>
          )}

          {where.skipped.map((s) => (
            <p
              key={s.game}
              role="status"
              className="break-words text-xs text-muted-foreground"
            >
              {s.reason === "unknown-handler"
                ? t`Coilbox does not recognise ${s.game}'s widget handler, so nothing is added for it.`
                : t`${s.game} has no folder for RmlUi widgets.`}
            </p>
          ))}

          {nested && (
            <p role="status" className="break-words text-xs text-destructive">
              <Plural
                value={nested.widgets.length}
                one="# widget sits in a subfolder, which these games do not load:"
                other="# widgets sit in a subfolder, which these games do not load:"
              />{" "}
              {nested.games.join(", ")}
            </p>
          )}

          {where.destinations.length > 0 && (
            <p className="text-muted-foreground">
              <Trans>Switched on for {target}, off everywhere else.</Trans>
            </p>
          )}

          {conflicts && (
            <div className="flex flex-col gap-2 rounded-md border border-border p-2">
              <p className="font-medium">
                <Trans>Replace what is already there?</Trans>
              </p>
              <ul className="flex flex-col gap-1">
                {conflicts.map((c) => (
                  <li key={c.path} className="break-all font-mono text-xs">
                    {c.path}
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">
                <Trans>
                  The old files are copied to the widget backups first.
                </Trans>
              </p>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => setConflicts(null)}
                >
                  <Trans>Cancel</Trans>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={() => void add(true)}
                >
                  <Trans>Replace</Trans>
                </Button>
              </div>
            </div>
          )}

          {!conflicts && (
            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                disabled={!canAdd}
                onClick={() => void add(false)}
              >
                {busy ? <Loader2 className="animate-spin" /> : null}
                <Trans>Add widget</Trans>
              </Button>
            </div>
          )}
        </div>
      )}

      {added && (
        <div className="flex flex-col gap-2">
          <p role="status">
            <Trans>Added to {folderList}.</Trans>
          </p>
          {added.backup && (
            <div className="flex items-center justify-between gap-2">
              <p className="break-all text-xs text-muted-foreground">
                <Trans>The old files are in {backupPath}</Trans>
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  if (added.backup)
                    contentOpenPath({ path: added.backup }).catch(() => {});
                }}
              >
                <FolderOpen />
                <Trans>Open</Trans>
              </Button>
            </div>
          )}
          {unwritten.map((line) => (
            <p key={line} className="break-words text-xs text-destructive">
              {t`Could not save the setting for ${line}`}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
