import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bundledFault, bundledFaultIn } from "./bundled";
import { hash } from "./measure";
import { LICENCE, NOT_CHOSEN, SET_ID, zipFiles } from "./set";

const CHOSEN = "Free for all 1.0";

describe("the tile sets that ship with coilbox", () => {
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "bundled-tiles-"));
    writeFileSync(join(folder, "README.md"), "What goes here");
  });
  afterEach(() => rmSync(folder, { recursive: true }));

  /** Puts a set in the folder and answers the hash of its zip. */
  function add(
    id: string,
    licence: string,
    text: string | null = "Do as you like",
  ) {
    const files: Record<string, string> = {
      "tileset.json": JSON.stringify({ tiles: [{ id: "level-1", licence }] }),
      "level-1.png": "a picture",
    };
    if (text !== null) files["LICENCE.txt"] = text;
    mkdirSync(join(folder, id));
    for (const [name, words] of Object.entries(files))
      writeFileSync(join(folder, id, name), words);
    const bytes = Object.entries(files).map(([name, words]) => [
      name,
      new TextEncoder().encode(words),
    ]);
    return hash(zipFiles(Object.fromEntries(bytes)));
  }

  it("are none while there is no licence", () => {
    expect(bundledFault(folder, NOT_CHOSEN, "")).toBeNull();
    const zip = add(SET_ID, NOT_CHOSEN);
    expect(bundledFault(folder, NOT_CHOSEN, zip)).toContain("no licence");
  });

  it("may not be a loose file while there is no licence", () => {
    writeFileSync(join(folder, "coilbox-temperate.zip"), "a zip");
    expect(bundledFault(folder, NOT_CHOSEN, "")).toContain(".zip");
  });

  it("are the ones the script makes, with their licence", () => {
    expect(bundledFault(folder, CHOSEN, "")).toContain("is missing");
    const zip = add(SET_ID, CHOSEN);
    expect(bundledFault(folder, CHOSEN, zip)).toBeNull();
    writeFileSync(join(folder, SET_ID, "level-1.png"), "another picture");
    expect(bundledFault(folder, CHOSEN, zip)).toContain("are not the ones");
  });

  it("have the chosen licence on every tile, and its text", () => {
    const zip = add(SET_ID, "Another");
    expect(bundledFault(folder, CHOSEN, zip)).toContain('"Another"');
  });

  it.each([null, " \n"])(
    "are refused with %j as the licence's text",
    (text) => {
      const zip = add(SET_ID, CHOSEN, text);
      expect(bundledFault(folder, CHOSEN, zip)).toContain("LICENCE.txt");
    },
  );

  it("are no others than coilbox's own, also with the right licence", () => {
    const zip = add(SET_ID, CHOSEN);
    add("another", CHOSEN);
    expect(bundledFault(folder, CHOSEN, zip)).toContain("Take another out");
  });

  it("are right in this source tree", () => {
    expect(bundledFaultIn(join(__dirname, "../../.."), LICENCE)).toBeNull();
  });
});
