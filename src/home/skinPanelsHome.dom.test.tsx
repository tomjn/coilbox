// @vitest-environment happy-dom

/**
 * A skin's welcome panel and home panel blocks, drawn on Linux (issue #5821).
 */

import { cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { profile } = vi.hoisted(() => ({ profile: vi.fn((): object => ({})) }));
vi.mock("@picoframe/frame", () => ({
  Slot: () => null,
  useSetting: () => [{}, () => {}],
  useTheme: () => ({ resolved: "dark", accent: "default", base: "zinc" }),
  buttonVariants: () => "button",
  cn: (...parts: unknown[]) => parts.filter(Boolean).join(" "),
}));
vi.mock("@picoframe/plugin-sdk", () => ({
  defineCommand: () => async () => ({}),
}));
vi.mock("../multiplayer/ringEffect", () => ({ triggerRing: () => {} }));
vi.mock("../multiplayer/ingameCue", () => ({ triggerIngameCue: () => {} }));
vi.mock("../multiplayer/chat/mentionCue", () => ({
  triggerMentionCue: () => {},
}));
vi.mock("../general/quit", () => ({ quitApp: vi.fn() }));
vi.mock("../profile/profile", () => ({
  getProfile: profile,
  getOnboardingPlacement: () => "off",
}));
vi.mock("../skins/activeSkin", () => ({ activeSkinId: () => "s1" }));
vi.mock("../profile/fileSource", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../profile/fileSource")>()),
  readSourceFile: async () => ({ text: "<canvas></canvas>", ok: true }),
}));
vi.mock("../content/getStartedOffer", () => ({
  useGetStartedOffer: () => ({ offer: null }),
}));
vi.mock("./suggestedMap", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./suggestedMap")>()),
  useSuggestedMap: () => ({ placement: undefined }),
  suggestedMapClaim: () => undefined,
}));
vi.mock("./useContentCardArt", () => ({ useContentCardArt: () => {} }));

import CoilboxHome from "./CoilboxHome";

beforeEach(() => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit",
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const frame = () => {
  render(
    <MemoryRouter>
      <CoilboxHome />
    </MemoryRouter>,
  );
  return waitFor(() => {
    const el = document.querySelector("iframe");
    if (!el) throw new Error("no frame yet");
    return el;
  });
};

describe("a skin's panels on the home page on Linux", () => {
  it("draws the welcome panel as srcdoc", async () => {
    profile.mockReturnValue({ welcome: { panel: "panels/title.html" } });
    expect((await frame()).getAttribute("srcdoc")).toContain("<canvas>");
  });

  it("draws a panel block at its height", async () => {
    profile.mockReturnValue({
      home: { zones: [{ panel: "panels/news.html", height: 320 }] },
    });
    const el = await frame();
    expect(el.getAttribute("srcdoc")).toContain("<canvas>");
    expect(el.style.height).toBe("320px");
  });
});
