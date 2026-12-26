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
import { errorText } from "@/lib/helpers";
import {
  contentBundleCancel,
  contentBundleInstallEngine,
} from "../content/bindings";
import { forgetScans, rescanMounted } from "../content/config";
import { warmAllRoots } from "../content/rapidPoolWarm";
import type { HubGameDownload } from "../hub/api";
import { reportDownload } from "../hub/downloadCount";
import {
  type DownloadProgress,
  dlCancel,
  dlDownload,
  dlDownloadEngineHub,
  dlDownloadEngineRecoil,
  dlDownloadEngineSpring,
  dlDownloadFile,
  dlDownloadMap,
} from "./bindings";
import { downloadGameAnySource } from "./downloadGame";
import { type DownloadAttempt, recordDownload } from "./downloadHistory";
import { downloadHubGame, type MirroredArchive } from "./downloadHubGame";
import { downloadMapAnySource } from "./downloadMap";
import {
  addSample,
  type DownloadRate,
  IDLE_RATE,
  type RateSample,
  rateFrom,
} from "./downloadRate";
import { attemptsToRecord, failureText } from "./downloadRecording";
import { indexTick } from "./mirrorIndex";
import { type ProgressSink, progressChannel } from "./progressChannel";
import { laneOf, type QueueLane, startable } from "./queueLanes";
import { type SourceStep, SourceWalkError } from "./sourceWalk";
import { taskbarProgress, useTaskbarProgress } from "./taskbarProgress";
import { installEngine } from "./warmEngineCache";

/**
 * A download request as enqueued by a page. `kind` selects the backend start
 * command; `args` mirror that command's arguments (minus `opId`/`onProgress`,
 * which the runner supplies). `label` is the human name shown in the widget.
 */
export type EnqueueInput = (
  | {
      kind: "rapid";
      label: string;
      args: { tag: string; masterUrl?: string; writePath?: string };
    }
  | {
      // Resolve a game across every source in policy order (GitHub and mirrors
      // first, pr-downloader last, per issue 500), rather than pinning rapid.
      kind: "game";
      label: string;
      args: { gameName: string; writePath?: string; startAt?: SourceStep };
    }
  | {
      kind: "map";
      label: string;
      args: { springName: string; searchUrl?: string; writePath?: string };
    }
  | {
      // Resolve a map across every source in policy order (known mirrors first,
      // pr-downloader last, per issue 511), rather than pinning rapid. Distinct
      // from "map" (a specific catalog source the user already picked, e.g. the
      // browse page or a curated pack).
      kind: "mapAnySource";
      label: string;
      args: {
        mapName: string;
        writePath?: string;
        startAt?: SourceStep;
        /** The signed in server's map service, tried before rapid (issue #6339). */
        mapServiceUrl?: string;
      };
    }
  | {
      kind: "file";
      label: string;
      args: {
        url: string;
        destDir: string;
        filename: string;
        sha256?: string;
        /** The map's name, when the file is a map the caller knows by name. */
        mapName?: string;
      };
    }
  | {
      // A hub game's download sources in the hub's order, each tried in turn
      // until one delivers (issue #5260). See `downloadHubGame`.
      kind: "hubGame";
      label: string;
      args: {
        downloads: HubGameDownload[];
        destDir: string;
        /** The hub's shortname for the game, for the download count. */
        shortname?: string;
        /** Fetched from when none of `downloads` delivers. */
        mirrored?: MirroredArchive;
      };
    }
  | {
      kind: "engineRecoil";
      label: string;
      args: { version: string; assetUrl: string; writePath: string };
    }
  | {
      kind: "engineSpring";
      label: string;
      args: { version: string; writePath?: string };
    }
  | {
      // An engine build the hub lists, from each of its mirrors in turn until
      // one delivers a copy with the hub's SHA-256. See `hubEngines`.
      kind: "engineHub";
      label: string;
      args: {
        version: string;
        sources: string[];
        sha256: string;
        listedAt?: string;
        writePath: string;
      };
    }
  | {
      // A distribution's bundled engine copied into the download destination
      // (issue #3668). Nothing is downloaded, but it installs an engine the way
      // the two kinds above do, so it runs in the same lane with the same
      // rescan and cache warm after it.
      kind: "engineBundled";
      label: string;
      args: { version: string; platform?: string | null; writePath: string };
    }
) & {
  /**
   * The archive's size in bytes, when the catalog the request came from lists
   * one. Only shown while the item waits in the queue. Once it runs, the size
   * the source reports takes over.
   */
  sizeBytes?: number;
};

export type QueueStatus = "queued" | "active" | "done" | "error" | "canceled";

/** The runtime fields the queue tracks on top of an enqueued request. */
interface QueueItemMeta {
  /** Stable per-item id, reused as the backend `opId` so `dlCancel` can stop it. */
  id: string;
  /** Dedupe key derived from kind+args; equal items are collapsed while pending. */
  identity: string;
  status: QueueStatus;
  progress: DownloadProgress | null;
  /**
   * Speed and time left, estimated from this item's own progress samples. The
   * queue owns the estimate rather than each screen, so a download reads the
   * same in the topbar as it does on the page that started it, and so closing
   * the popover does not throw the history away.
   */
  rate: DownloadRate;
  /** When this item started downloading, for elapsed time. Null until it does. */
  startedAt: number | null;
  /**
   * The {@link indexTick} at which the item was queued, so a mirror index loaded
   * since is trusted when the item looks itself up in it.
   */
  queuedAt?: number;
  /** Failure message (non-cancel errors only). */
  error: string | null;
  /**
   * The first source a download that tries several did not get to, when it
   * failed or was cancelled (issue #4577). What a retry button offers. Null
   * when every source was tried, and for a download that tries one.
   */
  next?: SourceStep | null;
  /**
   * The source and host a download that tries several is on now (issue #4583).
   * Null or absent before the first attempt starts, and for the other kinds.
   */
  trying?: SourceStep | null;
  /**
   * True while a map download waits for the lobby server to build the map
   * (issue #6341). Absent or false otherwise.
   */
  waiting?: boolean;
  /** When the item finished, failed or was cancelled. Absent until then. */
  settledAt?: number;
}

/** A tracked download: the enqueued request plus its live queue state. */
export type QueueItem = EnqueueInput & QueueItemMeta;

/**
 * A download the queue does not run, but the indicator should still show. The
 * app updater fetching its own installer is the one of these: it goes through
 * `@tauri-apps/plugin-updater` rather than the downloads plugin, writes no
 * content folder, and ends in a restart (issue #1790).
 *
 * It sits beside the queue rather than in it, so an app update never waits
 * behind a map and never holds one up. The rate is estimated here all the same,
 * from the same trailing window as everything else, so it reads identically
 * wherever it is drawn.
 *
 * There is no cancel. Whoever reported the download owns stopping it, and the
 * updater plugin offers no way to abort a download it has started.
 */
export interface ReportedDownload {
  /** Caller-chosen id, stable for the life of the download. */
  id: string;
  /** Human name shown in the indicator. */
  label: string;
  progress: DownloadProgress;
  rate: DownloadRate;
  /** When the first sample arrived, for elapsed time. */
  startedAt: number;
}

/**
 * A stable identity for an enqueued request, used to dedupe (a second add of an
 * item already queued or active is ignored) and to let a page's button read the
 * status of the item it would enqueue.
 */
export function identityOf(input: EnqueueInput): string {
  switch (input.kind) {
    case "rapid":
      return `rapid:${input.args.masterUrl ?? ""}:${input.args.tag}`;
    case "game":
      return `game:${input.args.gameName}`;
    case "map":
      return `map:${input.args.springName}`;
    case "mapAnySource":
      return `mapAnySource:${input.args.mapName}`;
    case "file":
      return `file:${input.args.destDir}/${input.args.filename}`;
    case "hubGame":
      return `hubGame:${input.args.destDir}:${input.label}`;
    case "engineRecoil":
      return `engine:recoil:${input.args.version}`;
    case "engineSpring":
      return `engine:spring:${input.args.version}`;
    case "engineHub":
      return `engine:hub:${input.args.version}`;
    case "engineBundled":
      return `engine:bundled:${input.args.platform ?? ""}:${input.args.version}`;
  }
}

interface DownloadQueueValue {
  items: QueueItem[];
  /**
   * Every download running now, one at most per lane (see `queueLanes`), in
   * the order they were queued.
   */
  running: QueueItem[];
  /**
   * The first running download, or null when nothing is running. Most screens
   * only ask whether anything is downloading, which this still answers.
   */
  active: QueueItem | null;
  queued: QueueItem[];
  /**
   * The last run of each download this session that has stopped, whether it
   * finished, failed or was cancelled. Kept after the row leaves `items`, and
   * dropped when the same download is asked for again (issue #4583).
   */
  settled: QueueItem[];
  /**
   * Add a download and return its id. When an equal item is already queued or
   * active nothing is added and that item's id comes back, so the caller can
   * still wait on the download it asked for.
   */
  enqueue: (input: EnqueueInput) => string;
  /**
   * Resolve once the item with this id stops running, whether it finished,
   * failed or was cancelled. Resolves with the settled item, or null for an id
   * the queue no longer holds. Never rejects: read `status` and `error` on the
   * result instead.
   */
  waitFor: (id: string) => Promise<QueueItem | null>;
  /** Downloads running outside the queue, shown alongside it. */
  reported: ReportedDownload[];
  /**
   * Report where a download the queue is not running has got to, so the
   * indicator can show it. Call again with the same id on every progress event,
   * and with null once it is over, however it ended.
   */
  report: (
    id: string,
    update: { label: string; progress: DownloadProgress } | null,
  ) => void;
  /** Cancel a queued item (dropped) or the active one (backend cancel). */
  cancel: (id: string) => void;
  /** Current status of the item with this identity, or null if not tracked. */
  statusFor: (identity: string) => QueueStatus | null;
  /**
   * Why the last attempt at this identity failed, or null if the last attempt
   * did not fail. Outlives the row it came from, so a screen can still say what
   * went wrong once the queue has pruned it (issue #1860). Cleared when the same
   * download is asked for again.
   */
  failureFor: (identity: string) => string | null;
  /**
   * The next untried source for the last attempt at this identity, kept the way
   * {@link failureFor} keeps its message. Null when there is none or the same
   * download has been asked for again (issue #4577).
   */
  nextSourceFor: (identity: string) => SourceStep | null;
  /**
   * Whether the last attempt at this identity finished. Outlives the row like
   * {@link failureFor} does, so a screen still showing "not installed" after its
   * own download succeeded can say so rather than offer the download again.
   * Cleared when the same download is asked for again.
   */
  completedFor: (identity: string) => boolean;
  /** The tracked item with this identity, or null. For pages that enqueue
   * directly and want to draw the download's progress themselves. */
  itemFor: (identity: string) => QueueItem | null;
  /** Subscribe to items completing (done). Returns an unsubscribe fn. */
  onComplete: (fn: (item: QueueItem) => void) => () => void;
  /**
   * Say the player has seen the queue, which ends the error state on the
   * taskbar or dock icon after a failure (issue #359). Call it when they open
   * the queue popover or the downloads page.
   */
  acknowledgeFailures: () => void;
}

const DownloadQueueContext = createContext<DownloadQueueValue | null>(null);

/** Access the app-wide download queue. Must be used within DownloadQueueProvider. */
export function useDownloadQueue(): DownloadQueueValue {
  const ctx = useContext(DownloadQueueContext);
  if (!ctx)
    throw new Error(
      "useDownloadQueue must be used within DownloadQueueProvider",
    );
  return ctx;
}

/** How long a finished/failed/canceled row lingers before it's pruned. */
const PRUNE_MS = 4000;

/** Still on its way: waiting for a slot, or downloading right now. */
function isPending(item: QueueItem): boolean {
  return item.status === "queued" || item.status === "active";
}

/**
 * App-wide download queue. Downloads run one at a time per lane, with maps,
 * games, engines and other files each in a lane of their own (see
 * `queueLanes`), so a long run of maps does not hold up a game. Many can be
 * stacked. Each item drives the backend
 * start command matching its `kind`, streams progress back, and on completion
 * runs that kind's side effects (scan-cache invalidation / content rescan) before
 * the next item starts. Cancellation reuses the per-op `dlCancel`. Mounted above
 * the router so an in-flight queue survives navigation.
 */
export function DownloadQueueProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<QueueItem[]>([]);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const [reported, setReported] = useState<ReportedDownload[]>([]);

  /**
   * A download has failed and the player has not seen it yet. It drives the
   * error state on the taskbar or dock icon. Set when a download fails, and
   * cleared when the next download starts or the player opens the queue.
   */
  const [failureUnseen, setFailureUnseen] = useState(false);
  const acknowledgeFailures = useCallback(() => setFailureUnseen(false), []);

  /**
   * The last failure for each request identity, kept beside the queue rather
   * than in it. A settled row is pruned within seconds so the indicator does not
   * fill with downloads that are over, and that used to take the only copy of
   * the message with it (issue #1860). Holding it here by identity means the
   * screen that asked for the download can still say why it failed, including
   * after it has been navigated away from and come back to.
   *
   * There is no timer on these. A failure stops being worth showing when the
   * download is asked for again, which is where it is cleared, and there is no
   * span of time after which "this failed" stops being the truth.
   */
  const [failures, setFailures] = useState<Record<string, string>>({});

  /** The next untried source for each identity, kept beside the failures. */
  const [nexts, setNexts] = useState<Record<string, SourceStep>>({});

  /** The identities whose last attempt finished, kept the same way. */
  const [completions, setCompletions] = useState<Record<string, true>>({});

  /** The last settled run of each identity, kept the same way. */
  const [settledRuns, setSettledRuns] = useState<Record<string, QueueItem>>({});

  // The item running in each lane. Set synchronously in startNext so the pump
  // can't launch a second item into a lane before the "active" status commits
  // to state.
  const busyLanesRef = useRef(new Map<QueueLane, string>());

  // One controller per running item, aborted by `cancel`.
  const abortersRef = useRef(new Map<string, AbortController>());

  // The progress samples behind each running download's rate estimate, queued
  // and reported alike, keyed by id. Kept out of React state because they change
  // far faster than anything drawn from them, and dropped as soon as the
  // download settles.
  const samplesRef = useRef(
    new Map<string, { samples: RateSample[]; totalBytes: number | null }>(),
  );

  const completeListeners = useRef(new Set<(item: QueueItem) => void>());
  const onComplete = useCallback((fn: (item: QueueItem) => void) => {
    completeListeners.current.add(fn);
    return () => {
      completeListeners.current.delete(fn);
    };
  }, []);

  // Callers waiting on a specific item, by id. Drained (and dropped) the moment
  // that item settles, so a caller can queue a download and still run whatever
  // it used to run straight after its own inline download.
  const settleWaiters = useRef(new Map<string, ((i: QueueItem) => void)[]>());
  const settle = useCallback((item: QueueItem) => {
    const waiters = settleWaiters.current.get(item.id);
    if (!waiters) return;
    settleWaiters.current.delete(item.id);
    for (const fn of waiters) fn(item);
  }, []);

  // Only ever updates the runtime meta fields; the cast keeps the discriminated
  // union's `kind`/`args` intact (spreading a union otherwise widens `kind`).
  const patch = useCallback((id: string, next: Partial<QueueItemMeta>) => {
    setItems((list) =>
      list.map((i) => (i.id === id ? ({ ...i, ...next } as QueueItem) : i)),
    );
  }, []);

  const prune = useCallback((id: string) => {
    setTimeout(() => {
      setItems((list) => list.filter((i) => i.id !== id));
    }, PRUNE_MS);
  }, []);

  // The lanes with a finished download no list on screen has rescanned for.
  const rescanOwed = useRef(new Set<QueueLane>());
  // A download changed what a scan would say. Every kind does: a game, a map
  // and a file add an archive, a rapid tag adds a game, and an engine install
  // replaces the unitsync and base content its target is scanned with, so a
  // scan of it that failed may now succeed. For an engine this runs before the
  // install warms the new target, so the warm-up is not a scan to run twice.
  // The scans are forgotten now, so anything that reads one next scans again. The lists on screen rescan once the lane
  // has nothing left to add (see `run`), so a run of maps costs one scan and
  // not one each.
  const libraryChanged = useCallback((item: QueueItem) => {
    forgetScans();
    rescanOwed.current.add(laneOf(item));
  }, []);
  // Rescan for the lists on screen if the lane owes one and nothing else in it
  // is queued or running. `leaving` is the item on its way out of the lane.
  const rescanIfLaneDone = useCallback((leaving: QueueItem) => {
    const lane = laneOf(leaving);
    // The lane's own record of what is running, since an item that has just
    // finished still reads as active until the next render.
    const running = busyLanesRef.current.get(lane);
    const more =
      (running !== undefined && running !== leaving.id) ||
      itemsRef.current.some(
        (i) =>
          i.id !== leaving.id && i.status === "queued" && laneOf(i) === lane,
      );
    if (!more && rescanOwed.current.delete(lane)) rescanMounted();
  }, []);

  // Fire the backend start command for an item and apply its kind's side
  // effects. Every backend call gets a channel of its own from the sink, since a
  // channel serves one command and no more (see `progressChannel`).
  const start = useCallback(
    async (
      item: QueueItem,
      onProgress: ProgressSink,
      onAttempt: (attempt: DownloadAttempt) => void,
      onSource: (step: SourceStep) => void,
      onWait: (waiting: boolean) => void,
      signal: AbortSignal,
    ) => {
      switch (item.kind) {
        case "rapid":
          await dlDownload({
            ...item.args,
            opId: item.id,
            onProgress: progressChannel(onProgress),
          });
          // A rapid tag installs a game, so a scan now lists it.
          libraryChanged(item);
          // The new `.sdp` is on disk now. Warm it into the page cache so the
          // first launch or join after this download is quicker.
          warmAllRoots().catch(() => {});
          return;
        case "game":
          // May install a rapid pool entry or a direct file in the games folder,
          // so run both a scan invalidation and the rapid page-cache warm.
          await downloadGameAnySource({
            ...item.args,
            opId: item.id,
            askedAt: item.queuedAt,
            onProgress,
            onAttempt,
            onSource,
          });
          libraryChanged(item);
          warmAllRoots().catch(() => {});
          return;
        case "map":
          await dlDownloadMap({
            ...item.args,
            opId: item.id,
            onProgress: progressChannel(onProgress),
          });
          libraryChanged(item);
          return;
        case "hubGame":
          await downloadHubGame({
            label: item.label,
            ...item.args,
            opId: item.id,
            onProgress,
            onAttempt,
            onSource,
          });
          libraryChanged(item);
          warmAllRoots().catch(() => {});
          return;
        case "mapAnySource":
          await downloadMapAnySource({
            ...item.args,
            opId: item.id,
            askedAt: item.queuedAt,
            onProgress,
            onAttempt,
            onSource,
            onWait,
            signal,
          });
          libraryChanged(item);
          return;
        case "file":
          await dlDownloadFile({
            ...item.args,
            opId: item.id,
            onProgress: progressChannel(onProgress),
          });
          libraryChanged(item);
          return;
        case "engineRecoil":
          await installEngine(async () => {
            await dlDownloadEngineRecoil({
              ...item.args,
              opId: item.id,
              onProgress: progressChannel(onProgress),
            });
            libraryChanged(item);
          });
          return;
        case "engineSpring":
          await installEngine(async () => {
            await dlDownloadEngineSpring({
              ...item.args,
              opId: item.id,
              onProgress: progressChannel(onProgress),
            });
            libraryChanged(item);
          });
          return;
        case "engineHub":
          await installEngine(async () => {
            await dlDownloadEngineHub({
              ...item.args,
              opId: item.id,
              onProgress: progressChannel(onProgress),
            });
            libraryChanged(item);
          });
          return;
        case "engineBundled":
          await installEngine(async () => {
            await contentBundleInstallEngine({
              ...item.args,
              opId: item.id,
              onProgress: progressChannel(onProgress),
            });
            libraryChanged(item);
          });
          return;
      }
    },
    [libraryChanged],
  );

  const run = useCallback(
    async (item: QueueItem) => {
      let samples: RateSample[] = [];
      const onProgress: ProgressSink = (p) => {
        if (p == null) {
          // A source is starting. Whatever the last one reached is not this
          // one's progress, and its samples would put a speed and a time left
          // on a transfer they were never measured from, so the bar goes back
          // to empty rather than carrying a number over (issue #2861).
          samples = [];
          samplesRef.current.delete(item.id);
          patch(item.id, { progress: null, rate: IDLE_RATE });
          return;
        }
        const now = Date.now();
        // The sidecar's final event reports zero bytes and no percentage, so it
        // is a terminator rather than a measurement. `addSample` drops it, but
        // feeding it in at all would only move the stall clock.
        if (p.phase !== "done") {
          samples = addSample(samples, {
            at: now,
            bytes: p.downloadedBytes,
            fraction: p.percent == null ? null : p.percent / 100,
          });
        }
        samplesRef.current.set(item.id, { samples, totalBytes: p.totalBytes });
        patch(item.id, {
          progress: p,
          rate: rateFrom(samples, p.totalBytes, now),
        });
      };
      let settled = { ...item, status: "done", progress: null } as QueueItem;
      const attempts: DownloadAttempt[] = [];
      let trying: SourceStep | null = null;
      // Remember where it came from, and what went wrong if it did. Storage
      // trouble must never turn a finished download into a failed one.
      const remember = (failure: string | null) => {
        try {
          for (const { key, attempt } of attemptsToRecord(
            item,
            attempts,
            failure,
            Date.now(),
          )) {
            recordDownload(key, attempt);
          }
        } catch (e) {
          console.error("downloads: could not record where it came from", e);
        }
      };
      const controller = new AbortController();
      abortersRef.current.set(item.id, controller);
      try {
        await start(
          item,
          onProgress,
          (a) => attempts.push(a),
          (step) => {
            trying = step;
            patch(item.id, { trying: step });
          },
          (waiting) => patch(item.id, { waiting }),
          controller.signal,
        );
        remember(null);
        // Never throws, so a hub that is down cannot fail a finished download.
        reportDownload(item);
        patch(item.id, { status: "done", progress: null, rate: IDLE_RATE });
        setCompletions((c) => ({ ...c, [item.identity]: true }));
        for (const fn of completeListeners.current) fn(settled);
      } catch (e) {
        const raw = errorText(e);
        const canceled = /cancel/i.test(raw);
        const msg = canceled ? raw : failureText(item, raw);
        const next = e instanceof SourceWalkError ? e.next : null;
        const meta = {
          status: canceled ? "canceled" : "error",
          error: canceled ? null : msg,
          next,
          progress: null,
          rate: IDLE_RATE,
        } as const;
        patch(item.id, meta);
        if (next) setNexts((n) => ({ ...n, [item.identity]: next }));
        if (!canceled) {
          setFailureUnseen(true);
          setFailures((f) => ({ ...f, [item.identity]: msg }));
          remember(raw);
        }
        settled = { ...item, ...meta } as QueueItem;
      } finally {
        abortersRef.current.delete(item.id);
        busyLanesRef.current.delete(laneOf(item));
        // Whether this one finished or not, it may be the last of a run whose
        // earlier downloads did.
        rescanIfLaneDone(item);
        samplesRef.current.delete(item.id);
        const settledAt = Date.now();
        patch(item.id, { settledAt });
        setSettledRuns((s) => ({
          ...s,
          [item.identity]: {
            ...settled,
            trying,
            settledAt,
          } as QueueItem,
        }));
        settle(settled);
        prune(item.id);
      }
    },
    [patch, prune, rescanIfLaneDone, settle, start],
  );

  // Promote the next queued item in every lane with nothing running.
  // `busyLanesRef` guards the synchronous gap before the "active" status is
  // committed.
  const startNext = useCallback(() => {
    const busy = new Set(busyLanesRef.current.keys());
    for (const next of startable(itemsRef.current, busy)) {
      busyLanesRef.current.set(laneOf(next), next.id);
      const meta = {
        status: "active",
        progress: null,
        rate: IDLE_RATE,
        startedAt: Date.now(),
      } as const;
      patch(next.id, meta);
      setFailureUnseen(false);
      // The started item, so what it records knows how long it ran.
      void run({ ...next, ...meta } as QueueItem);
    }
  }, [patch, run]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `items` is the trigger that re-pumps the queue when a slot frees up, not read in the body
  useEffect(() => {
    startNext();
  }, [startNext, items]);

  const enqueue = useCallback((input: EnqueueInput): string => {
    const identity = identityOf(input);
    // Asking for the download again is what ends the last attempt's failure
    // message, whether or not a new item is added for it.
    setFailures((f) => {
      if (!(identity in f)) return f;
      const { [identity]: _gone, ...rest } = f;
      return rest;
    });
    setNexts((n) => {
      if (!(identity in n)) return n;
      const { [identity]: _gone, ...rest } = n;
      return rest;
    });
    setCompletions((c) => {
      if (!(identity in c)) return c;
      const { [identity]: _gone, ...rest } = c;
      return rest;
    });
    setSettledRuns((s) => {
      if (!(identity in s)) return s;
      const { [identity]: _gone, ...rest } = s;
      return rest;
    });
    const already = itemsRef.current.find(
      (i) => i.identity === identity && isPending(i),
    );
    if (already) return already.id;
    const item = {
      ...input,
      id: crypto.randomUUID(),
      identity,
      status: "queued",
      progress: null,
      rate: IDLE_RATE,
      startedAt: null,
      queuedAt: indexTick(),
      error: null,
      next: null,
    } as QueueItem;
    // Push into the ref as well as state: two enqueues in the same tick both
    // read the ref, so without this the second would miss the first and add a
    // duplicate of a download already on its way.
    itemsRef.current = [...itemsRef.current, item];
    setItems((list) =>
      list.some((i) => i.identity === identity && isPending(i))
        ? list
        : [...list, item],
    );
    return item.id;
  }, []);

  const waitFor = useCallback((id: string): Promise<QueueItem | null> => {
    const item = itemsRef.current.find((i) => i.id === id);
    // Already finished, or an id the queue never held: there is nothing left to
    // wait for, so answer now rather than leaving the caller hanging.
    if (!item || !isPending(item)) return Promise.resolve(item ?? null);
    return new Promise((resolve) => {
      const list = settleWaiters.current.get(id) ?? [];
      list.push(resolve);
      settleWaiters.current.set(id, list);
    });
  }, []);

  const cancel = useCallback(
    (id: string) => {
      const item = itemsRef.current.find((i) => i.id === id);
      if (!item) return;
      if (item.status === "active") {
        // Ends a wait between two attempts, when no backend call is running
        // for `dlCancel` to stop.
        abortersRef.current.get(id)?.abort();
        // Best-effort backend stop, and `run`'s catch marks it canceled. A
        // bundled engine copy runs in the content plugin, not the downloads
        // one, so it is stopped there.
        const stop =
          item.kind === "engineBundled" ? contentBundleCancel : dlCancel;
        stop({ opId: id }).catch(() => {});
      } else if (item.status === "queued") {
        itemsRef.current = itemsRef.current.filter((i) => i.id !== id);
        setItems((list) => list.filter((i) => i.id !== id));
        // A dropped item never reaches `run`, so settle its waiters here.
        settle({ ...item, status: "canceled", progress: null } as QueueItem);
        rescanIfLaneDone(item);
      }
    },
    [rescanIfLaneDone, settle],
  );

  const report = useCallback(
    (
      id: string,
      next: { label: string; progress: DownloadProgress } | null,
    ) => {
      if (!next) {
        samplesRef.current.delete(id);
        setReported((list) => list.filter((r) => r.id !== id));
        return;
      }
      const now = Date.now();
      const tracked = samplesRef.current.get(id);
      const samples = addSample(tracked?.samples ?? [], {
        at: now,
        bytes: next.progress.downloadedBytes,
        fraction:
          next.progress.percent == null ? null : next.progress.percent / 100,
      });
      samplesRef.current.set(id, {
        samples,
        totalBytes: next.progress.totalBytes,
      });
      const rate = rateFrom(samples, next.progress.totalBytes, now);
      setReported((list) => {
        const was = list.find((r) => r.id === id);
        const entry: ReportedDownload = {
          id,
          label: next.label,
          progress: next.progress,
          rate,
          startedAt: was?.startedAt ?? now,
        };
        return was
          ? list.map((r) => (r.id === id ? entry : r))
          : [...list, entry];
      });
    },
    [],
  );

  const statusByIdentity = useMemo(() => {
    const m = new Map<string, QueueStatus>();
    for (const i of items) m.set(i.identity, i.status);
    return m;
  }, [items]);
  const statusFor = useCallback(
    (identity: string) => statusByIdentity.get(identity) ?? null,
    [statusByIdentity],
  );

  const failureFor = useCallback(
    (identity: string) => failures[identity] ?? null,
    [failures],
  );

  const nextSourceFor = useCallback(
    (identity: string) => nexts[identity] ?? null,
    [nexts],
  );

  const completedFor = useCallback(
    (identity: string) => identity in completions,
    [completions],
  );

  const itemByIdentity = useMemo(() => {
    const m = new Map<string, QueueItem>();
    for (const i of items) m.set(i.identity, i);
    return m;
  }, [items]);
  const itemFor = useCallback(
    (identity: string) => itemByIdentity.get(identity) ?? null,
    [itemByIdentity],
  );

  const running = useMemo(
    () => items.filter((i) => i.status === "active"),
    [items],
  );
  const active = running[0] ?? null;
  const queued = useMemo(
    () => items.filter((i) => i.status === "queued"),
    [items],
  );
  const settledList = useMemo(() => Object.values(settledRuns), [settledRuns]);

  // A download that goes quiet sends no event saying so, so the rate has to be
  // re-read against the clock for the stall to ever show. Covers the reported
  // downloads too, since an app update can lose its connection the same way a
  // map can. Only writes when the answer actually changed.
  const runningIds = useRef<string[]>([]);
  runningIds.current = [
    ...running.map((i) => i.id),
    ...reported.map((r) => r.id),
  ];
  const anyRunning = runningIds.current.length > 0;
  useEffect(() => {
    if (!anyRunning) return;
    const timer = setInterval(() => {
      for (const id of runningIds.current) {
        const tracked = samplesRef.current.get(id);
        if (!tracked) continue;
        const next = rateFrom(tracked.samples, tracked.totalBytes, Date.now());
        const item = itemsRef.current.find((i) => i.id === id);
        if (item) {
          if (item.rate.stalled !== next.stalled) patch(id, { rate: next });
          continue;
        }
        setReported((list) =>
          list.some((r) => r.id === id && r.rate.stalled !== next.stalled)
            ? list.map((r) => (r.id === id ? { ...r, rate: next } : r))
            : list,
        );
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [anyRunning, patch]);

  useTaskbarProgress(taskbarProgress([...running, ...reported], failureUnseen));

  const value: DownloadQueueValue = useMemo(
    () => ({
      items,
      running,
      active,
      queued,
      settled: settledList,
      reported,
      report,
      enqueue,
      waitFor,
      cancel,
      statusFor,
      failureFor,
      nextSourceFor,
      completedFor,
      itemFor,
      onComplete,
      acknowledgeFailures,
    }),
    [
      items,
      running,
      active,
      queued,
      settledList,
      reported,
      report,
      enqueue,
      waitFor,
      cancel,
      statusFor,
      failureFor,
      nextSourceFor,
      completedFor,
      itemFor,
      onComplete,
      acknowledgeFailures,
    ],
  );

  return (
    <DownloadQueueContext.Provider value={value}>
      {children}
    </DownloadQueueContext.Provider>
  );
}

/**
 * Run `cb` whenever a download completes successfully. Used by pages to refresh
 * their installed-content view once the queue finishes one of their items.
 */
export function useDownloadComplete(cb: (item: QueueItem) => void): void {
  const { onComplete } = useDownloadQueue();
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => onComplete((item) => ref.current(item)), [onComplete]);
}
