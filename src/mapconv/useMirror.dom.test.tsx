// @vitest-environment happy-dom
/**
 * `useMirror` hands a placing tool the map's symmetry and size, and the saved
 * "Mirror what I place" switch (issue #6072).
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MirrorProvider, type UseMirror, useMirror } from "./useMirror";

const m = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }));

vi.mock("@picoframe/frame", async () => {
  const { useState } = await import("react");
  return {
    ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
    useSetting: (key: string, fallback: unknown) => {
      const [value, set] = useState(m.settings[key] ?? fallback);
      return [
        value,
        (next: unknown) => {
          m.settings[key] = next;
          set(next);
        },
      ];
    },
  };
});

let seen: UseMirror;
function Tool() {
  seen = useMirror();
  return null;
}

afterEach(() => {
  cleanup();
  m.settings = {};
});

describe("useMirror", () => {
  it("returns the symmetry and size the page provides", () => {
    render(
      <MirrorProvider
        symmetry="quarterTurn"
        worldWidth={1024}
        worldHeight={1024}
      >
        <Tool />
      </MirrorProvider>,
    );
    expect(seen.symmetry).toBe("quarterTurn");
    expect(seen.worldWidth).toBe(1024);
    expect(seen.worldHeight).toBe(1024);
  });

  it("is none outside a page", () => {
    render(<Tool />);
    expect(seen.symmetry).toBe("none");
  });

  it("starts on and saves the switch under mapconv.compile.mirror", () => {
    render(<Tool />);
    expect(seen.mirror).toBe(true);
    act(() => seen.setMirror(false));
    expect(seen.mirror).toBe(false);
    expect(m.settings["mapconv.compile.mirror"]).toBe(false);
  });
});
