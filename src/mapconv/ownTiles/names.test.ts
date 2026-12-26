import { i18n } from "@lingui/core";
import { afterEach, describe, expect, it } from "vitest";
import { LOCALES } from "../../i18n/locales";
import { setName, tileName } from "./names";
import { PIECES, SET_ID, SET_NAME } from "./pieces";

const catalogs = import.meta.glob<{ messages: Record<string, string> }>(
  "../../locales/*/messages.po",
  { eager: true },
);
const speak = (locale: string) =>
  i18n.loadAndActivate({
    locale,
    messages: catalogs[`../../locales/${locale}/messages.po`].messages,
  });

afterEach(() => i18n.loadAndActivate({ locale: "en", messages: {} }));

describe("the names of coilbox's own tiles", () => {
  it.each(LOCALES.filter((code) => code !== "en"))(
    "are all translated in %s, and all differ",
    (code) => {
      speak(code);
      const shown = PIECES.map(({ name }) => tileName(SET_ID, name));
      expect(PIECES.filter(({ name }, i) => name === shown[i])).toEqual([]);
      expect(new Set(shown).size).toBe(PIECES.length);
    },
  );

  it("are as stored in English", () => {
    for (const { name } of PIECES) expect(tileName(SET_ID, name)).toBe(name);
  });

  it("keep their number", () => {
    speak("de");
    expect(tileName(SET_ID, "Level ground 3")).toBe("Ebener Boden 3");
    expect(tileName(SET_ID, "Open sea")).toBe("Offenes Meer");
    expect(setName(SET_ID, SET_NAME)).toBe("Gemäßigt");
  });

  it("leave the tiles of others alone", () => {
    speak("de");
    expect(tileName("mine", "Level ground 3")).toBe("Level ground 3");
    expect(tileName(SET_ID, "My own ground")).toBe("My own ground");
    expect(setName("mine", SET_NAME)).toBe(SET_NAME);
    expect(setName("mine")).toBe("mine");
  });
});
