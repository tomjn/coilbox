import type { Messages } from "@lingui/core";
import { generateMessageId } from "@lingui/message-utils/generateMessageId";
import { describe, expect, it } from "vitest";
import { LOCALES, PSEUDO_LOCALE } from "./locales";

/**
 * Importing a catalog compiles it, and the Lingui plugin fails on a message
 * that does not compile, such as a placeholder missing its closing brace. The
 * app imports a catalog only when its language is picked, so this imports every
 * one to catch a broken translation before a player does.
 */
const catalogs = import.meta.glob<{ messages: Messages }>(
  "../locales/*/messages.po",
  { eager: true },
);

describe("translation catalogs", () => {
  it.each([...LOCALES, PSEUDO_LOCALE])("%s compiles", (code) => {
    const catalog = catalogs[`../locales/${code}/messages.po`];
    expect(catalog).toBeDefined();
    expect(Object.keys(catalog.messages).length).toBeGreaterThan(0);
  });
});

/**
 * English is written in sentence case, and its msgstr wins over the msgid, so a
 * title case msgstr overrides the name the code asks for (#5030).
 */
const SENTENCE_CASE_NAMES = [
  "Battle room",
  "Campaign builder",
  "Engine settings",
  "Lego parts",
  "Lua animations",
  "Mapping tools",
  "Mapping wiki",
  "My games",
  "My maps",
  "New games",
  "New maps",
  "Save games",
  "Scenario builder",
];

/**
 * "Side" is both a faction and a camera angle. Sharing one message showed the
 * build picture's side view as 阵营, a faction, in Chinese.
 */
describe("camera angle Side", () => {
  const chinese = catalogs["../locales/zh-Hans/messages.po"].messages;

  it("is its own message, translated as a view", () => {
    expect(chinese[generateMessageId("Side", "camera angle")]).toEqual([
      "侧面",
    ]);
    expect(chinese[generateMessageId("Side")]).toEqual(["阵营"]);
  });
});

/**
 * Words that were one message for two meanings, so that a language could be right
 * about only one of them (#7187).
 */
describe("a word with two meanings", () => {
  it.each([
    ["de", "Rock", "ground texture", "Schaukeln", "Fels"],
    ["zh-Hans", "Rock", "ground texture", "摇晃", "岩石"],
    ["de", "Package", "package a map", "Paket", "Verpacken"],
    ["zh-Hans", "Ready", "release state", "准备", "已就绪"],
    ["de", "Key", "map option", "Keyframe", "Schlüssel"],
    ["de", "Reload", "weapon", "Neu laden", "Nachladen"],
    ["it", "Won", "games won", "Vittoria", "Vinte"],
    ["it", "Lost", "units lost", "Sconfitta", "Perse"],
    ["pl", "Temperate", "tile set", "Umiarkowana", "Umiarkowany"],
    ["pl", "Played", "date of a match", "Rozegrane", "Rozegrano"],
  ])("in %s, %s has another for %s", (code, word, context, plain, other) => {
    const { messages } = catalogs[`../locales/${code}/messages.po`];
    expect(messages[generateMessageId(word)]).toEqual([plain]);
    expect(messages[generateMessageId(word, context)]).toEqual([other]);
  });
});

/**
 * The question is the second line. Twelve translations stopped at the line
 * break, so their dialog asked nothing (#7173).
 */
describe("the question about overwriting a .cob", () => {
  const id = generateMessageId("{existing} already exists.\nOverwrite it?");

  it.each(LOCALES)("is asked in %s", (code) => {
    const { messages } = catalogs[`../locales/${code}/messages.po`];
    const text = [messages[id]].flat(2).join("");
    expect(text).toMatch(/\n.*[?？;]$/);
  });
});

describe("English catalog", () => {
  const english = catalogs["../locales/en/messages.po"].messages;

  it.each(SENTENCE_CASE_NAMES)("shows %s as written", (name) => {
    expect(english[generateMessageId(name)]).toEqual([name]);
  });
});
