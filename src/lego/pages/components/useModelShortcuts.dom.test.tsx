// @vitest-environment happy-dom

/**
 * What the drag message is told while a part moves (#7130).
 */

import { i18n } from "@lingui/core";
import { cleanup, renderHook } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SceneState } from "./sceneState";
import { useModelShortcuts } from "./useModelShortcuts";

afterEach(() => {
  cleanup();
  i18n.activate("en");
});

function snapChanges() {
  const state = {
    snapping: true,
    vertexSnap: false,
    dragging: false,
    targetAnchors: null,
    measure: {},
    // Already off, so letting go of Alt does not reattach the gizmo.
    render: () => {},
  } as unknown as SceneState;
  const setSteppedBy = vi.fn();
  const setSlidBy = vi.fn();
  const { rerender } = renderHook(() =>
    useModelShortcuts(
      { current: state },
      {
        selectedIdsRef: { current: [] },
        setSnapped: vi.fn(),
        setSnappedTo: vi.fn(),
        setVertexOf: vi.fn(),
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
  return { state, setSteppedBy, setSlidBy, rerender };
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

describe("holding V for vertices", () => {
  const press = (
    type: "keydown" | "keyup",
    init: KeyboardEventInit,
    target: EventTarget = window,
  ) => {
    target.dispatchEvent(
      new KeyboardEvent(type, { bubbles: true, code: "KeyV", ...init }),
    );
  };

  it("is on from the key down to the key up", () => {
    const { state } = snapChanges();
    press("keydown", { key: "v" });
    expect(state.vertexSnap).toBe(true);
    press("keyup", { key: "v" });
    expect(state.vertexSnap).toBe(false);
  });

  it("is let go after a render, as a drag makes one with each move", () => {
    const { state, rerender } = snapChanges();
    press("keydown", { key: "v" });
    rerender();
    press("keyup", { key: "v" });
    expect(state.vertexSnap).toBe(false);
  });

  it.each([
    ["with Alt held", { key: "v", altKey: true }],
    ["as another character", { key: "√" }],
  ])("is let go %s", (_, up) => {
    const { state } = snapChanges();
    state.dragging = true;
    press("keydown", { key: "v" });
    press("keyup", up);
    expect(state.vertexSnap).toBe(false);
  });

  it("is let go when the window loses the keyboard", () => {
    const { state } = snapChanges();
    press("keydown", { key: "v" });
    window.dispatchEvent(new Event("blur"));
    expect(state.vertexSnap).toBe(false);
  });

  it("is off for Cmd V, and Cmd lets it go", () => {
    const { state } = snapChanges();
    press("keydown", { key: "v", metaKey: true });
    expect(state.vertexSnap).toBe(false);
    press("keydown", { key: "v" });
    press("keydown", { key: "Meta", code: "MetaLeft", metaKey: true });
    expect(state.vertexSnap).toBe(false);
  });

  it("is off while typing in a field", () => {
    const { state } = snapChanges();
    const field = document.body.appendChild(document.createElement("input"));
    press("keydown", { key: "v" }, field);
    expect(state.vertexSnap).toBe(false);
    field.remove();
  });

  it("takes the measure tool's mark away as soon as it is let go", () => {
    const { state } = snapChanges();
    state.seatMark = new THREE.Object3D() as SceneState["seatMark"];
    state.seatOutline = { visible: true } as SceneState["seatOutline"];
    press("keydown", { key: "v" });
    state.measure.marked = true;
    press("keyup", { key: "v" });
    expect(state.seatMark.visible).toBe(false);
  });
});
