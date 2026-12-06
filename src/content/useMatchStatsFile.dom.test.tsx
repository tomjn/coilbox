// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { MatchClockProvider, useMatchClock } from "./useMatchClock";
import { secondFrame, useStatsFrame } from "./useMatchStatsFile";

afterEach(cleanup);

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
