// @vitest-environment happy-dom
import { i18n } from "@lingui/core";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { messages as german } from "../locales/de/messages.po";
import type { MatchStats, ReplayAnalysisQueue } from "./bindings";

/** The file the next stats call answers with, told apart by `version`. */
let FILE = "first";
const statsRead = vi.fn();
let queueListener: ((event: { payload: ReplayAnalysisQueue }) => void) | null =
  null;
const QUEUE: ReplayAnalysisQueue = {
  running: null,
  queued: [],
  waitingForGame: false,
  failures: [],
  stored: 1,
  tracks: 1,
};

vi.mock("./bindings", async (original) => ({
  ...(await original<typeof import("./bindings")>()),
  contentReplayMatchStats: async (args: { gameId: string }) => {
    statsRead(args);
    if (args.gameId === "untracked") {
      const error = {
        code: "content.match_stats.no_track",
        params: {},
        fallback: "This replay has no current track.",
      };
      const message = JSON.stringify(error);
      return { stats: null, unavailable: { reason: "noTrack", message } };
    }
    return {
      stats: { version: FILE } as unknown as MatchStats,
      unavailable: null,
    };
  },
  contentAnalysisQueue: async () => ({ queue: QUEUE }),
  contentReplayAnalyses: async () => ({ analyses: [] }),
  contentReplayTracks: async () => ({
    tracks: [],
    totalBytes: 0,
    defaultBudgetBytes: null,
    recordingCosts: [],
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (
    _event: string,
    cb: (event: { payload: ReplayAnalysisQueue }) => void,
  ) => {
    queueListener = cb;
    return () => {};
  },
}));

const { MatchClockProvider, useMatchClock } = await import("./useMatchClock");
const { secondFrame, useMatchStatsFile, useStatsFrame } = await import(
  "./useMatchStatsFile"
);
const { useAnalysisQueue } = await import("./replayAnalysis");

afterEach(cleanup);

describe("useMatchStatsFile", () => {
  const version = (stats: MatchStats | null) =>
    (stats as unknown as { version: string } | null)?.version;

  it("says in the app's language why there is no file (#7187)", async () => {
    i18n.loadAndActivate({ locale: "de", messages: german });
    try {
      const { result } = renderHook(() => useMatchStatsFile("untracked"));
      await waitFor(() =>
        expect(result.current.unavailable?.message).toBe(
          "Diese Wiederholung hat keine aktuelle Spur.",
        ),
      );
    } finally {
      i18n.loadAndActivate({ locale: "en", messages: {} });
    }
  });

  it("reads the new file in every mounted reader once a run finishes (#5710)", async () => {
    const { result } = renderHook(() => {
      useAnalysisQueue();
      return {
        a: useMatchStatsFile("game"),
        b: useMatchStatsFile("game"),
      };
    });
    await waitFor(() => expect(version(result.current.b.stats)).toBe("first"));
    expect(version(result.current.a.stats)).toBe("first");
    // The two readers share one read.
    expect(statsRead).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(queueListener).not.toBeNull());

    // The run stores its analysis and its track, and the next call makes a
    // newer file.
    FILE = "second";
    act(() => queueListener?.({ payload: { ...QUEUE, stored: 2, tracks: 2 } }));
    await waitFor(() => {
      expect(version(result.current.a.stats)).toBe("second");
      expect(version(result.current.b.stats)).toBe("second");
    });
    expect(statsRead).toHaveBeenCalledTimes(2);
  });
});

function render(url = "/") {
  const renders = { count: 0 };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[url]}>
      <MatchClockProvider durationSec={125}>{children}</MatchClockProvider>
    </MemoryRouter>
  );
  const hook = renderHook(
    () => {
      renders.count++;
      return { ...useMatchClock(), frame: useStatsFrame() };
    },
    { wrapper },
  );
  return { ...hook, renders };
}

describe("useStatsFrame", () => {
  it("is null before the clock has a time, so the grid shows the whole match", () => {
    expect(render().result.current.frame).toBeNull();
  });

  it("follows a time in the address", () => {
    expect(render("/?frame=95").result.current.frame).toBe(90);
  });

  it("follows a seek", () => {
    const { result } = render();
    act(() => result.current.playback.seek(400));
    expect(result.current.frame).toBe(390);
  });

  it("renders once for each second of match time while playing", () => {
    const { result, renders } = render();
    act(() => result.current.playback.play());
    expect(result.current.frame).toBe(0);
    const before = renders.count;
    // Three seconds of frames, one at a time.
    for (let frame = 1; frame < 90; frame++)
      act(() => result.current.clock.set(frame));
    expect(result.current.frame).toBe(60);
    expect(renders.count).toBe(before + 2);
    act(() => result.current.playback.pause());
  });
});

describe("secondFrame", () => {
  const range = { firstFrame: 10, lastFrame: 100, framesPerSecond: 30 };

  it("is the first frame of the second", () => {
    expect(secondFrame(range, 10)).toBe(10);
    expect(secondFrame(range, 39)).toBe(10);
    expect(secondFrame(range, 40)).toBe(40);
  });

  it("keeps the last frame, so the end of the match counts", () => {
    expect(secondFrame(range, 100)).toBe(100);
  });
});
