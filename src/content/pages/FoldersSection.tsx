import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { open } from "@tauri-apps/plugin-dialog";
import { AlertCircle, FolderPlus, Loader2, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { HelpPopover } from "@/components/HelpPopover";
import { SettingList, SettingRow } from "@/components/SettingRow";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { describeError } from "@/i18n/uiError";
import {
  useDefaultWriteRoot,
  useDownloadsConfig,
  useWriteRootPath,
} from "../../downloads/config";
import { backfillWriteRootId } from "../../downloads/writeRoot";
import {
  type ContentState,
  contentAddRoot,
  contentCreateStandardRoot,
  contentOpenPath,
  contentRemoveRoot,
  contentRescan,
  contentScanRoot,
  contentSetReadOnly,
} from "../bindings";
import { useContentPrefs, useContentState, useSetupStatus } from "../config";
import { DownloadFolders } from "./components/DownloadFolders";
import { FolderRow } from "./components/FolderRow";

const msg = (e: unknown): string => describeError(e);

/**
 * Content Folders settings section: where new content is downloaded to, the
 * tracked Spring/Recoil data roots in one divided list (rescan, manual add with
 * an "Add anyway" override, per-root rescan and remove), and the detection
 * preferences. The frame renders the section
 * title, so this is the body only.
 */
export default function FoldersSection() {
  const { t } = useLingui();
  const { state, setState, loading, error } = useContentState();
  const [prefs, setPrefs] = useContentPrefs();
  const [rescanning, setRescanning] = useState(false);
  const [busyRoot, setBusyRoot] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [addError, setAddError] = useState<{
    path: string;
    message: string;
  } | null>(null);
  // Store the next added folder as a path relative to the app dir (portable).
  const [addPortable, setAddPortable] = useState(false);
  const { needsFolder, standardPath } = useSetupStatus();
  const ensureWriteRoot = useDefaultWriteRoot();
  const [downloads, setDownloads] = useDownloadsConfig();

  const doRescan = useCallback(async () => {
    setRescanning(true);
    setActionError(null);
    try {
      const { state } = await contentRescan({
        withCounts: true,
        includeZerok: prefs.probeZeroK,
      });
      setState(state);
    } catch (e) {
      setActionError(msg(e));
    } finally {
      setRescanning(false);
    }
  }, [prefs.probeZeroK, setState]);

  // First-run detection: rescan once if there's no prior snapshot.
  const autoScanned = useRef(false);
  useEffect(() => {
    if (autoScanned.current || loading || !state) return;
    if (state.lastScanAt == null && prefs.autoScanOnStartup) {
      autoScanned.current = true;
      doRescan();
    }
  }, [loading, state, prefs.autoScanOnStartup, doRescan]);

  const pickAndAdd = async () => {
    setActionError(null);
    let picked: Awaited<ReturnType<typeof open>>;
    try {
      picked = await open({
        directory: true,
        multiple: false,
        title: t`Select a Spring/Recoil data folder`,
      });
    } catch (e) {
      setActionError(msg(e));
      return;
    }
    if (typeof picked !== "string") return;
    try {
      const { state } = await contentAddRoot({
        path: picked,
        portable: addPortable,
      });
      setState(state);
      ensureWriteRoot(state);
      setAddError(null);
    } catch (e) {
      setAddError({ path: picked, message: msg(e) });
    }
  };

  const createStandard = async () => {
    setActionError(null);
    try {
      const { state } = await contentCreateStandardRoot(undefined);
      setState(state);
      ensureWriteRoot(state);
    } catch (e) {
      setActionError(msg(e));
    }
  };

  const addAnyway = async () => {
    if (!addError) return;
    setActionError(null);
    try {
      const { state } = await contentAddRoot({
        path: addError.path,
        force: true,
        portable: addPortable,
      });
      setState(state);
      ensureWriteRoot(state);
    } catch (e) {
      setActionError(msg(e));
    } finally {
      setAddError(null);
    }
  };

  const rescanRoot = async (path: string) => {
    setBusyRoot(path);
    setActionError(null);
    try {
      const { root } = await contentScanRoot({ path });
      setState((s: ContentState | null) =>
        s
          ? { ...s, roots: s.roots.map((r) => (r.id === root.id ? root : r)) }
          : s,
      );
    } catch (e) {
      setActionError(msg(e));
    } finally {
      setBusyRoot(null);
    }
  };

  const removeRoot = async (path: string) => {
    setActionError(null);
    const removedId = state?.roots.find((r) => r.path === path)?.id;
    try {
      const { state } = await contentRemoveRoot({ path });
      setState(state);
      // Removing the default folder would leave downloads nowhere to go, as a
      // default naming an unlisted folder is kept for a drive that is not
      // plugged in. This one was removed on purpose, so move to another.
      if (removedId && downloads.writeRootId === removedId) {
        setDownloads({
          ...downloads,
          writeRootId: backfillWriteRootId(state.roots, undefined),
        });
      }
    } catch (e) {
      setActionError(msg(e));
    }
  };

  const setReadOnly = async (path: string, readOnly: boolean) => {
    setActionError(null);
    try {
      const { state } = await contentSetReadOnly({ path, readOnly });
      setState(state);
      ensureWriteRoot(state);
    } catch (e) {
      setActionError(msg(e));
    }
  };

  const openRoot = (path: string) => {
    contentOpenPath({ path }).catch((e) => setActionError(msg(e)));
  };

  const roots = state?.roots ?? [];
  // Where downloads go right now, after any fallback, so each folder's badges
  // say what a download would do and not only what was picked.
  const defaultPath = useWriteRootPath();
  const gamesPath = useWriteRootPath("games");
  const mapsPath = useWriteRootPath("maps");
  const receives = (path: string): string[] => [
    ...(path === defaultPath ? [t`new content goes here`] : []),
    ...(path === gamesPath && path !== defaultPath
      ? [t`new games go here`]
      : []),
    ...(path === mapsPath && path !== defaultPath ? [t`new maps go here`] : []),
  ];

  const createStandardButton = standardPath && (
    <Button
      type="button"
      size="sm"
      className="h-auto max-w-full whitespace-normal py-2 [overflow-wrap:anywhere]"
      onClick={createStandard}
    >
      <FolderPlus className="size-4" />
      <Trans>Create folder at {standardPath}</Trans>
    </Button>
  );

  return (
    <div className="flex flex-col gap-10">
      <DownloadFolders roots={roots} />

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">
            <Trans>Folders</Trans>
          </h2>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5">
              <Checkbox
                id="add-folder-portable"
                checked={addPortable}
                onCheckedChange={(v) => setAddPortable(v === true)}
              />
              <Label
                htmlFor="add-folder-portable"
                className="cursor-pointer text-xs font-normal text-muted-foreground"
              >
                <Trans>Add as portable</Trans>
              </Label>
              <HelpPopover label={t`About portable folders`}>
                <p>
                  <Trans>
                    A portable folder is saved relative to the app, so it moves
                    with a portable install. It must be inside the app folder.
                  </Trans>
                </p>
              </HelpPopover>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={pickAndAdd}
            >
              <FolderPlus className="size-4" />
              <Trans>Add folder</Trans>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={rescanning}
              onClick={doRescan}
            >
              {rescanning ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <RefreshCw className="size-4" />
              )}
              <Trans>Rescan</Trans>
            </Button>
          </div>
        </div>

        {(error || actionError) && (
          <Alert variant="destructive">
            <AlertCircle />
            <AlertDescription className="select-text break-words">
              {error ?? actionError}
            </AlertDescription>
          </Alert>
        )}

        {addError && (
          <Alert variant="warning" className="flex flex-col gap-2">
            <span className="break-words">{addError.message}</span>
            <span className="break-all font-mono text-xs text-muted-foreground">
              {addError.path}
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={addAnyway}
              >
                <Trans>Add anyway</Trans>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setAddError(null)}
              >
                <Trans>Cancel</Trans>
              </Button>
            </div>
          </Alert>
        )}

        {loading && !state ? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-20 rounded-md border border-border/50 bg-card" />
            <Skeleton className="h-20 rounded-md border border-border/50 bg-card" />
          </div>
        ) : roots.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed p-10 text-center">
            <p className="text-sm text-muted-foreground">
              <Trans>
                No content folders found yet. Rescan to detect standard
                locations, or add one manually.
              </Trans>
            </p>
            <div className="flex items-center gap-2">
              {createStandardButton}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={pickAndAdd}
              >
                <FolderPlus className="size-4" />
                <Trans>Add folder</Trans>
              </Button>
            </div>
          </div>
        ) : (
          <>
            <ul className="divide-y divide-border rounded-md border border-border">
              {roots.map((root) => (
                <FolderRow
                  key={root.id}
                  root={root}
                  receives={receives(root.path)}
                  busy={busyRoot === root.path}
                  onRescan={rescanRoot}
                  onRemove={removeRoot}
                  onSetReadOnly={setReadOnly}
                  onOpen={openRoot}
                />
              ))}
            </ul>
            {needsFolder && <div>{createStandardButton}</div>}
          </>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold">
          <Trans>Detection</Trans>
        </h2>
        <SettingList>
          <SettingRow
            id="scan-on-startup"
            label={t`Scan on startup`}
            helpLabel={t`About scanning on startup`}
            help={
              <p>
                <Trans>
                  When coilbox starts, it looks for content folders if it has
                  none yet, then reads the games and maps so the library opens
                  quickly.
                </Trans>
              </p>
            }
          >
            <Switch
              id="scan-on-startup"
              checked={prefs.autoScanOnStartup}
              onCheckedChange={(v) =>
                setPrefs({ ...prefs, autoScanOnStartup: v === true })
              }
            />
          </SettingRow>
          <SettingRow
            id="probe-zero-k"
            label={t`Look for Zero-K on Steam`}
            helpLabel={t`About looking for Zero-K`}
            help={
              <p>
                <Trans>
                  A rescan also checks Steam's install folders for Zero-K.
                </Trans>
              </p>
            }
          >
            <Switch
              id="probe-zero-k"
              checked={prefs.probeZeroK}
              onCheckedChange={(v) =>
                setPrefs({ ...prefs, probeZeroK: v === true })
              }
            />
          </SettingRow>
          <SettingRow
            id="fetch-lists-in-background"
            label={t`Fetch download lists in the background`}
            helpLabel={t`About fetching download lists`}
            help={
              <p>
                <Trans>
                  Loads the map, game and engine lists after launch. Turn this
                  off on a metered connection.
                </Trans>
              </p>
            }
          >
            <Switch
              id="fetch-lists-in-background"
              checked={prefs.fetchListsInBackground !== false}
              onCheckedChange={(v) =>
                setPrefs({ ...prefs, fetchListsInBackground: v === true })
              }
            />
          </SettingRow>
        </SettingList>
      </section>
    </div>
  );
}
