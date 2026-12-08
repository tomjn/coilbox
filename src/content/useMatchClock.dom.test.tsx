// @vitest-environment happy-dom

/**
 * The replay page's match clock (#5305): the range it runs over with and
 * without a recorded track, and what happens to the time when a track takes
 * the range over.
 */

import { act, cleanup, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  durationRange,
  MatchClockProvider,
  useMatchClock,
  useMatchFrameValue,
  useSettledFrame,
} from "./useMatchClock";

afterEach(cleanup);

function open(durationSec: number, url = "/replay") {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[url]}>
      <MatchClockProvider durationSec={durationSec}>
        {children}
      </MatchClockProvider>
    </MemoryRouter>
  );
  return renderHook(
    () => ({ ...useMatchClock(), settledFrame: useSettledFrame() }),
    { wrapper },
  );
}

const TRACK = { firstFrame: 30, lastFrame: 900, framesPerSecond: 30 };

describe("a replay with no recording", () => {
  it("has a clock whose range is its duration, at 30 frames a second", () => {
    const { result } = open(125);
    expect(result.current.range).toEqual({
      firstFrame: 0,
      lastFrame: 3750,
      framesPerSecond: 30,
      source: "duration",
    });
    expect(result.current.clock.frame).toBe(0);
  });

  it("opens at the address's time, held inside the duration", () => {
    expect(open(125, "/replay?frame=600").result.current.clock.frame).toBe(600);
    cleanup();
    expect(open(125, "/replay?frame=99999").result.current.clock.frame).toBe(
      3750,
    );
  });

  it("has an empty range when the replay gives no duration", () => {
    expect(durationRange(Number.NaN).lastFrame).toBe(0);
    expect(durationRange(-5).lastFrame).toBe(0);
  });

  it("can be played and seeked like a recorded one", () => {
    const { result } = open(125);
    act(() => result.current.playback.seek(450));
    expect(result.current.clock.frame).toBe(450);
    expect(result.current.settledFrame).toBe(450);
    act(() => result.current.playback.seek(99999));
    expect(result.current.clock.frame).toBe(3750);
  });
});

describe("a recording that loads after the page opens", () => {
  it("takes the range, and puts a clock nobody moved at the address's time inside the track", () => {
    // Frame 10 is inside the duration but before the track's first frame.
    const { result } = open(125, "/replay?frame=10");
    expect(result.current.clock.frame).toBe(10);
    act(() => {
      result.current.adoptTrack(TRACK);
    });
    expect(result.current.range).toEqual({ ...TRACK, source: "track" });
    expect(result.current.clock.frame).toBe(30);
    expect(result.current.settledFrame).toBe(30);
  });

  it("goes to the address's time when the duration held it short", () => {
    // A track may run past the replay's whole seconds.
    const { result } = open(20, "/replay?frame=800");
    expect(result.current.clock.frame).toBe(600);
    act(() => {
      result.current.adoptTrack(TRACK);
    });
    expect(result.current.clock.frame).toBe(800);
  });

  it("keeps a time somebody chose, held inside the track", () => {
    const { result } = open(125);
    act(() => result.current.playback.seek(2000));
    act(() => {
      result.current.adoptTrack(TRACK);
    });
    expect(result.current.clock.frame).toBe(900);
  });

  it("keeps the speed, and gives the range back when the track goes", () => {
    const { result } = open(125);
    act(() => result.current.playback.setSpeed(4));
    let stop = () => {};
    act(() => {
      stop = result.current.adoptTrack(TRACK);
    });
    expect(result.current.playback.getSnapshot().speed).toBe(4);
    // The new playback holds the clock to the track.
    act(() => result.current.playback.seek(0));
    expect(result.current.clock.frame).toBe(30);
    act(() => result.current.playback.seek(500));

    act(() => stop());
    expect(result.current.range.source).toBe("duration");
    expect(result.current.clock.frame).toBe(500);
  });
});

type Held = { current: ReturnType<typeof useMatchClock> | null };

/** Hands the clock inside a routed page back to the test. */
function Probe({ held }: { held: Held }) {
  held.current = useMatchClock();
  return null;
}

describe("an address whose time changes while the page is open", () => {
  function openRouted(url = "/replay") {
    const held: Held = { current: null };
    const router = createMemoryRouter(
      [
        {
          path: "/replay",
          element: (
            <MatchClockProvider durationSec={125}>
              <Probe held={held} />
            </MatchClockProvider>
          ),
        },
      ],
      { initialEntries: [url] },
    );
    render(<RouterProvider router={router} />);
    const match = () => {
      if (!held.current) throw new Error("no match clock");
      return held.current;
    };
    const go = (to: string | number) =>
      act(async () => {
        // The two forms are separate overloads.
        if (typeof to === "number") await router.navigate(to);
        else await router.navigate(to);
      });
    return { router, match, go };
  }

  it("moves the match to it, and settles there", async () => {
    const { router, match, go } = openRouted("/replay?frame=60");
    await go("/replay?frame=600");
    expect(match().clock.frame).toBe(600);
    expect(match().settled.get()).toBe(600);
    expect(router.state.location.search).toBe("?frame=600");
  });

  it("holds it inside the match, without adding a history entry", async () => {
    const { router, match, go } = openRouted("/replay?frame=60");
    await go("/replay?frame=99999");
    expect(match().clock.frame).toBe(3750);
    expect(router.state.location.search).toBe("?frame=3750");
    expect(router.state.historyAction).toBe("REPLACE");
    await go(-1);
    expect(match().clock.frame).toBe(60);
  });

  it("stops a match that is playing", async () => {
    const { match, go } = openRouted();
    act(() => match().playback.play());
    await go("/replay?frame=600");
    expect(match().playback.getSnapshot().playing).toBe(false);
    expect(match().clock.frame).toBe(600);
  });

  it("leaves the match where it is for a time that is not a number", async () => {
    const { match, go } = openRouted("/replay?frame=60");
    await go("/replay?frame=soon");
    expect(match().clock.frame).toBe(60);
    await go("/replay");
    expect(match().clock.frame).toBe(60);
  });

  it("goes back to a time it left, after the address lost it", async () => {
    const { match, go } = openRouted("/replay?frame=60");
    await go("/replay");
    act(() => match().playback.seek(900, { settle: false }));
    await go("/replay?frame=60");
    expect(match().clock.frame).toBe(60);
  });

  it("does not seek again to a time the clock wrote there itself", async () => {
    const { router, match } = openRouted("/replay?frame=60");
    // The address holds a whole frame, so a second seek would round the clock.
    await act(async () => match().playback.seek(450.4));
    expect(router.state.location.search).toBe("?frame=450");
    expect(match().clock.frame).toBe(450.4);
    // Nor when a later drag has moved on before the address is read.
    await act(async () => {
      match().playback.seek(500);
      match().playback.seek(700, { settle: false });
    });
    expect(match().clock.frame).toBe(700);
  });
});

describe("useMatchFrameValue", () => {
  function selectBy(bucket: number) {
    const renders = { count: 0 };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <MemoryRouter>
        <MatchClockProvider durationSec={125}>{children}</MatchClockProvider>
      </MemoryRouter>
    );
    const hook = renderHook(
      () => {
        renders.count++;
        return {
          ...useMatchClock(),
          value: useMatchFrameValue((frame) => Math.floor(frame / bucket)),
        };
      },
      { wrapper },
    );
    return { ...hook, renders };
  }

  it("follows a drag at most once every 150 ms, and takes the settled frame when it ends", () => {
    vi.useFakeTimers();
    try {
      const { result } = selectBy(100);
      act(() => result.current.playback.seek(250, { settle: false }));
      expect(result.current.value).toBe(2);
      // Inside the window: held back.
      act(() => result.current.playback.seek(350, { settle: false }));
      expect(result.current.value).toBe(2);
      act(() => {
        vi.advanceTimersByTime(150);
      });
      expect(result.current.value).toBe(3);
      act(() => result.current.playback.seek(450, { settle: false }));
      act(() => result.current.playback.settle());
      expect(result.current.value).toBe(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it("follows the clock while playing, rendering only when the value changes", () => {
    const { result, renders } = selectBy(100);
    act(() => result.current.playback.play());
    const before = renders.count;
    // Fifty frames inside one bucket, then the next bucket.
    for (let frame = 1; frame <= 50; frame++)
      act(() => result.current.clock.set(frame));
    expect(renders.count).toBe(before);
    expect(result.current.value).toBe(0);
    act(() => result.current.clock.set(100));
    expect(result.current.value).toBe(1);
    expect(renders.count).toBe(before + 1);
    act(() => result.current.playback.pause());
  });
});
