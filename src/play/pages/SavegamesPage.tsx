import { Trans, useLingui } from "@lingui/react/macro";
import { Button, buttonVariants, cn } from "@picoframe/frame";
import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { GameSwitcher } from "@/components/GameSwitcher";
import { BUTTON_CLASS } from "../../campaign/pages/components/CampaignStage";
import { contentDeleteSave } from "../../content/bindings";
import {
  ErrorBanner,
  SkeletonList,
} from "../../content/pages/components/states";
import { describeError } from "../../i18n/uiError";
import { usePreferredTarget } from "../config";
import { useLaunchContent } from "../LaunchContentProvider";
import { usePlay } from "../PlayProvider";
import { type SaveEngine, saveRequirements } from "../saveResume";
import { openingCard, readSaveKey, writeSaveKey } from "../saveSelection";
import { useSaveCards } from "../useSaveCards";
import { useSaveResume } from "../useSaveResume";
import { useSaveWidget } from "../useSaveWidget";
import {
  EarlierSavesDrawer,
  rowCards,
} from "./components/saves/EarlierSavesDrawer";
import { SaveBackdrop } from "./components/saves/SaveBackdrop";
import { SaveShelf } from "./components/saves/SaveShelf";
import { SaveStage } from "./components/saves/SaveStage";
import { useSavePicture } from "./components/saves/useSavePicture";

/**
 * The Save games page (issue #6379): the newest save fills the page with its
 * map, and the other saves of its game are a shelf of cards along the foot, one
 * for each match. Resume starts the save on show.
 *
 * `save` in the address is the selected card, so a refresh keeps it and another
 * page can link to one. The list is read when the page opens, when Refresh is
 * pressed and when a game ends.
 *
 * A `.ssf` save resumes on the engine that wrote it, and the stage says what a
 * save needs, and offers the download, before Resume is pressed.
 */
export default function SavegamesPage() {
  const { t } = useLingui();
  const { groups, loading, error, refresh, ready } = useSaveCards();
  const { target } = usePreferredTarget();
  const { running, launchSave, savesRecorded } = usePlay();
  const { ensureContent } = useLaunchContent();
  const [params, setParams] = useSearchParams();

  // The file of the save being resumed, while a resume is under way.
  const [pending, setPending] = useState<string | null>(null);
  // The card whose earlier saves are open. Another card on show closes it, as
  // does the card going when its last save is deleted.
  const [earlierFor, setEarlierFor] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // The widget goes into the content folder the preferred engine reads, as the
  // blueprint widget's does.
  const widget = useSaveWidget(target?.dataDir);
  // Offered once the folder has been read and the widget is not in it.
  const canAddKey = widget.installed === false;

  const selected = openingCard(groups, params);
  const group = groups.find((g) => selected && g.cards.includes(selected));
  const shelf = group?.cards ?? [];
  const selectedKey = selected?.key;

  // The address replaces itself, so Back leaves the page rather than stepping
  // through everything looked at.
  const select = useCallback(
    (key: string) =>
      setParams((prev) => writeSaveKey(prev, key), { replace: true }),
    [setParams],
  );
  // The address names what the page opened on too, so a refresh finds it.
  const named = readSaveKey(params) === selectedKey;
  useEffect(() => {
    if (selectedKey && !named) select(selectedKey);
  }, [selectedKey, named, select]);

  // The list is read again when a game ends, because it may have saved.
  const wasRunning = useRef(running);
  useEffect(() => {
    if (wasRunning.current && !running) void refresh();
    wasRunning.current = running;
  }, [running, refresh]);

  // And again when the record of what that game saved has been written, because
  // the first read may come before it and show no time played (#6402).
  const recordedBefore = useRef(savesRecorded);
  useEffect(() => {
    if (recordedBefore.current !== savesRecorded) void refresh();
    recordedBefore.current = savesRecorded;
  }, [savesRecorded, refresh]);

  const stageRef = useRef<HTMLElement>(null);
  const shelfRef = useRef<HTMLDivElement>(null);

  /** Press the stage's first button, which is Resume. */
  const pressStage = () => stageRef.current?.querySelector("button")?.click();

  // On the window, because nothing has focus when the page opens. Any other
  // control that has focus keeps its own keys.
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)
      return;
    const from = e.target as Node;
    if (from !== document.body && !shelfRef.current?.contains(from)) return;
    if (e.key === "Enter") {
      e.preventDefault();
      pressStage();
      return;
    }
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step || !selected) return;
    e.preventDefault();
    const at = shelf.indexOf(selected) + step;
    const next = shelf[at];
    if (!next) return;
    select(next.key);
    shelfRef.current
      ?.querySelectorAll<HTMLElement>("li[data-card] > button")
      [at]?.focus({ preventScroll: true });
  };
  const latestKey = useRef(onKey);
  latestKey.current = onKey;
  useEffect(() => {
    const listen = (e: KeyboardEvent) => latestKey.current(e);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);

  // The earlier saves of the selected card are decided as the shelf's are. The
  // first row is the card, which the shelf already has.
  const rows = selected ? rowCards(selected) : [];
  const resumes = useSaveResume([...shelf, ...rows.slice(1)], selected);
  const resumeState = selected ? resumes.get(selected.key) : undefined;

  /** Start this save of the selected card on this engine. */
  const resumeOn = async (engine: SaveEngine, entry = selected?.newest) => {
    if (!selected || !entry) return;
    const { save } = entry;
    setPending(save.path);
    setActionError(null);
    try {
      const res = await launchSave({
        savePath: save.path,
        executable: engine.executable,
        dataDir: engine.dataDir,
        about: {
          screen: `/play/savegames?${writeSaveKey(new URLSearchParams(), selected.key)}`,
          map: save.mapName,
        },
      });
      if (res.exitCode && res.exitCode !== 0) {
        const exitCode = res.exitCode;
        setActionError(t`Engine exited with code ${exitCode}.`);
      }
    } catch (e) {
      setActionError(describeError(e));
    } finally {
      setPending(null);
    }
  };

  const resume = async () => {
    if (resumeState?.kind === "ready") await resumeOn(resumeState.engine);
  };

  const download = async () => {
    if (!selected || resumeState?.kind !== "needs") return;
    const { folder } = selected.newest;
    setActionError(null);
    const check = await ensureContent({
      requirements: saveRequirements(resumeState.needs),
      target: resumeState.engine ?? null,
      title: t`Download what this save needs`,
    });
    if (!check.ready) return;
    // The engine the check hands back may live in another content folder, such
    // as one the download went to. A save never runs on an engine from another.
    if (check.target.dataDir !== folder) {
      setActionError(
        t`The engine this save needs is not installed in the folder the save is in.`,
      );
      return;
    }
    await resumeOn(check.target);
  };

  /** Delete these saves of the selected card. */
  const remove = async (paths: string[]) => {
    if (!selected) return;
    setActionError(null);
    // A card left with no save goes, and the next card on the shelf takes its
    // place. A card left with some shows its next newest.
    const at = shelf.indexOf(selected);
    const next =
      paths.length < selected.saves.length
        ? undefined
        : (shelf[at + 1] ?? shelf[at - 1]);
    let deleted = 0;
    try {
      for (const path of paths) {
        await contentDeleteSave({ path });
        deleted += 1;
      }
    } catch (e) {
      setActionError(describeError(e));
    }
    if (deleted === paths.length && next) select(next.key);
    // What was deleted before a failure is gone, so the list is read again.
    if (deleted > 0) await refresh();
  };

  const picture = useSavePicture(selected?.newest.save.mapName);

  return (
    <div className="relative isolate flex min-h-full flex-col">
      <h1 className="sr-only">
        <Trans>Save games</Trans>
      </h1>
      <div className="relative z-10 flex flex-col gap-2 px-4 pt-4 empty:hidden">
        {error && <ErrorBanner message={error} />}
        {actionError && <ErrorBanner message={actionError} />}
        {widget.error && <ErrorBanner message={widget.error} />}
      </div>
      {!ready ? (
        <div className="p-4">
          <SkeletonList />
        </div>
      ) : (
        <div className="relative flex flex-1 flex-col">
          {/* Lifted over the backdrop, which is drawn after it. */}
          <div className="relative z-10 flex items-center">
            <div className="min-w-0 flex-1">
              <GameSwitcher
                chips={groups.map((g) => ({
                  key: g.game ?? "",
                  game: g.game,
                  inProgress: false,
                }))}
                selectedKey={group ? (group.game ?? "") : undefined}
                onSelect={(key) => {
                  const first = groups.find((g) => (g.game ?? "") === key)
                    ?.cards[0];
                  if (first) select(first.key);
                }}
              />
            </div>
            <div className="mr-6 flex items-center gap-2">
              {/* With no saves, the stage offers it instead. */}
              {selected && canAddKey && (
                <Button
                  variant="outline"
                  size="sm"
                  className="bg-background/65"
                  onClick={() => void widget.add()}
                  disabled={widget.adding}
                >
                  {widget.adding
                    ? t`Adding…`
                    : t`Add save keybind Ctrl + Shift + F8`}
                </Button>
              )}
              <Button
                variant="outline"
                size="icon"
                className="bg-background/65"
                onClick={() => void refresh()}
                disabled={loading}
                aria-label={t`Refresh`}
              >
                <RefreshCw
                  className={cn(
                    "size-4",
                    loading && "animate-spin motion-reduce:animate-none",
                  )}
                  aria-hidden
                />
              </Button>
            </div>
          </div>
          <SaveBackdrop picture={picture} />
          {selected ? (
            <SaveStage
              ref={stageRef}
              card={selected}
              resume={resumeState ?? { kind: "checking" }}
              running={running}
              pending={pending !== null}
              onResume={() => void resume()}
              onDownload={() => void download()}
              onEarlier={() => setEarlierFor(selected.key)}
              onDelete={() => remove([selected.newest.save.path])}
            />
          ) : (
            <EmptyStage
              keyAdded={widget.installed === true}
              canAddKey={canAddKey}
              adding={widget.adding}
              onAddKey={() => void widget.add()}
            />
          )}
          {selected && (
            <EarlierSavesDrawer
              open={earlierFor === selected.key}
              onOpenChange={(open) => !open && setEarlierFor(null)}
              card={selected}
              rows={rows.map((r) => ({
                entry: r.newest,
                resume: resumes.get(r.key) ?? { kind: "checking" },
              }))}
              running={running}
              pending={pending}
              onResume={(entry, engine) => void resumeOn(engine, entry)}
              onDelete={remove}
            />
          )}
          {selected && (
            <SaveShelf
              // A new row per game, so it does not slide between two games' cards.
              key={`shelf:${group?.game ?? ""}`}
              ref={shelfRef}
              cards={shelf}
              selectedKey={selected.key}
              resumes={resumes}
              onSelect={select}
            />
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The stage when nothing is saved: how to save, and where to start a game. With
 * the save widget in the content folder the key does it. Without, the chat
 * command does, and the last button adds the widget.
 */
function EmptyStage({
  keyAdded,
  canAddKey,
  adding,
  onAddKey,
}: {
  keyAdded: boolean;
  canAddKey: boolean;
  adding: boolean;
  onAddKey: () => void;
}) {
  const { t } = useLingui();
  return (
    <section
      aria-label={t`No saved games yet`}
      className="relative flex max-w-lg flex-1 flex-col justify-end gap-4 px-6 py-4"
    >
      <h2 className="font-display text-4xl font-semibold leading-tight">
        <Trans>No saved games yet</Trans>
      </h2>
      <p className="text-base text-foreground/85">
        {keyAdded ? (
          <Trans>
            Press <Key>Ctrl</Key> <Key>Shift</Key> <Key>F8</Key> in a game to
            save it.
          </Trans>
        ) : (
          <Trans>Type /save and a name in a game's chat to save it.</Trans>
        )}
      </p>
      <div className="flex min-h-11 flex-wrap gap-3">
        <Link
          to="/play/skirmish"
          className={cn(buttonVariants({ variant: "secondary" }), BUTTON_CLASS)}
        >
          <Trans>Singleplayer</Trans>
        </Link>
        <Link
          to="/campaign"
          className={cn(buttonVariants({ variant: "secondary" }), BUTTON_CLASS)}
        >
          <Trans>Campaigns</Trans>
        </Link>
        {canAddKey && (
          <Button
            variant="secondary"
            className={BUTTON_CLASS}
            onClick={onAddKey}
            disabled={adding}
          >
            {adding ? t`Adding…` : t`Add save keybind Ctrl + Shift + F8`}
          </Button>
        )}
      </div>
    </section>
  );
}

/** A key as the engine names it, drawn as a key. */
function Key({ children }: { children: string }) {
  return (
    <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-sm">
      {children}
    </kbd>
  );
}
