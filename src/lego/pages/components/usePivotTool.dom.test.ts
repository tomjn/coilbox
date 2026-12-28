// @vitest-environment happy-dom

import { cleanup, fireEvent, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { LegoProject } from "../../model";
import type { SceneState } from "./sceneState";
import { usePivotTool } from "./usePivotTool";

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

/** The tool on, with no scene until a test gives it one. */
function on() {
  const sceneRef: { current: SceneState | null } = { current: null };
  const onStop = vi.fn();
  renderHook(() =>
    usePivotTool(sceneRef, false, {
      pieceId: "leg",
      project: {} as LegoProject,
      onStop,
      measuring: false,
      stopMeasuring: () => {},
      pickingGuide: false,
      stopPickingGuide: () => {},
    }),
  );
  return { sceneRef, onStop };
}

describe("Escape with the turning point tool on", () => {
  it("ends it", () => {
    const { onStop } = on();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("is left to a field with the cursor in it", () => {
    const { onStop } = on();
    const field = document.body.appendChild(document.createElement("input"));
    fireEvent.keyDown(field, { key: "Escape" });
    expect(onStop).not.toHaveBeenCalled();
  });

  it("does nothing during a drag", () => {
    const { sceneRef, onStop } = on();
    sceneRef.current = { dragging: true } as SceneState;
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onStop).not.toHaveBeenCalled();
  });

  it("is ignored once something else has used it", () => {
    const { onStop } = on();
    const menu = document.body.appendChild(document.createElement("div"));
    menu.addEventListener("keydown", (event) => event.preventDefault());
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(onStop).not.toHaveBeenCalled();
  });
});
