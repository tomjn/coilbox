// @vitest-environment happy-dom

/**
 * What a download has to do to reach the topbar download indicator, driven
 * rather than read.
 *
 * The indicator (`DownloadQueueBadge`) shows exactly what the queue calls
 * active or queued, so a screen that calls a `dl*` binding itself never appears
 * there however long it runs (issue #1725). These tests cover the path a screen
 * now takes instead: put the request on the queue, watch it from there, and
 * still find out when it finished.
 *
 * A DOM environment is opened for this file alone, by the docblock at the top.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportDownload } from "../hub/downloadCount";
import { type DownloadProgress, dlDownloadEngineRecoil } from "./bindings";
import DownloadQueueBadge from "./DownloadQueueBadge";
import {
  DownloadQueueProvider,
  type EnqueueInput,
  useDownloadQueue,
} from "./DownloadQueueProvider";
import { downloadMapAnySource } from "./downloadMap";
import { IDLE_RATE } from "./downloadRate";
import { setHubMapBase } from "./hubMapBase";
import type { ProgressSink } from "./progressChannel";
import { useQueuedDownload } from "./useQueuedDownload";

/** One in-flight fake download, held open so a test can drive it. */
interface Pending {
  springName: string;
  progress: (p: DownloadProgress) => void;
  finish: () => void;
  fail: (message: string) => void;
}

const pending: Pending[] = [];

vi.mock("./bindings", () => ({
  dlCancel: vi.fn(async () => ({})),
  dlDownload: vi.fn(),
  dlDownloadEngineHub: vi.fn(),
  dlDownloadEngineRecoil: vi.fn(),
  dlDownloadEngineSpring: vi.fn(),
  dlDownloadFile: vi.fn(),
  dlDownloadMap: vi.fn(
    (args: {
      springName: string;
      onProgress: { onmessage: (p: DownloadProgress) => void };
    }) =>
      new Promise<{ message: string }>((resolve, reject) => {
        pending.push({
          springName: args.springName,
          progress: (p) => args.onProgress.onmessage(p),
          finish: () => resolve({ message: "ok" }),
          fail: (message) => reject(new Error(message)),
        });
      }),
  ),
}));

/** Stands in for the real warm so the queue's own wiring is what is under test. */
const { installEngine } = vi.hoisted(() => ({
  installEngine: vi.fn(async (download: () => Promise<unknown>) => {
    await download();
  }),
}));
vi.mock("./warmEngineCache", () => ({ installEngine }));

vi.mock("./downloadGame", () => ({ downloadGameAnySource: vi.fn() }));
vi.mock("./downloadMap", () => ({ downloadMapAnySource: vi.fn() }));
vi.mock("../hub/downloadCount", () => ({ reportDownload: vi.fn() }));
vi.mock("../content/bindings", () => ({
  contentRescan: vi.fn(async () => {}),
}));
vi.mock("../content/config", () => ({
  forgetScans: vi.fn(),
  invalidateScans: vi.fn(),
  rescanMounted: vi.fn(),
}));
vi.mock("../content/rapidPoolWarm", () => ({
  warmAllRoots: vi.fn(async () => {}),
}));

const wrapper = ({ children }: { children: ReactNode }) => (
  <DownloadQueueProvider>{children}</DownloadQueueProvider>
);

const mapRequest = (springName: string) =>
  ({
    kind: "map",
    label: `Map: ${springName}`,
    args: { springName },
  }) as const;

/** Wait for the queue to hand the fake binding the nth download. */
async function nextPending(index: number): Promise<Pending> {
  await waitFor(() => expect(pending.length).toBeGreaterThan(index));
  const p = pending[index];
  if (!p) throw new Error(`no pending download at ${index}`);
  return p;
}

beforeEach(() => {
  pending.length = 0;
  // `Channel` asks Tauri for a callback id the moment it is constructed, and
  // there is no Tauri behind a test. The queue only ever reads messages back
  // out of the channel it made, so an identity function is enough.
  (
    globalThis as unknown as { window: Record<string, unknown> }
  ).window.__TAURI_INTERNALS__ = {
    transformCallback: (cb: unknown) => cb,
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the download queue", () => {
  it("shows an enqueued download to the indicator", async () => {
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });

    act(() => {
      result.current.enqueue(mapRequest("Isis"));
    });

    await waitFor(() => expect(result.current.active?.label).toBe("Map: Isis"));
    expect(result.current.queued).toHaveLength(0);
  });

  it("queues a second download behind the first rather than running both", async () => {
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });

    act(() => {
      result.current.enqueue(mapRequest("Isis"));
      result.current.enqueue(mapRequest("Comet Catcher"));
    });

    await waitFor(() => expect(result.current.active?.label).toBe("Map: Isis"));
    expect(result.current.queued.map((i) => i.label)).toEqual([
      "Map: Comet Catcher",
    ]);
    expect(pending).toHaveLength(1);
  });

  it("runs a game beside a map, since they sit in different lanes", async () => {
    const { dlDownloadFile } = await import("./bindings");
    vi.mocked(dlDownloadFile).mockImplementation(() => new Promise(() => {}));
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });

    act(() => {
      result.current.enqueue(mapRequest("Isis"));
      result.current.enqueue(mapRequest("Comet Catcher"));
      result.current.enqueue({
        kind: "file",
        label: "Game: SplinterFaction",
        args: {
          url: "https://example.test/sf.sdz",
          destDir: "/root/games",
          filename: "sf.sdz",
        },
      });
    });

    await waitFor(() =>
      expect(result.current.running.map((i) => i.label)).toEqual([
        "Map: Isis",
        "Game: SplinterFaction",
      ]),
    );
    expect(result.current.queued.map((i) => i.label)).toEqual([
      "Map: Comet Catcher",
    ]);
    expect(dlDownloadFile).toHaveBeenCalledTimes(1);
  });

  it("hands back the running download's id when asked for the same one twice", async () => {
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });

    let first = "";
    let second = "";
    act(() => {
      first = result.current.enqueue(mapRequest("Isis"));
      second = result.current.enqueue(mapRequest("Isis"));
    });

    expect(second).toBe(first);
    await waitFor(() => expect(result.current.active).not.toBeNull());
    expect(result.current.queued).toHaveLength(0);
  });

  it("reports progress against the running download", async () => {
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });

    act(() => {
      result.current.enqueue(mapRequest("Isis"));
    });
    const run = await nextPending(0);

    act(() => {
      run.progress({
        phase: "downloading",
        downloadedBytes: 512,
        totalBytes: 1024,
        percent: 50,
        bytesPerSec: null,
      });
    });

    await waitFor(() =>
      expect(result.current.active?.progress?.percent).toBe(50),
    );
  });

  it("settles a waiter when the download finishes", async () => {
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });

    let settled: { status: string } | null = null;
    act(() => {
      const id = result.current.enqueue(mapRequest("Isis"));
      void result.current.waitFor(id).then((i) => {
        settled = i;
      });
    });

    const run = await nextPending(0);
    await act(async () => {
      run.finish();
    });

    await waitFor(() => expect(settled).not.toBeNull());
    expect(settled).toMatchObject({ status: "done" });
  });

  it("settles a waiter with the reason when the download fails", async () => {
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });

    let settled: { status: string; error: string | null } | null = null;
    act(() => {
      const id = result.current.enqueue(mapRequest("Isis"));
      void result.current.waitFor(id).then((i) => {
        settled = i;
      });
    });

    const run = await nextPending(0);
    await act(async () => {
      run.fail("no mirror had it");
    });

    await waitFor(() => expect(settled).not.toBeNull());
    expect(settled).toMatchObject({
      status: "error",
      error: "no mirror had it",
    });
  });

  it("settles a waiter for a download dropped from the queue before it ran", async () => {
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });

    let settled: { status: string } | null = null;
    let secondId = "";
    act(() => {
      result.current.enqueue(mapRequest("Isis"));
      secondId = result.current.enqueue(mapRequest("Comet Catcher"));
      void result.current.waitFor(secondId).then((i) => {
        settled = i;
      });
    });

    await waitFor(() => expect(result.current.queued).toHaveLength(1));
    act(() => {
      result.current.cancel(secondId);
    });

    await waitFor(() => expect(settled).not.toBeNull());
    expect(settled).toMatchObject({ status: "canceled" });
    expect(result.current.queued).toHaveLength(0);
  });

  it("answers straight away for an id it has never held", async () => {
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });
    await expect(result.current.waitFor("not-a-download")).resolves.toBeNull();
  });
});

describe("a screen's download", () => {
  it("goes on the queue, so the indicator shows it", async () => {
    const { result } = renderHook(
      () => ({
        screen: useQueuedDownload(mapRequest("Isis")),
        queue: useDownloadQueue(),
      }),
      { wrapper },
    );

    act(() => {
      void result.current.screen.start();
    });

    await waitFor(() =>
      expect(result.current.queue.active?.label).toBe("Map: Isis"),
    );
    expect(result.current.screen.busy).toBe(true);
  });

  it("reads its own progress and outcome back off the queue", async () => {
    const { result } = renderHook(() => useQueuedDownload(mapRequest("Isis")), {
      wrapper,
    });

    let settled: { status: string } | null = null;
    act(() => {
      void result.current.start().then((i) => {
        settled = i;
      });
    });

    const run = await nextPending(0);
    act(() => {
      run.progress({
        phase: "downloading",
        downloadedBytes: 256,
        totalBytes: 1024,
        percent: 25,
        bytesPerSec: null,
      });
    });
    await waitFor(() => expect(result.current.progress?.percent).toBe(25));

    await act(async () => {
      run.finish();
    });
    await waitFor(() => expect(settled).toMatchObject({ status: "done" }));
    expect(result.current.busy).toBe(false);
  });

  it("shows a download for the same map started elsewhere as busy", async () => {
    const { result } = renderHook(
      () => ({
        screen: useQueuedDownload(mapRequest("Isis")),
        queue: useDownloadQueue(),
      }),
      { wrapper },
    );

    act(() => {
      result.current.queue.enqueue(mapRequest("Isis"));
    });

    await waitFor(() => expect(result.current.screen.busy).toBe(true));
  });

  it("takes a request built at click time", async () => {
    const { result } = renderHook(
      () => ({ screen: useQueuedDownload(), queue: useDownloadQueue() }),
      { wrapper },
    );

    act(() => {
      void result.current.screen.start(mapRequest("Comet Catcher"));
    });

    await waitFor(() =>
      expect(result.current.queue.active?.label).toBe("Map: Comet Catcher"),
    );
    expect(result.current.screen.busy).toBe(true);
  });

  it("does nothing when there is no request to make", async () => {
    const { result } = renderHook(() => useQueuedDownload(null), { wrapper });
    await expect(result.current.start()).resolves.toBeNull();
    expect(pending).toHaveLength(0);
  });
});

/**
 * A screen keeps its own failure message after the queue has thrown the row
 * away (issue #1860).
 *
 * Settled rows are pruned a few seconds after they settle, so the topbar
 * indicator does not fill up with downloads that are over. That pruning used to
 * take the failure message with it: four seconds after a download failed, the
 * screen that asked for it went quiet and its button offered the download again
 * as though nothing had been tried. The queue now remembers the last failure per
 * request identity, outside the rows it prunes, so the screen can still say what
 * happened.
 *
 * The clock is faked here so the four second wait does not have to be sat
 * through. `shouldAdvanceTime` keeps real time moving underneath, which is what
 * `waitFor` needs to poll.
 */
// Stands in for navigating away from the panel that started the download
// and coming back to it: the same provider, a fresh mount of the screen.
function Panel() {
  const dl = useQueuedDownload(mapRequest("Isis"));
  return (
    <div>
      <button type="button" onClick={() => void dl.start()}>
        Download
      </button>
      <span data-testid="why">{dl.error ?? ""}</span>
    </div>
  );
}

describe("a download that failed", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Run the fake download at `index` and fail it with `message`. */
  async function failed(index: number, message: string) {
    const run = await nextPending(index);
    await act(async () => {
      run.fail(message);
    });
  }

  /** Let the prune timer fire. Comfortably past `PRUNE_MS`. */
  async function prunePasses() {
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
  }

  it("still says why once the queue has dropped the row", async () => {
    const { result } = renderHook(
      () => ({
        screen: useQueuedDownload(mapRequest("Isis")),
        queue: useDownloadQueue(),
      }),
      { wrapper },
    );

    act(() => {
      void result.current.screen.start();
    });
    await failed(0, "no mirror had it");
    await waitFor(() =>
      expect(result.current.screen.error).toBe("no mirror had it"),
    );

    await prunePasses();

    expect(result.current.queue.items).toHaveLength(0);
    expect(result.current.screen.error).toBe("no mirror had it");
  });

  it("says why to a screen opened after the row was dropped", async () => {
    const panel = (open: boolean) => (
      <DownloadQueueProvider>{open ? <Panel /> : null}</DownloadQueueProvider>
    );

    const { rerender } = render(panel(true));
    act(() => {
      screen.getByRole("button", { name: "Download" }).click();
    });
    await failed(0, "no mirror had it");
    await waitFor(() =>
      expect(screen.getByTestId("why").textContent).toBe("no mirror had it"),
    );
    await prunePasses();

    rerender(panel(false));
    rerender(panel(true));

    expect(screen.getByTestId("why").textContent).toBe("no mirror had it");
  });

  it("drops the message the moment the download is tried again", async () => {
    const { result } = renderHook(() => useQueuedDownload(mapRequest("Isis")), {
      wrapper,
    });

    act(() => {
      void result.current.start();
    });
    await failed(0, "no mirror had it");
    await prunePasses();
    expect(result.current.error).toBe("no mirror had it");

    act(() => {
      void result.current.start();
    });
    await waitFor(() => expect(result.current.error).toBeNull());
    expect(result.current.busy).toBe(true);
  });

  it("keeps a cancelled download from leaving a message behind", async () => {
    const { result } = renderHook(
      () => ({
        screen: useQueuedDownload(mapRequest("Isis")),
        queue: useDownloadQueue(),
      }),
      { wrapper },
    );

    act(() => {
      void result.current.screen.start();
    });
    await failed(0, "download canceled");
    await prunePasses();

    expect(result.current.screen.error).toBeNull();
  });
});

/**
 * The rate estimator itself is tested in `downloadRate.test.ts`. These cover
 * the wiring: a screen reads speed and time left off the queue item, computed
 * from the events that download's own source actually sent (issue #1726).
 */
describe("the queue's speed estimate", () => {
  /** Feed `count` events a second apart, on a clock the test controls. */
  function stream(
    run: Pending,
    count: number,
    at: (i: number) => DownloadProgress,
  ) {
    const clock = vi.spyOn(Date, "now");
    for (let i = 0; i < count; i++) {
      clock.mockReturnValue(1_000_000 + i * 1000);
      act(() => run.progress(at(i)));
    }
    clock.mockRestore();
  }

  it("reads a speed and a time left off an HTTP download's byte counts", async () => {
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });
    act(() => {
      result.current.enqueue(mapRequest("Isis"));
    });
    const run = await nextPending(0);

    // 1 MB/s against a 10 MB total, so five seconds in there are five to go.
    stream(run, 6, (i) => ({
      phase: "downloading",
      downloadedBytes: i * 1_000_000,
      totalBytes: 10_000_000,
      percent: i * 10,
      bytesPerSec: null,
    }));

    expect(result.current.active?.rate.bytesPerSec).toBeCloseTo(1_000_000, -1);
    expect(result.current.active?.rate.secondsLeft).toBe(5);
    expect(result.current.active?.rate.stalled).toBe(false);
  });

  it("still finds a time left when the source only reports a percentage", async () => {
    // pr-downloader's usual output: a percentage, no byte counts and no rate.
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });
    act(() => {
      result.current.enqueue(mapRequest("Isis"));
    });
    const run = await nextPending(0);

    stream(run, 5, (i) => ({
      phase: "downloading",
      downloadedBytes: 0,
      totalBytes: null,
      percent: i * 10,
      bytesPerSec: null,
    }));

    expect(result.current.active?.rate.bytesPerSec).toBeNull();
    expect(result.current.active?.rate.secondsLeft).toBe(6);
  });

  it("gives a fresh download no rate to read yet", async () => {
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });
    act(() => {
      result.current.enqueue(mapRequest("Isis"));
    });
    const run = await nextPending(0);

    stream(run, 1, () => ({
      phase: "downloading",
      downloadedBytes: 1024,
      totalBytes: 10_000_000,
      percent: 0.01,
      bytesPerSec: null,
    }));

    expect(result.current.active?.rate.bytesPerSec).toBeNull();
    expect(result.current.active?.rate.secondsLeft).toBeNull();
    expect(result.current.active?.startedAt).not.toBeNull();
  });
});

/**
 * A download the queue does not run but the indicator should still show: the
 * app updater fetching its own installer (issue #1790). It must not take a
 * queue slot, because an app update waiting behind a map is the wrong answer,
 * and it must still get the same speed and time left as everything else.
 */
describe("a download reported from outside the queue", () => {
  const bytes = (downloadedBytes: number): DownloadProgress => ({
    phase: "downloading",
    downloadedBytes,
    totalBytes: 10_000_000,
    percent: downloadedBytes / 100_000,
    bytesPerSec: null,
  });

  it("shows in the indicator without taking the running slot", async () => {
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });

    act(() => {
      result.current.enqueue(mapRequest("Isis"));
      result.current.report("app-update", {
        label: "Coilbox 1.2.3",
        progress: bytes(0),
      });
    });

    await waitFor(() => expect(result.current.active?.label).toBe("Map: Isis"));
    expect(result.current.reported.map((r) => r.label)).toEqual([
      "Coilbox 1.2.3",
    ]);
    expect(result.current.queued).toHaveLength(0);
    // The map still ran: a reported download waits for nothing and blocks
    // nothing.
    expect(pending).toHaveLength(1);
  });

  it("estimates its speed and time left the same way the queue does", async () => {
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });

    const clock = vi.spyOn(Date, "now");
    for (let i = 0; i < 6; i++) {
      clock.mockReturnValue(1_000_000 + i * 1000);
      act(() => {
        result.current.report("app-update", {
          label: "Coilbox 1.2.3",
          progress: bytes(i * 1_000_000),
        });
      });
    }
    clock.mockRestore();

    const item = result.current.reported[0];
    expect(item.rate.bytesPerSec).toBeCloseTo(1_000_000, -1);
    expect(item.rate.secondsLeft).toBe(5);
    expect(item.startedAt).toBe(1_000_000);
  });

  it("drops out of the indicator when the reporter says it is over", async () => {
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });

    act(() => {
      result.current.report("app-update", {
        label: "Coilbox 1.2.3",
        progress: bytes(0),
      });
    });
    expect(result.current.reported).toHaveLength(1);

    act(() => {
      result.current.report("app-update", null);
    });
    expect(result.current.reported).toHaveLength(0);
  });

  it("empties the bar when a download moves on to another source (issue #2861)", async () => {
    // A source that failed partway leaves a percentage that measures nothing
    // the source now running is doing, and a speed and time left worked out
    // from a transfer that is over. The chain says "nothing measured yet" by
    // reporting null, and the queue has to take the old numbers down.
    let sink: ProgressSink | null = null;
    vi.mocked(downloadMapAnySource).mockImplementationOnce(async (args) => {
      sink = args.onProgress;
      return "springfiles mirror";
    });

    const { result } = renderHook(() => useDownloadQueue(), { wrapper });
    act(() => {
      result.current.enqueue({
        kind: "mapAnySource",
        label: "Map: Isis",
        args: { mapName: "Isis" },
      });
    });
    await waitFor(() => expect(sink).not.toBeNull());
    const report = sink as unknown as ProgressSink;

    act(() => {
      report({
        phase: "downloading",
        downloadedBytes: 40,
        totalBytes: 1000,
        percent: 4,
        bytesPerSec: null,
      });
    });
    await waitFor(() =>
      expect(result.current.items[0]?.progress?.percent).toBe(4),
    );

    act(() => {
      report(null);
    });
    await waitFor(() => expect(result.current.items[0]?.progress).toBeNull());
    expect(result.current.items[0]?.rate).toEqual(IDLE_RATE);
  });

  it("tells the hub once when a download finishes, and not when it fails", async () => {
    vi.mocked(downloadMapAnySource)
      .mockResolvedValueOnce("springfiles mirror")
      .mockRejectedValueOnce(new Error("no mirror had it"));

    const { result } = renderHook(() => useDownloadQueue(), { wrapper });
    const finished = {
      kind: "mapAnySource",
      label: "Map: Isis",
      args: { mapName: "Isis" },
    } as const;
    act(() => {
      result.current.enqueue(finished);
    });
    await waitFor(() => expect(result.current.items[0]?.status).toBe("done"));
    expect(reportDownload).toHaveBeenCalledTimes(1);
    expect(reportDownload).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "mapAnySource", label: "Map: Isis" }),
    );

    act(() => {
      result.current.enqueue({
        kind: "mapAnySource",
        label: "Map: Comet Catcher",
        args: { mapName: "Comet Catcher" },
      });
    });
    await waitFor(() =>
      expect(
        result.current.items.find((i) => i.label === "Map: Comet Catcher")
          ?.status,
      ).toBe("error"),
    );
    expect(reportDownload).toHaveBeenCalledTimes(1);
  });

  it("tells the hub nothing when a running download is cancelled", async () => {
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });
    let id = "";
    act(() => {
      id = result.current.enqueue(mapRequest("Isis"));
    });
    const run = await nextPending(0);

    act(() => {
      result.current.cancel(id);
    });
    await act(async () => {
      run.fail("download canceled");
    });

    await waitFor(() =>
      expect(result.current.items[0]?.status).toBe("canceled"),
    );
    expect(reportDownload).not.toHaveBeenCalled();
  });

  it("tells the hub once when the same download is enqueued twice", async () => {
    vi.mocked(downloadMapAnySource).mockResolvedValue("springfiles mirror");
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });
    const request = {
      kind: "mapAnySource",
      label: "Map: Isis",
      args: { mapName: "Isis" },
    } as const;

    act(() => {
      result.current.enqueue(request);
      result.current.enqueue(request);
    });

    await waitFor(() => expect(result.current.items[0]?.status).toBe("done"));
    expect(downloadMapAnySource).toHaveBeenCalledTimes(1);
    expect(reportDownload).toHaveBeenCalledTimes(1);
  });

  it("tells the hub after a hub engine installs and after it updates, and a failed ping fails neither", async () => {
    const actual = await vi.importActual<typeof import("../hub/downloadCount")>(
      "../hub/downloadCount",
    );
    vi.mocked(reportDownload).mockImplementation(actual.reportDownload);
    const fetchMock = vi.fn(async () => {
      throw new Error("offline");
    });
    vi.stubGlobal("fetch", fetchMock);
    setHubMapBase("https://hub.test");

    const { result } = renderHook(() => useDownloadQueue(), { wrapper });
    const build = (sha256: string): EnqueueInput => ({
      kind: "engineHub",
      label: "Engine 2026.07.04",
      args: {
        version: "2026.07.04",
        sources: ["https://example.invalid/engine.7z"],
        sha256,
        writePath: "/data",
      },
    });

    // An update is the same request again with the replaced build's hash.
    for (const [run, sha256] of ["ab".repeat(32), "cd".repeat(32)].entries()) {
      let id = "";
      let status: string | undefined;
      act(() => {
        id = result.current.enqueue(build(sha256));
        void result.current.waitFor(id).then((i) => {
          status = i?.status;
        });
      });
      await waitFor(() => expect(status).toBe("done"));
      expect(fetchMock).toHaveBeenCalledTimes(run + 1);
      expect(fetchMock).toHaveBeenLastCalledWith(
        "https://hub.test/api/v1/engines/downloaded",
        expect.objectContaining({ body: JSON.stringify({ sha256 }) }),
      );
    }

    setHubMapBase(null);
    vi.unstubAllGlobals();
  });

  it("runs an engine download through the archive-cache warm", async () => {
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });

    act(() => {
      result.current.enqueue({
        kind: "engineRecoil",
        label: "Engine 2026.07.04",
        args: {
          version: "2026.07.04",
          assetUrl: "https://example.invalid/engine.7z",
          writePath: "/data",
        },
      });
    });

    await waitFor(() => expect(installEngine).toHaveBeenCalled());
    // The warm owns the download rather than running beside it, so a new engine
    // is on disk before anything tries to read its library.
    expect(dlDownloadEngineRecoil).toHaveBeenCalledWith(
      expect.objectContaining({ version: "2026.07.04" }),
    );
  });
});

function Grab({
  onQueue,
}: {
  onQueue: (queue: ReturnType<typeof useDownloadQueue>) => void;
}) {
  onQueue(useDownloadQueue());
  return null;
}

describe("the indicator's popover", () => {
  it("says what each download is and how big the queue is (issue #3141)", async () => {
    const { dlDownloadFile } = await import("./bindings");
    vi.mocked(dlDownloadFile).mockImplementation(() => new Promise(() => {}));
    let queue: ReturnType<typeof useDownloadQueue> | null = null;
    render(
      <MemoryRouter>
        <DownloadQueueProvider>
          <Grab
            onQueue={(q) => {
              queue = q;
            }}
          />
          <DownloadQueueBadge />
        </DownloadQueueProvider>
      </MemoryRouter>,
    );

    act(() => {
      queue?.enqueue({ ...mapRequest("Isis"), sizeBytes: 1024 * 1024 });
      queue?.enqueue({
        ...mapRequest("Comet Catcher"),
        sizeBytes: 2 * 1024 * 1024,
      });
      queue?.enqueue(mapRequest("Tabula"));
      queue?.enqueue({
        kind: "file",
        label: "Game: SplinterFaction",
        args: {
          url: "https://example.test/sf.sdz",
          destDir: "/root/games",
          filename: "sf.sdz",
        },
      });
    });

    const pill = await screen.findByRole("button", { name: /^Downloads: 4/ });
    fireEvent.click(pill);

    const heading = await screen.findByText(
      "Queued (2) · 2.0 MB + 1 of unknown size",
    );
    const list = heading.nextElementSibling;
    expect(list?.tagName).toBe("UL");
    expect(list?.className).toContain("overflow-y-auto");
    expect(screen.getAllByRole("img", { name: "Map" })).toHaveLength(3);
    expect(screen.getAllByRole("img", { name: "Game" })).toHaveLength(1);
    expect(screen.getByText("2.0 MB")).toBeTruthy();
  });
});

describe("rescanning after a run of downloads", () => {
  // The rule: every finished download forgets the scans at once, and the lists
  // on screen rescan when its lane has nothing else queued or running.
  it("forgets the scans per map and rescans once for a pack of three", async () => {
    const { forgetScans, rescanMounted } = await import("../content/config");
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });

    act(() => {
      for (const name of ["Isis", "Comet Catcher", "Tabula"])
        result.current.enqueue(mapRequest(name));
    });

    for (const index of [0, 1]) {
      const run = await nextPending(index);
      await act(async () => {
        run.finish();
      });
      await waitFor(() => expect(forgetScans).toHaveBeenCalledTimes(index + 1));
      expect(rescanMounted).not.toHaveBeenCalled();
    }

    const last = await nextPending(2);
    await act(async () => {
      last.finish();
    });
    await waitFor(() => expect(forgetScans).toHaveBeenCalledTimes(3));
    expect(rescanMounted).toHaveBeenCalledTimes(1);
  });

  it("still rescans when the last of the run fails", async () => {
    const { forgetScans, rescanMounted } = await import("../content/config");
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });

    act(() => {
      result.current.enqueue(mapRequest("Isis"));
      result.current.enqueue(mapRequest("Comet Catcher"));
    });

    const first = await nextPending(0);
    await act(async () => {
      first.finish();
    });
    const second = await nextPending(1);
    expect(rescanMounted).not.toHaveBeenCalled();
    await act(async () => {
      second.fail("no mirror had it");
    });

    await waitFor(() => expect(rescanMounted).toHaveBeenCalledTimes(1));
    expect(forgetScans).toHaveBeenCalledTimes(1);
  });

  it("does not rescan for a download that added nothing", async () => {
    const { forgetScans, rescanMounted } = await import("../content/config");
    const { result } = renderHook(() => useDownloadQueue(), { wrapper });

    let settled: { status: string } | null = null;
    act(() => {
      const id = result.current.enqueue(mapRequest("Isis"));
      void result.current.waitFor(id).then((i) => {
        settled = i;
      });
    });
    const run = await nextPending(0);
    await act(async () => {
      run.fail("no mirror had it");
    });

    await waitFor(() => expect(settled).not.toBeNull());
    expect(forgetScans).not.toHaveBeenCalled();
    expect(rescanMounted).not.toHaveBeenCalled();
  });
});
