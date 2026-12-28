// @vitest-environment happy-dom

/**
 * Choosing "From a game" stops the music of the source before it, even while no
 * game is picked (issue #6811).
 */

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const settings = vi.hoisted(() => new Map<string, unknown>());
const listeners = vi.hoisted(() => new Set<() => void>());

vi.mock("@picoframe/frame", async () => {
  const React = await import("react");
  return {
    useSetting: (key: string, fallback: unknown) => {
      const value = React.useSyncExternalStore(
        (cb: () => void) => {
          listeners.add(cb);
          return () => listeners.delete(cb);
        },
        () => (settings.has(key) ? settings.get(key) : fallback),
      );
      const set = React.useCallback(
        (next: unknown) => {
          settings.set(key, next);
          for (const cb of listeners) cb();
        },
        [key],
      );
      return [value, set];
    },
  };
});

vi.mock("./context", () => ({ setMasterLevel: () => {} }));
vi.mock("./GameMusic", () => ({ GameMusic: () => null }));
vi.mock("@/profile/profile", () => ({ getProfileSound: () => null }));
vi.mock("./play", () => ({
  setEventLevel: () => {},
  setEventSound: () => {},
  setGroupLevel: () => {},
  previewEvent: () => 0,
  stopPreview: () => {},
}));

afterEach(cleanup);

it("clears the last source's tracks when no game is picked", async () => {
  settings.set("sound.music.source", "nostalgia");
  const { SoundProvider } = await import("./SoundProvider");
  const { getTracks } = await import("./music");
  render(<SoundProvider>{null}</SoundProvider>);
  expect(getTracks()).toHaveLength(1);

  act(() => {
    settings.set("sound.music.source", "game");
    for (const listener of listeners) listener();
  });

  expect(getTracks()).toEqual([]);
});
