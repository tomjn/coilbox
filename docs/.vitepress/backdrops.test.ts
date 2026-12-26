import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  BUNDLED_ART_TOOL_IDS,
  bundledBackdropSvg,
} from "../../src/home/bundledArt";
import { BACKDROPS, backdropFor } from "./theme/backdrops";

const DOCS = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("BACKDROPS", () => {
  it("names only pages that exist", () => {
    const gone = Object.keys(BACKDROPS).filter(
      (page) => !existsSync(join(DOCS, page)),
    );
    expect(gone).toEqual([]);
  });

  it("names only drawings the app has", () => {
    const unknown = Object.values(BACKDROPS)
      .map((backdrop) => backdrop.toolId)
      .filter((id) => !BUNDLED_ART_TOOL_IDS.includes(id));
    expect(unknown).toEqual([]);
  });

  it("gives the homepage a drawing with stars small enough to twinkle", () => {
    const home = backdropFor("index.md");
    const svg = bundledBackdropSvg(home?.toolId ?? "", "#a8b1ff", "dark", {
      strength: home?.strength,
    });
    const vue = readFileSync(
      join(DOCS, ".vitepress/theme/ArtBackdrop.vue"),
      "utf8",
    );
    const limit = Number(vue.match(/STAR_RADIUS = ([\d.]+)/)?.[1]);
    const radii = [...(svg ?? "").matchAll(/<circle[^>]* r="([\d.]+)"/g)];
    expect(home?.twinkle).toBe(true);
    expect(radii.filter(([, r]) => Number(r) <= limit).length).toBeGreaterThan(
      20,
    );
  });
});
