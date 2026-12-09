// @vitest-environment happy-dom
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

// The page link reader imports defineCommand from @picoframe/plugin-sdk, whose
// published dist will not load under Vitest's node resolver. Nothing here goes
// through a Rust command (same shim as src/home/homeDocs.test.ts).
vi.mock("@picoframe/plugin-sdk", () => ({
  defineCommand: () => async () => ({}),
}));

import { readPanelMessage } from "./panelDocument";
import { readSkin } from "./readSkin";

/**
 * What `docs/developers/skins.md` tells a skin author has to stay true. The
 * example in `docs/examples/skin` and every JSON sample on the page are read by
 * the same check that decides whether Coilbox installs a skin, so a sample that
 * would be refused, or that names a field a skin may not use, fails here.
 */

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const EXAMPLE = join(REPO, "docs", "examples", "skin");
const GUIDE = join(REPO, "docs", "developers", "skins.md");

/** Every file in the example, as paths relative to its folder. */
function exampleFiles(dir = EXAMPLE): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory()
      ? exampleFiles(full)
      : [relative(EXAMPLE, full).split("\\").join("/")];
  });
}

/** The example read as Coilbox reads a skin, with `json` in place of its `skin.json`. */
function readAgainstExample(json: string) {
  const files = exampleFiles();
  const texts: Record<string, string> = {};
  for (const file of files)
    if (/\.(css|md)$/.test(file))
      texts[file] = readFileSync(join(EXAMPLE, file), "utf8");
  return readSkin({ json, files, texts });
}

const exampleJson = () => readFileSync(join(EXAMPLE, "skin.json"), "utf8");

describe("the example skin", () => {
  it("installs with nothing refused or ignored", () => {
    const { skin, refusals, dropped, contains } = readAgainstExample(
      exampleJson(),
    );
    expect(refusals).toStrictEqual([]);
    expect(dropped).toStrictEqual([]);
    expect(skin?.welcome?.panel).toBe("panels/title/index.html");
    expect(skin?.backdrop?.panel).toBe("panels/stars/index.html");
    expect(contains).toStrictEqual({ css: true, panel: true, sound: false });
  });

  it("has the one page the guide describes", () => {
    expect(exampleFiles().filter((f) => f.endsWith(".md"))).toStrictEqual([
      "pages/about.md",
    ]);
  });

  it("is the skin.json the guide prints", () => {
    expect(readFileSync(GUIDE, "utf8")).toContain(exampleJson().trim());
  });

  it("sends only messages Coilbox acts on from its title screen", () => {
    const html = readFileSync(
      join(EXAMPLE, "panels", "title", "index.html"),
      "utf8",
    );
    const routes = [...html.matchAll(/data-route="([^"]+)"/g)].map((m) => m[1]);
    expect(routes.length).toBeGreaterThan(0);
    for (const route of routes)
      expect(
        readPanelMessage("example", { coilbox: 1, action: "navigate", route }),
        route,
      ).toMatchObject({ kind: "navigate" });
    expect(readPanelMessage("example", { coilbox: 1, action: "quit" })).toEqual(
      { kind: "quit" },
    );
  });
});

describe("the JSON samples in the skin guide", () => {
  it("each read as a skin.json with nothing refused or ignored", () => {
    const doc = readFileSync(GUIDE, "utf8");
    const samples = [...doc.matchAll(/```json\n([\s\S]*?)```/g)].map(
      (m) => m[1],
    );
    // A guard on the extraction: a regex that stopped matching would otherwise
    // pass by finding nothing to check.
    expect(samples.length).toBeGreaterThanOrEqual(3);
    for (const sample of samples) {
      const { skin, refusals, dropped } = readAgainstExample(sample);
      expect(skin, sample).not.toBeNull();
      expect(refusals, sample).toStrictEqual([]);
      expect(dropped, sample).toStrictEqual([]);
    }
  });
});
