// @vitest-environment happy-dom
/**
 * The map info kept for each project is written when the page closes or the
 * project changes, into the folder it was made for (#6237).
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultMapinfoDraft, type MapinfoDraft } from "./mapinfoForm";

const m = vi.hoisted(() => ({ store: {} as Record<string, unknown> }));

vi.mock("@picoframe/frame", async () => {
  const { useState } = await import("react");
  return {
    ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
    // The kept value outlives the page, so it is held in the test.
    useSetting: (key: string, fallback: unknown) => {
      const [value, set] = useState(m.store[key] ?? fallback);
      return [
        value,
        (next: unknown) => {
          m.store[key] = next;
          set(next);
        },
      ];
    },
  };
});

const { useProjectMapinfo } = await import("./projectMapinfo");

/** The page holds its map info in state, so the same one comes back each render. */
const forms = new Map<string, MapinfoDraft>();
const named = (name: string): MapinfoDraft => {
  const form = forms.get(name) ?? { ...defaultMapinfoDraft, name };
  forms.set(name, form);
  return form;
};

const kept = () =>
  m.store["mapconv.projectMapinfo"] as Record<
    string,
    { mapinfo: MapinfoDraft }
  >;

beforeEach(() => {
  m.store = {};
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useProjectMapinfo", () => {
  it("writes a change still waiting when the page closes", () => {
    const { unmount } = renderHook(() =>
      useProjectMapinfo("/maps/A", named("A"), undefined),
    );
    act(() => vi.advanceTimersByTime(200));
    expect(kept()).toBeUndefined();
    unmount();
    expect(kept()["/maps/A"].mapinfo.name).toBe("A");
  });

  it("writes a waiting change into the folder it was made for", () => {
    const { rerender } = renderHook(
      ({ dir, name }) => useProjectMapinfo(dir, named(name), undefined),
      { initialProps: { dir: "/maps/A", name: "A" } },
    );
    act(() => vi.advanceTimersByTime(200));
    rerender({ dir: "/maps/B", name: "B" });
    expect(kept()["/maps/A"].mapinfo.name).toBe("A");
    expect(kept()["/maps/B"]).toBeUndefined();
    act(() => vi.advanceTimersByTime(400));
    expect(kept()["/maps/A"].mapinfo.name).toBe("A");
    expect(kept()["/maps/B"].mapinfo.name).toBe("B");
  });

  it("writes once for a change that was already written", () => {
    const { unmount } = renderHook(() =>
      useProjectMapinfo("/maps/A", named("A"), undefined),
    );
    act(() => vi.advanceTimersByTime(400));
    m.store["mapconv.projectMapinfo"] = {};
    unmount();
    expect(kept()).toEqual({});
  });
});
