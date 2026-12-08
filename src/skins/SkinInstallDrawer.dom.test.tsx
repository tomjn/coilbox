// @vitest-environment happy-dom
/**
 * The question asked before a skin is installed (issue #5795): what the staged
 * skin contains, what it cannot do on this platform, and Install or Cancel.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StagedSkin } from "./bindings";
import type { SkinContents } from "./readSkin";

const commit = vi.fn();
const discard = vi.fn();

vi.mock("./bindings", () => ({
  skinCommit: (args: unknown) => commit(args),
  skinDiscard: (args: unknown) => discard(args),
}));

const { SkinInstallDrawer } = await import("./SkinInstallDrawer");

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit";

const onPlatform = (ua: string) =>
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);

/** A staged package holding exactly the parts asked for. */
function staged(
  parts: Partial<SkinContents> = {},
  extra: Record<string, unknown> = {},
): StagedSkin {
  const json: Record<string, unknown> = {
    version: 1,
    name: "Core Prime",
    author: "someone",
    licence: "MIT",
    ...extra,
  };
  const files = ["skin.json"];
  const texts: Record<string, string> = {};
  if (parts.css) {
    json.css = "skin.css";
    files.push("skin.css");
    texts["skin.css"] = "body { color: red; }";
  }
  if (parts.panel) {
    json.welcome = { panel: "panels/title.html" };
    files.push("panels/title.html");
  }
  if (parts.sound) {
    json.sound = { tracks: ["sounds/theme.ogg"] };
    files.push("sounds/theme.ogg");
  }
  return {
    token: "t1",
    json: JSON.stringify(json),
    files,
    texts,
    skipped: 0,
  };
}

const onClose = vi.fn();
const onInstalled = vi.fn();

const show = (skin: StagedSkin, agreed?: SkinContents) =>
  render(
    <SkinInstallDrawer
      staged={skin}
      from="/downloads/core-prime.zip"
      agreed={agreed}
      onClose={onClose}
      onInstalled={onInstalled}
    />,
  );

const COLOURS = "Changes colours and layout";
const CSS = "Restyles Coilbox with its own CSS";
const PANELS = "Runs scripts in panels";
const LINUX_PANELS = "Has panels, which will not show on Linux";
const SOUND = "Plays sound";
const NO_INTERNET = "Reach the internet";
const PRECONNECT =
  "A panel can tell a server that Coilbox is open, and from which address.";

const has = (text: string) => screen.queryByText(text) !== null;
const install = () => screen.queryByRole("button", { name: "Install" });

beforeEach(() => {
  onPlatform(MAC);
  commit.mockResolvedValue({ id: "abc", name: "Core Prime" });
  discard.mockResolvedValue({});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const COMBINATIONS = [false, true].flatMap((css) =>
  [false, true].flatMap((panel) =>
    [false, true].map((sound) => ({ css, panel, sound })),
  ),
);

describe("SkinInstallDrawer", () => {
  it("shows the name, author, licence and where the skin came from", () => {
    show(staged());
    for (const text of [
      "Core Prime",
      "someone",
      "MIT",
      "/downloads/core-prime.zip",
    ])
      expect(has(text)).toBe(true);
  });

  it.each(COMBINATIONS)(
    "lists css $css, panel $panel, sound $sound and records them",
    async (parts) => {
      show(staged(parts));
      // A panel can make sound with no audio file at all.
      const sound = parts.sound || parts.panel;
      expect(has(COLOURS)).toBe(true);
      expect(has(CSS)).toBe(parts.css);
      expect(has(PANELS)).toBe(parts.panel);
      expect(has(SOUND)).toBe(sound);
      expect(has(PRECONNECT)).toBe(parts.panel);
      expect(has(NO_INTERNET)).toBe(!parts.panel);
      expect(has("New")).toBe(false);

      fireEvent.click(install() as HTMLElement);
      await waitFor(() => expect(onInstalled).toHaveBeenCalled());
      expect(commit).toHaveBeenCalledWith({
        token: "t1",
        agreed: { css: parts.css, panel: parts.panel, sound },
      });
      expect(discard).not.toHaveBeenCalled();
    },
  );

  it("says the same on Windows as on macOS", () => {
    onPlatform(WINDOWS);
    show(staged({ panel: true }));
    expect(has(PANELS)).toBe(true);
    expect(has(PRECONNECT)).toBe(true);
    expect(has(NO_INTERNET)).toBe(false);
  });

  it("says panels will not show on Linux, and claims no sound from them", async () => {
    onPlatform(LINUX);
    show(staged({ panel: true }));
    expect(has(LINUX_PANELS)).toBe(true);
    expect(has(PANELS)).toBe(false);
    expect(has(SOUND)).toBe(false);
    expect(has(PRECONNECT)).toBe(false);
    expect(has(NO_INTERNET)).toBe(true);

    fireEvent.click(install() as HTMLElement);
    await waitFor(() => expect(onInstalled).toHaveBeenCalled());
    expect(commit).toHaveBeenCalledWith({
      token: "t1",
      agreed: { css: false, panel: true, sound: false },
    });
  });

  it("shows each reason for a refusal and offers no Install", () => {
    show(
      staged(
        {},
        {
          background: "url(https://example.com/a.png)",
          splash: { image: "../outside.png" },
        },
      ),
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(has(COLOURS)).toBe(false);
    expect(install()).toBeNull();
  });

  it("refuses an unreadable skin.json with no Install", () => {
    show({ ...staged(), json: "{" });
    expect(screen.getByText(/skin\.json is not valid JSON/)).toBeTruthy();
    expect(install()).toBeNull();
  });

  it("notes the dropped keys and still installs", () => {
    show(staged({}, { lobby: {}, updater: false }));
    expect(has("lobby, updater")).toBe(true);
    expect(install()).not.toBeNull();
  });

  it("discards the staged skin on Cancel", async () => {
    show(staged());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(discard).toHaveBeenCalledWith({ token: "t1" });
    expect(commit).not.toHaveBeenCalled();
  });

  it("discards the staged skin when the drawer is closed", async () => {
    show(staged());
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(discard).toHaveBeenCalledWith({ token: "t1" });
  });

  it("stays open and says why when the install fails", async () => {
    commit.mockRejectedValue(new Error("The disk is full."));
    show(staged());
    fireEvent.click(install() as HTMLElement);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "The disk is full.",
    );
    expect(onInstalled).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect((install() as HTMLButtonElement).disabled).toBe(false);
  });

  it("marks what an update adds to the earlier agreement", () => {
    show(staged({ css: true, panel: true }), {
      css: true,
      panel: false,
      sound: false,
    });
    const marked = screen
      .getAllByRole("listitem")
      .filter((item) => item.textContent?.endsWith("New"))
      .map((item) => item.textContent);
    expect(marked).toEqual([`${PANELS}New`, `${SOUND}New`]);
  });
});
