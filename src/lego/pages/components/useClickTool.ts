import { type RefObject, useEffect, useRef } from "react";

import { isShortcut } from "../../shortcuts";
import { isTyping } from "../../useEditShortcuts";
import type { SceneState } from "./sceneState";

/** The viewport's own tools that take a click on the model. */
export interface OtherClicks {
  measuring: boolean;
  stopMeasuring: () => void;
  pickingGuide: boolean;
  stopPickingGuide: () => void;
}

/**
 * What every tool in the piece panel that takes clicks in the view shares: only
 * one tool has the clicks, and its shortcut, Escape, ends it.
 *
 * `on` is what the tool is on, or null while it is off.
 */
export function useClickTool(
  sceneRef: RefObject<SceneState | null>,
  on: string | null,
  onStop: () => void,
  shortcut: string,
  { measuring, stopMeasuring, pickingGuide, stopPickingGuide }: OtherClicks,
) {
  const stopRef = useRef(onStop);
  stopRef.current = onStop;

  // Measuring and picking a guide take the click too, so the last one chosen
  // wins: the tool coming on leaves them, and either of them coming on ends it.
  const other = measuring || pickingGuide;
  const otherWas = useRef(other);
  useEffect(() => {
    const came = other && !otherWas.current;
    otherWas.current = other;
    if (came && on) stopRef.current();
  }, [other, on]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the tool coming on leaves the others
  useEffect(() => {
    if (!on) return;
    stopMeasuring();
    stopPickingGuide();
  }, [on]);

  useEffect(() => {
    if (!on) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isShortcut(shortcut, event)) return;
      // A field puts its text back, and an open menu has used the key already.
      if (isTyping(event.target) || event.defaultPrevented) return;
      // Taking the handles off mid drag would lose their `mouseUp`, and leave
      // orbiting switched off.
      if (sceneRef.current?.dragging) return;
      event.preventDefault();
      stopRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sceneRef, on, shortcut]);
}
