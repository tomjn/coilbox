// @vitest-environment happy-dom

/** A skin's backdrop panel behind the app (issue #5799). */

import { act, cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

const { profile } = vi.hoisted(() => ({
  profile: vi.fn((): { backdrop?: { panel: string } } => ({
    backdrop: { panel: "panels/stars.html" },
  })),
}));
vi.mock("@picoframe/frame", () => ({
  useTheme: () => ({ resolved: "dark", accent: "default", base: "zinc" }),
}));
vi.mock("../general/quit", () => ({ quitApp: vi.fn() }));
vi.mock("./activeSkin", () => ({ activeSkinId: () => "s1" }));
vi.mock("../profile/profile", () => ({ getProfile: profile }));
vi.mock("../profile/fileSource", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../profile/fileSource")>()),
  readSourceFile: async () => ({ text: "<canvas></canvas>", ok: true }),
}));

import SkinBackdrop from "./SkinBackdrop";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

let go: (to: string) => void = () => {};
function Nav() {
  go = useNavigate();
  return null;
}

const renderBackdrop = () =>
  render(
    <MemoryRouter>
      <SkinBackdrop />
      <Nav />
    </MemoryRouter>,
  );

const frame = () =>
  waitFor(() => {
    const el = document.querySelector("iframe");
    if (!el) throw new Error("no frame yet");
    return el;
  });

describe("SkinBackdrop", () => {
  it("takes no clicks and no keyboard focus, behind the page", async () => {
    renderBackdrop();
    const layer = (await frame()).parentElement as HTMLElement;
    expect(layer.hasAttribute("inert")).toBe(true);
    expect(layer.className).toContain("pointer-events-none");
    expect(layer.className).toContain("-z-10");
    expect(layer.hasAttribute("data-skin-backdrop")).toBe(true);
  });

  it("keeps the same frame while the player moves between screens", async () => {
    renderBackdrop();
    const first = await frame();
    act(() => go("/settings"));
    expect(document.querySelector("iframe")).toBe(first);
  });

  it("draws on Linux, as srcdoc", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit",
    );
    renderBackdrop();
    expect((await frame()).getAttribute("srcdoc")).toContain("<canvas>");
  });

  it("draws nothing with no backdrop", () => {
    profile.mockReturnValueOnce({});
    expect(renderBackdrop().container.innerHTML).toBe("");
  });
});
