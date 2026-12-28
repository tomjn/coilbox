// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { StandInTrack } from "../../scriptPlayback";
import type { SceneState } from "./sceneState";
import type { StandInPlacement } from "./standInPlayback";
import { useStandInHold } from "./useStandInHold";

afterEach(cleanup);

const track = (z: number): StandInTrack => ({
  keys: [{ frame: 0, pos: [0, 0, z], heading: 0 }],
});

const placement = (of: StandInTrack | null): StandInPlacement => ({
  track: of,
  attachPieces: new Map(),
  nano: null,
  show: true,
});

function held(first: StandInTrack) {
  const state = { standInHeld: false } as SceneState;
  const sceneRef = { current: state };
  const { rerender } = renderHook(
    ({ standIn }) => useStandInHold(sceneRef, standIn),
    { initialProps: { standIn: placement(first) } },
  );
  state.standInHeld = true;
  return { state, show: (standIn: StandInPlacement) => rerender({ standIn }) };
}

describe("a target let go after a drag (#6827)", () => {
  it("stays put while the page draws again with the old track", () => {
    const old = track(5);
    const { state, show } = held(old);
    show(placement(old));
    expect(state.standInHeld).toBe(true);
  });

  it("goes on with the track that was made for where it was put", () => {
    const { state, show } = held(track(5));
    show(placement(track(9)));
    expect(state.standInHeld).toBe(false);
  });

  it("is let go when the run stops", () => {
    const { state, show } = held(track(5));
    show(placement(null));
    expect(state.standInHeld).toBe(false);
  });
});
