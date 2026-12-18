// @vitest-environment happy-dom
/**
 * Telling a briefing backdrop that failed from one still loading, so the
 * briefing can move on to the next backdrop rather than show a blank page.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("./bindings", () => ({ campaignImageRead: h.read }));

const { useCampaignMediaFailed, useMediaFailed } = await import("./mediaProbe");

/** The pictures the probe asked for, newest last. */
const pictures: { src: string; onerror: (() => void) | null }[] = [];
class FakeImage {
  onerror: (() => void) | null = null;
  set src(src: string) {
    pictures.push(this as unknown as (typeof pictures)[number]);
    (this as unknown as { url: string }).url = src;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  pictures.length = 0;
  h.read.mockReset();
});

describe("a picture's load", () => {
  it("has not failed while it loads, and has once it errors", () => {
    vi.stubGlobal("Image", FakeImage);
    const { result } = renderHook(() => useMediaFailed("sky.png"));
    expect(result.current).toBe(false);
    act(() => pictures[0]?.onerror?.());
    expect(result.current).toBe(true);
  });

  it("is not failed for a new picture after the last one failed", () => {
    vi.stubGlobal("Image", FakeImage);
    const { result, rerender } = renderHook(
      ({ src }: { src: string }) => useMediaFailed(src),
      { initialProps: { src: "a.png" } },
    );
    act(() => pictures[0]?.onerror?.());
    rerender({ src: "b.png" });
    expect(result.current).toBe(false);
  });

  it("loads a video as a video", () => {
    const create = vi.spyOn(document, "createElement");
    const { result } = renderHook(() => useMediaFailed("loop.webm"));
    const video = create.mock.results.find(
      (r) => r.value instanceof HTMLVideoElement,
    )?.value as HTMLVideoElement;
    expect(video).toBeTruthy();
    act(() => video.onerror?.(new Event("error")));
    expect(result.current).toBe(true);
    create.mockRestore();
  });

  it("is nothing to fail with no picture", () => {
    const { result } = renderHook(() => useMediaFailed(undefined));
    expect(result.current).toBe(false);
  });
});

describe("a campaign's picture", () => {
  it("has failed when its file cannot be read", async () => {
    h.read.mockRejectedValue(new Error("gone"));
    const ref = { kind: "file", file: "missing.png" } as const;
    const { result } = renderHook(() =>
      useCampaignMediaFailed("probe-campaign", ref),
    );
    await waitFor(() => expect(result.current).toBe(true));
  });

  it("has not failed while its file is read", () => {
    h.read.mockReturnValue(new Promise(() => {}));
    const ref = { kind: "file", file: "slow.png" } as const;
    const { result } = renderHook(() =>
      useCampaignMediaFailed("probe-campaign", ref),
    );
    expect(result.current).toBe(false);
  });

  it("has not failed when there is none", () => {
    const { result } = renderHook(() =>
      useCampaignMediaFailed("probe-campaign", undefined),
    );
    expect(result.current).toBe(false);
  });
});
