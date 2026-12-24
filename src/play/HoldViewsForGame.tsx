import { useLayoutEffect } from "react";
import { setViewsHeld } from "../lib/viewHold";
import { useYieldToGame } from "./useYieldToGame";

/** Holds every 3D view in coilbox while a game is in front of it. */
export function HoldViewsForGame() {
  const held = useYieldToGame();
  useLayoutEffect(() => {
    setViewsHeld(held);
    return () => setViewsHeld(false);
  }, [held]);
  return null;
}
