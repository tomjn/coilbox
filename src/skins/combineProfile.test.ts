import { describe, expect, it } from "vitest";
import type { Profile } from "../profile/profile";
import { combineProfile, isNarrowed, SKIN_FIELDS } from "./combineProfile";
import type { Skin } from "./readSkin";

const EMPTY: Profile = { version: 1 };

/** A distribution that sets every presentation field and some of its own. */
const DISTRIBUTION: Profile = {
  version: 1,
  title: "Splinter Faction",
  layout: { hideBreadcrumb: true },
  welcome: { html: "<h1>Hi</h1>" },
  home: { layout: "classic" },
  onboarding: "above",
  splash: { image: "splash.png" },
  sound: { tracks: ["theme.ogg"] },
  background: "#100",
  theme: { "--primary": "0 90% 50%" },
  accent: "red",
  base: "stone",
  mode: "dark",
  quit: true,
  hide: ["library.games"],
  hideSettings: ["uberstress"],
  gameFilter: { names: ["Splinter Faction"] },
  lobby: { presets: ["official"], channels: ["main"] },
  links: [{ label: "Discord", href: "https://example.com" }],
  updater: false,
  hub: false,
};

const SKIN: Skin = {
  version: 1,
  name: "Core Prime",
  title: "Core Prime",
  mode: "light",
  accent: "blue",
  theme: { "--primary": "220 90% 50%" },
  css: "skin.css",
  hide: ["conquest.list", "library.games"],
  hideSettings: ["sound"],
  backdrop: { panel: "panels/stars/index.html" },
};

describe("combineProfile", () => {
  it("rule 1: starts from the distribution's profile, or the empty one", () => {
    expect(combineProfile(DISTRIBUTION, null, false)).toEqual(DISTRIBUTION);
    expect(combineProfile(EMPTY, null, false)).toEqual(EMPTY);
  });

  it("rule 2: takes every presentation field from the skin only", () => {
    const combined = combineProfile(DISTRIBUTION, SKIN, false);
    expect(combined.title).toBe("Core Prime");
    expect(combined.mode).toBe("light");
    expect(combined.accent).toBe("blue");
    expect(combined.theme).toEqual({ "--primary": "220 90% 50%" });
    expect(combined.css).toBe("skin.css");
    expect(combined.backdrop).toEqual({ panel: "panels/stars/index.html" });
    // Fields the skin leaves out do not fall back to the distribution's.
    for (const field of [
      "layout",
      "welcome",
      "home",
      "onboarding",
      "splash",
      "sound",
      "background",
      "base",
      "quit",
    ] as const)
      expect(combined[field], field).toBeUndefined();
  });

  it("rule 2: standard sets none of the presentation fields", () => {
    const combined = combineProfile(DISTRIBUTION, "standard", false);
    for (const field of SKIN_FIELDS)
      expect(combined[field], field).toBeUndefined();
  });

  it("rule 3: hides the distribution's ids plus the skin's", () => {
    const combined = combineProfile(DISTRIBUTION, SKIN, false);
    expect(combined.hide).toEqual(["library.games", "conquest.list"]);
    expect(combined.hideSettings).toEqual(["uberstress", "sound"]);
  });

  it("rule 4: keeps every other field the distribution's", () => {
    const combined = combineProfile(DISTRIBUTION, SKIN, false);
    expect(combined.gameFilter).toEqual(DISTRIBUTION.gameFilter);
    expect(combined.lobby).toEqual(DISTRIBUTION.lobby);
    expect(combined.links).toEqual(DISTRIBUTION.links);
    expect(combined.updater).toBe(false);
    expect(combined.hub).toBe(false);
  });

  it("rule 5: the flag drops the distribution's narrowing and keeps the skin's", () => {
    const combined = combineProfile(DISTRIBUTION, SKIN, true);
    expect(combined.hide).toEqual(["conquest.list", "library.games"]);
    expect(combined.hideSettings).toEqual(["sound"]);
    expect(combined.gameFilter).toBeUndefined();
    expect(combined.lobby).toEqual({ channels: ["main"] });
    // The distribution's object is left as it was.
    expect(DISTRIBUTION.lobby?.presets).toEqual(["official"]);

    const alone = combineProfile(DISTRIBUTION, null, true);
    expect(alone.hide).toBeUndefined();
    expect(alone.hideSettings).toBeUndefined();
    expect(alone.title).toBe("Splinter Faction");
  });

  it("an ordinary install with no skin is unchanged", () => {
    expect(combineProfile(EMPTY, null, false)).toEqual(EMPTY);
  });

  it("an ordinary install with a skin gets the skin's look", () => {
    const combined = combineProfile(EMPTY, SKIN, false);
    expect(combined).toEqual({
      version: 1,
      title: "Core Prime",
      mode: "light",
      accent: "blue",
      theme: { "--primary": "220 90% 50%" },
      css: "skin.css",
      hide: ["conquest.list", "library.games"],
      hideSettings: ["sound"],
      backdrop: { panel: "panels/stars/index.html" },
    });
    expect(combined).not.toHaveProperty("name");
  });

  it("standard on a distribution keeps its narrowing and drops its look", () => {
    const combined = combineProfile(DISTRIBUTION, "standard", false);
    expect(combined.title).toBeUndefined();
    expect(combined.theme).toBeUndefined();
    expect(combined.hide).toEqual(["library.games"]);
    expect(combined.hideSettings).toEqual(["uberstress"]);
    expect(combined.gameFilter).toEqual(DISTRIBUTION.gameFilter);
  });

  it("ignores a hide list that is not a list", () => {
    const skin = { ...SKIN, hide: "conquest.list" } as unknown as Skin;
    expect(combineProfile(EMPTY, skin, false).hide).toBeUndefined();
  });
});

describe("isNarrowed", () => {
  it.each<[string, Partial<Profile>]>([
    ["hide", { hide: ["library.games"] }],
    ["hideSettings", { hideSettings: ["uberstress"] }],
    ["gameFilter.names", { gameFilter: { names: ["Splinter Faction"] } }],
    ["gameFilter.regex", { gameFilter: { regex: "^Splinter" } }],
    ["lobby.presets", { lobby: { presets: [] } }],
  ])("is true for a profile that sets %s", (_, fields) => {
    expect(isNarrowed({ ...EMPTY, ...fields })).toBe(true);
  });

  it("is false for a profile that narrows nothing", () => {
    expect(isNarrowed(EMPTY)).toBe(false);
    // What "Create profile.json" writes as a prompt to fill in.
    expect(
      isNarrowed({
        ...EMPTY,
        title: "Ironhold",
        hide: [],
        hideSettings: [],
        gameFilter: { names: [] },
        lobby: { channels: ["main"] },
      }),
    ).toBe(false);
  });
});
