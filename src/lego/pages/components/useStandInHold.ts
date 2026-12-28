import { type RefObject, useEffect } from "react";
import type { SceneState } from "./sceneState";
import type { StandInPlacement } from "./standInPlayback";

/**
 * A stand-in let go after a drag waits where it was put for the track that
 * puts it there, which is the next track the panel sends.
 */
export function useStandInHold(
  sceneRef: RefObject<SceneState | null>,
  standIn: StandInPlacement,
) {
  // The track rather than the placement, which the page makes anew each time it
  // draws, and it draws on every frame of a run.
  const { track } = standIn;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new track is what ends the hold, whatever it says
  useEffect(() => {
    const state = sceneRef.current;
    if (state) state.standInHeld = false;
  }, [sceneRef, track]);
}
