import { t as coreT } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { relaunch } from "@tauri-apps/plugin-process";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { describeError } from "@/i18n/uiError";
import { primeScan, useScanTargetSelection } from "../content/config";
import type { LibraryGame } from "../content/library";
import { releaseIsNew } from "../content/updates";
import { useUpdates } from "../content/useUpdates";
import { useWriteRootPath } from "../downloads/config";
import { useDownloadQueue } from "../downloads/DownloadQueueProvider";
import type { ProgressSource } from "../downloads/pages/components/ProgressBar";
import { notify } from "../notify/notify";
import { getProfile, getProfileRoot } from "../profile/profile";
import { dlGithubLatestRelease, type ReleaseInfo } from "./bindings";

/** True for a game archive (`.sdz`/`.sd7`) release asset. */
function isArchive(name: string): boolean {
  return /\.(sdz|sd7)$/i.test(name);
}

/** The distribution profile's bundled-profile asset, by convention. */
const PROFILE_ASSET = "profile.json";

interface GameUpdatesContextValue {
  /** The profile's update repo ("owner/name"), or null when unset. */
  repo: string | null;
  /** The latest release, once fetched. */
  release: ReleaseInfo | null;
  checking: boolean;
  /** Why the last check failed, cleared when the next one starts. */
  checkError: string | null;
  /** Why the last install failed, cleared when the next one starts. */
  installError: string | null;
  /** A newer game archive is available (release archive not yet installed). */
  updateAvailable: boolean;
  /**
   * The installed games include the latest release. False until both the
   * release and the disk listing have been read, as either could say otherwise.
   */
  upToDate: boolean;
  /**
   * Everything with a newer version: the profile game, other games and a newer
   * engine. The topbar badge shows this.
   */
  updateCount: number;
  /** A name for each of those, in the same order the badge links to them. */
  updateNames: string[];
  /** Where the badge goes: the first place that has something to update. */
  updateTo: string;
  installing: boolean;
  /** Every game in the library, so a game picker can offer an update for the
   *  game on its tile. Leaves out the profile's own game, which `install`
   *  updates. */
  libraryGames: LibraryGame[];
  /** Install of the current release finished this session. */
  installed: boolean;
  /** The release also carried an updated profile.json — restart to apply it. */
  profileUpdated: boolean;
  /** Filename currently downloading, for the progress label. */
  currentFile: string | null;
  /** The queue item for the file being fetched, for its progress bar. */
  download: ProgressSource | null;
  runCheck: () => Promise<void>;
  install: () => Promise<void>;
  restart: () => Promise<void>;
}

const GameUpdatesContext = createContext<GameUpdatesContextValue | null>(null);

/** Game-updates state, or null outside <GameUpdatesProvider>, for a component
 *  that also renders where there is none. */
export function useGameUpdatesIfAny(): GameUpdatesContextValue | null {
  return useContext(GameUpdatesContext);
}

/** Access game-updates state. Must be used within <GameUpdatesProvider>. */
export function useGameUpdates(): GameUpdatesContextValue {
  const ctx = useContext(GameUpdatesContext);
  if (!ctx)
    throw new Error("useGameUpdates must be used within GameUpdatesProvider");
  return ctx;
}

export function GameUpdatesProvider({ children }: { children: ReactNode }) {
  const { t } = useLingui();
  const repo = getProfile().release?.repo ?? null;
  const writePath = useWriteRootPath("games");
  const { selected } = useScanTargetSelection();

  const [release, setRelease] = useState<ReleaseInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  // The tag of the release installed this session, so that one published later
  // does not read as installed too.
  const [installedTag, setInstalledTag] = useState<string | null>(null);
  const installed = installedTag !== null && installedTag === release?.tag;
  const [profileUpdated, setProfileUpdated] = useState(false);
  const [currentFile, setCurrentFile] = useState<string | null>(null);
  // The queue item for the file being fetched right now, so the settings page's
  // progress bar reads the queue rather than a second copy of the same numbers.
  const { enqueue, waitFor, items } = useDownloadQueue();
  const [queueId, setQueueId] = useState<string | null>(null);
  const download = items.find((i) => i.id === queueId) ?? null;

  // Lowercased game filenames present in any content root, for the "have we got
  // this release?" check. The same listing the Games download screen reads.
  const {
    library: {
      installedFiles: { games: installedGames },
      filesRead,
      refresh: refreshInstalled,
      games: libraryGames,
    },
    count: libraryUpdates,
    games: updatedGames,
    engine: engineUpdate,
  } = useUpdates();

  const runCheck = useCallback(async () => {
    if (!repo) return;
    setChecking(true);
    setCheckError(null);
    try {
      setRelease(await dlGithubLatestRelease({ repo }));
    } catch (e) {
      setCheckError(describeError(e));
    } finally {
      setChecking(false);
    }
  }, [repo]);

  // One background check on launch when the profile names a repo.
  useEffect(() => {
    if (repo) void runCheck();
  }, [repo, runCheck]);

  // We have the release iff at least one of its game archives is already installed.
  // An unread listing looks like no games at all, so it cannot say one is missing.
  const updateAvailable = useMemo(() => {
    if (!release || !filesRead) return false;
    return releaseIsNew(
      release.assets.filter((a) => isArchive(a.name)).map((a) => a.name),
      installedGames,
    );
  }, [release, filesRead, installedGames]);
  const upToDate = !!release && filesRead && !updateAvailable;
  const updateCount = libraryUpdates + (updateAvailable ? 1 : 0);
  const updateNames = useMemo(
    () => [
      ...(updateAvailable && release ? [release.name || release.tag] : []),
      ...updatedGames.map((g) => g.title),
      ...(engineUpdate ? [t`Engine ${engineUpdate}`] : []),
    ],
    [updateAvailable, release, updatedGames, engineUpdate, t],
  );

  const notifiedRef = useRef(false);
  useEffect(() => {
    if (updateAvailable && !notifiedRef.current) {
      notifiedRef.current = true;
      void notify({
        title: coreT`Game update available`,
        body: coreT`A newer game version is available to download.`,
        level: "info",
        to: "/settings/game-updates",
      });
    }
    if (!updateAvailable) notifiedRef.current = false;
  }, [updateAvailable]);

  // Each file goes on the app-wide download queue rather than straight to the
  // plugin, so the topbar indicator shows a game update the same as any other
  // download, and the user can cancel one from there. The progress the settings
  // page shows is read back off the queue item.
  const fetchOne = useCallback(
    async (url: string, destDir: string, filename: string) => {
      setCurrentFile(filename);
      const id = enqueue({
        kind: "file",
        label: coreT`Game update: ${filename}`,
        args: { url, destDir, filename },
      });
      setQueueId(id);
      const settled = await waitFor(id);
      if (settled?.status === "canceled")
        throw new Error(coreT`Download canceled`);
      if (settled?.status !== "done")
        throw new Error(
          settled?.error ?? coreT`Could not download ${filename}`,
        );
    },
    [enqueue, waitFor],
  );

  const install = useCallback(async () => {
    if (!release || !writePath) return;
    setInstalling(true);
    setInstalledTag(null);
    setInstallError(null);
    try {
      // Download every game archive we don't already have into <writeRoot>/games.
      const archives = release.assets.filter(
        (a) => isArchive(a.name) && !installedGames.has(a.name.toLowerCase()),
      );
      for (const asset of archives) {
        await fetchOne(asset.url, `${writePath}/games`, asset.name);
      }

      // If the release ships an updated profile.json, drop it into the portable
      // .coilbox folder. It only takes effect on the next launch.
      const profileAsset = release.assets.find((a) => a.name === PROFILE_ASSET);
      const profileRoot = getProfileRoot();
      if (profileAsset && profileRoot) {
        await fetchOne(profileAsset.url, profileRoot, PROFILE_ASSET);
        setProfileUpdated(true);
      }

      // Make the new archive visible without a restart: refresh the installed set
      // and force a unitsync rescan of the write root with the selected engine.
      await refreshInstalled();
      if (selected) {
        await primeScan(selected.enginePath, writePath, true).catch(() => {});
      }
      setInstalledTag(release.tag);
    } catch (e) {
      setInstallError(describeError(e));
    } finally {
      setInstalling(false);
      setCurrentFile(null);
      setQueueId(null);
    }
  }, [
    release,
    writePath,
    installedGames,
    refreshInstalled,
    selected,
    fetchOne,
  ]);

  const restart = useCallback(() => relaunch(), []);

  return (
    <GameUpdatesContext.Provider
      value={{
        repo,
        release,
        checking,
        checkError,
        installError,
        updateAvailable,
        upToDate,
        updateCount,
        updateNames,
        updateTo: updateAvailable
          ? "/settings/game-updates"
          : updatedGames.length > 0
            ? "/library/games?filter=updates"
            : "/settings/engines",
        installing,
        libraryGames,
        installed,
        profileUpdated,
        currentFile,
        download,
        runCheck,
        install,
        restart,
      }}
    >
      {children}
    </GameUpdatesContext.Provider>
  );
}
