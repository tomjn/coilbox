// @vitest-environment happy-dom

/**
 * What the drag message is told while a part moves (#7130).
 */

import { i18n } from "@lingui/core";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { SceneState } from "./sceneState";
import { useModelShortcuts } from "./useModelShortcuts";

afterEach(() => {
  cleanup();
  i18n.activate("en");
});

function snapChanges() {
  const state = { snapping: true } as SceneState;
  const setSteppedBy = vi.fn();
  const setSlidBy = vi.fn();
  renderHook(() =>
    useModelShortcuts(
      { current: state },
      {
        selectedIdsRef: { current: [] },
        setSnapped: vi.fn(),
        setSnappedTo: vi.fn(),
        setSteppedBy,
        setSlidBy,
        setMode: vi.fn(),
        setShortcutsOpen: vi.fn(),
        setDrawMode: vi.fn(),
        toggleSkeleton: vi.fn(),
        snapEnabled: true,
        toggleSnapping: vi.fn(),
        toggleFourViews: vi.fn(),
      },
    ),
  );
  return { state, setSteppedBy, setSlidBy };
}

it("writes the step and the slide's offsets the way the language does", () => {
  const { state, setSteppedBy, setSlidBy } = snapChanges();
  i18n.loadAndActivate({ locale: "de", messages: {} });

  state.onSnapChange(false, undefined, 0.25, [1.5, -0.75]);

  expect(setSteppedBy).toHaveBeenLastCalledWith("0,25");
  expect(setSlidBy).toHaveBeenLastCalledWith("1,5 · -0,75");
});

it("clears both when nothing steps or slides", () => {
  const { state, setSteppedBy, setSlidBy } = snapChanges();

  state.onSnapChange(false);

  expect(setSteppedBy).toHaveBeenLastCalledWith(null);
  expect(setSlidBy).toHaveBeenLastCalledWith(null);
});
