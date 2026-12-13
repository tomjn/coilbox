import { t } from "@lingui/core/macro";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EngineRelease, SpringfilesEngine } from "../downloads/bindings";
import { useWriteRoot } from "../downloads/config";
import {
  identityOf,
  type QueueItem,
  type QueueStatus,
  useDownloadComplete,
  useDownloadQueue,
} from "../downloads/DownloadQueueProvider";
import {
  engineTick,
  heldRecoilEngines,
  heldSpringfilesEngines,
  loadEngineCatalog,
  loadHubEngines,
} from "../downloads/engineLists";
import type { HubEngine } from "../downloads/hubEngines";
import { useTrustedHubUrl } from "../hub/config";
import { rescanMounted, useContentTargets, useUnitsyncScan } from "./config";
import {
  type ContentRequirement,
  type EngineReading,
  type InstalledContentSnapshot,
  resolveVerdict,
} from "./resolveContent";

/** Live state of resolving a set of requirements against the recipient's own
 * install, plus the ability to download whatever's missing through the
 * app-wide download queue (`DownloadQueueProvider`). */
export interface ResolveContentState {
  /** True while the install scan (or, for engine requirements, the engine
   * catalogs) hasn't reported back yet. */
  loading: boolean;
  /** True when the install read stopped without saying what is installed, so
   * the check never happened and never will without the reader fixing the
   * engine (issue #1386). Nothing is `missing` and nothing is `resolved`. */
  unreadable: boolean;
  /** What the install read said when it stopped, when it said anything. */
  unreadableReason: string | null;
  /** Every requirement not yet satisfied, deduped. */
  missing: ContentRequirement[];
  /** True once every requirement is satisfied (including no requirements at
   * all) — the gate to call the actual import/launch step. */
  resolved: boolean;
  /** Queue a download for one missing requirement. A no-op if it can't be
   * downloaded right now (see {@link ResolveContentState.canDownload}). */
  download: (req: ContentRequirement) => void;
  /** The queue's live status for a requirement, or `null` before it's queued. */
  statusFor: (req: ContentRequirement) => QueueStatus | null;
  /** The queue item for a requirement, for its progress bar. Null before it's
   * queued. */
  itemFor: (req: ContentRequirement) => QueueItem | null;
  /** The queue's failure message for a requirement's last attempt, if any. */
  errorFor: (req: ContentRequirement) => string | null;
  /** Whether a requirement can be downloaded at all right now — false with no
   * write-root configured, or (engine requirements only) no catalog match. */
  canDownload: (req: ContentRequirement) => boolean;
  /**
   * True only once the download folder has been read and there is none.
   *
   * Separate from `!canDownload`, which is also false for the frame or two the
   * read takes, so a caller that blames the missing folder for a disabled
   * download only says so when that is what happened (issue #1104).
   */
  noWriteRoot: boolean;
}

/**
 * Resolve a set of content requirements against the given engine/data-root
 * target (typically `usePreferredTarget()`'s target), offering downloads for
 * anything missing via the app-wide queue. Re-scans after every queue
 * completion that added content, so a just-downloaded item clears from
 * `missing` without a manual refresh.
 *
 * `targetLoading` is the caller's own target read still being in flight. Pass
 * it, or a caller that reaches here before its engine is known reads as a
 * machine with nothing installed and gets offered downloads for content it
 * already has (issue #1377).
 *
 * `engineReading` is a launch's own, confirmed reading of the installed engines.
 * Without it the installed engines are read by folder name when an engine has
 * not reported a version yet (issue #3405).
 */
export function useResolveContent(
  requirements: ContentRequirement[],
  target: { enginePath?: string; dataDir?: string } | undefined,
  targetLoading = false,
  engineReading?: EngineReading,
): ResolveContentState {
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const contentTargets = useContentTargets();
  const writeRoot = useWriteRoot();
  const writePath = writeRoot.path;
  const gamesPath = useWriteRoot("games").path;
  const mapsPath = useWriteRoot("maps").path;
  const {
    enqueue,
    statusFor: queueStatusFor,
    items,
    failureFor,
  } = useDownloadQueue();

  const hasEngineReq = requirements.some((r) => r.kind === "engine");
  const [engineCatalog, setEngineCatalog] = useState<{
    recoil: EngineRelease[];
    springfiles: SpringfilesEngine[];
  } | null>(() => {
    const recoil = heldRecoilEngines();
    const springfiles = heldSpringfilesEngines();
    return recoil && springfiles
      ? { recoil: recoil.releases, springfiles: springfiles.engines }
      : null;
  });
  // Taken once, when this hook first renders. A list that loaded after it is
  // trusted, so re-rendering with a version no list has does not fetch again.
  const askedAt = useRef<number | null>(null);
  askedAt.current ??= engineTick();
  const engineKeys = requirements
    .filter((r) => r.kind === "engine")
    .map((r) => r.downloadKey ?? r.label)
    .join("\n");
  useEffect(() => {
    if (!hasEngineReq) return;
    let cancelled = false;
    loadEngineCatalog(engineKeys.split("\n"), askedAt.current ?? 0).then(
      (next) => {
        if (cancelled) return;
        // Keep the same object when nothing changed, so no render is wasted.
        setEngineCatalog((prev) =>
          prev &&
          prev.recoil === next.recoil &&
          prev.springfiles === next.springfiles
            ? prev
            : next,
        );
      },
    );
    return () => {
      cancelled = true;
    };
  }, [hasEngineReq, engineKeys]);

  // The hub is the last place an engine is looked for, so it is only asked
  // once both lists are in and one of the versions is in neither.
  const hubUrl = useTrustedHubUrl();
  const hubNeeded =
    hasEngineReq &&
    hubUrl !== null &&
    engineCatalog !== null &&
    engineKeys
      .split("\n")
      .some(
        (v) =>
          !engineCatalog.recoil.some((r) => r.version === v) &&
          !engineCatalog.springfiles.some((e) => e.version === v),
      );
  const [hubEngines, setHubEngines] = useState<{
    url: string;
    engines: HubEngine[];
  } | null>(null);
  useEffect(() => {
    if (!hubNeeded || hubUrl === null) return;
    let cancelled = false;
    // A hub that cannot be reached offers nothing, the same as one that has
    // no build of the version.
    loadHubEngines(hubUrl)
      .then(
        (r) => r.engines,
        () => [],
      )
      .then((engines) => {
        if (!cancelled) setHubEngines({ url: hubUrl, engines });
      });
    return () => {
      cancelled = true;
    };
  }, [hubNeeded, hubUrl]);
  const hubList = hubEngines?.url === hubUrl ? hubEngines.engines : null;
  const hubPending = hubNeeded && hubList === null;

  // The queue forgot the scans when the download finished. Every mounted
  // consumer asks here, and they share the one rescan a target gets. The scan
  // hook takes its answer without being asked to run.
  useDownloadComplete(() => {
    rescanMounted();
    contentTargets.refresh();
  });

  const installed: InstalledContentSnapshot = useMemo(
    () => ({
      games: (scan.data?.games ?? []).map((g) => ({
        name: g.name,
        shortname: g.info.shortname,
        version: g.info.version,
        missingDependencies: g.missingDependencies,
      })),
      maps: (scan.data?.maps ?? []).map((m) => m.name),
      engineVersions:
        engineReading?.versions ??
        contentTargets.targets.map((t) => t.engineVersion),
    }),
    [scan.data, contentTargets.targets, engineReading?.versions],
  );

  const { loading, unreadable, unreadableReason, missing, resolved } =
    resolveVerdict({
      requirements,
      installed,
      targetLoading,
      hasTarget: !!target?.enginePath && !!target?.dataDir,
      scan,
      enginesLoading: contentTargets.loading,
      engineCatalogPending: hasEngineReq && (!engineCatalog || hubPending),
      engineUnconfirmed: engineReading?.unconfirmed,
    });

  const enqueueInputFor = useCallback(
    (req: ContentRequirement) => {
      const key = req.downloadKey ?? req.label;
      const reqLabel = req.label;
      if (req.kind === "game") {
        if (!gamesPath) return null;
        // Resolve across every source in policy order (GitHub and mirrors first,
        // pr-downloader last, per issue 500) so a GitHub-only game such as
        // SplinterFaction installs instead of failing on rapid.
        return {
          kind: "game" as const,
          label: t`Game: ${reqLabel}`,
          args: { gameName: key, writePath: gamesPath },
        };
      }
      if (req.kind === "map") {
        if (!mapsPath) return null;
        // Resolve across every source in policy order (known mirrors first,
        // pr-downloader last, per issue 511), matching the game requirement above.
        return {
          kind: "mapAnySource" as const,
          label: t`Map: ${reqLabel}`,
          args: { mapName: key, writePath: mapsPath },
        };
      }
      if (!writePath || !engineCatalog) return null;
      const recoil = engineCatalog.recoil.find((r) => r.version === key);
      if (recoil) {
        return {
          kind: "engineRecoil" as const,
          label: t`Engine ${reqLabel}`,
          args: {
            version: recoil.version,
            assetUrl: recoil.assetUrl,
            writePath,
          },
        };
      }
      const spring = engineCatalog.springfiles.find((e) => e.version === key);
      if (spring) {
        return {
          kind: "engineSpring" as const,
          label: t`Engine ${reqLabel}`,
          args: { version: spring.version, writePath },
        };
      }
      const hubBuild = hubList?.find((e) => e.version === key);
      if (hubBuild) {
        return {
          kind: "engineHub" as const,
          label: t`Engine ${reqLabel} (hub test build)`,
          sizeBytes: hubBuild.size,
          args: {
            version: hubBuild.version,
            sources: hubBuild.sources,
            sha256: hubBuild.sha256,
            listedAt: hubBuild.listedAt,
            writePath,
          },
        };
      }
      return null;
    },
    [writePath, gamesPath, mapsPath, engineCatalog, hubList],
  );

  const download = useCallback(
    (req: ContentRequirement) => {
      const input = enqueueInputFor(req);
      if (input) enqueue(input);
    },
    [enqueueInputFor, enqueue],
  );

  const statusFor = useCallback(
    (req: ContentRequirement) => {
      const input = enqueueInputFor(req);
      return input ? queueStatusFor(identityOf(input)) : null;
    },
    [enqueueInputFor, queueStatusFor],
  );

  const itemFor = useCallback(
    (req: ContentRequirement) => {
      const input = enqueueInputFor(req);
      if (!input) return null;
      const identity = identityOf(input);
      return items.find((i) => i.identity === identity) ?? null;
    },
    [enqueueInputFor, items],
  );

  const errorFor = useCallback(
    (req: ContentRequirement) => {
      // The row wins while it is still there, then the queue's longer-lived
      // record of the failure takes over once it has been pruned (issue #2504).
      const item = itemFor(req);
      if (item?.error) return item.error;
      const input = enqueueInputFor(req);
      return input ? failureFor(identityOf(input)) : null;
    },
    [itemFor, enqueueInputFor, failureFor],
  );
  const canDownload = useCallback(
    (req: ContentRequirement) => enqueueInputFor(req) !== null,
    [enqueueInputFor],
  );

  return {
    loading,
    unreadable,
    unreadableReason,
    missing,
    resolved,
    download,
    statusFor,
    itemFor,
    errorFor,
    canDownload,
    noWriteRoot: !writeRoot.loading && !writePath,
  };
}
