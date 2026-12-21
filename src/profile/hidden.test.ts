import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ANALYTICS_HIDE_IDS,
  HIDEABLE_NAV_IDS,
  UNWIRED_ANALYTICS_IDS,
} from "./hidden";

/**
 * `HIDEABLE_NAV_IDS`'s doc comment asks a human to keep it in sync with every
 * `isProfileHidden(...)` call site, which is exactly the kind of rule a human
 * forgets. #2481 found `multiplayer.battles` gated in code but missing from
 * the list, so the health check flagged a working profile as broken. This
 * scans the real call sites instead of trusting the comment.
 *
 * There's no importable registry of hideable ids to check against (hiding is
 * opt-in per call site, not centrally registered), so this reads source text
 * the same way `metricRegistry.test.ts` does for the metric registry.
 */

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SRC = join(REPO, "src");

/** The file that defines `isProfileHidden`/`gateProfileHidden`, not a call site. */
const DEFINITION_FILE = "src/profile/hidden.tsx";

function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, found);
    else if (/\.tsx?$/.test(entry.name)) found.push(full);
  }
  return found;
}

/**
 * Every id passed as a string literal to `isProfileHidden(...)` or
 * `gateProfileHidden(...)` anywhere under `src`, excluding the definition
 * file itself. `gateProfileHiddenAll([...])` counts as a use of each id in its
 * array.
 */
function idsIn(source: string, ids = new Set<string>()): Set<string> {
  for (const m of source.matchAll(
    /\b(?:isProfileHidden|gateProfileHidden)\(\s*"([^"]+)"/g,
  )) {
    ids.add(m[1]);
  }
  for (const m of source.matchAll(/\bgateProfileHiddenAll\(\s*\[([^\]]*)\]/g)) {
    for (const id of m[1].matchAll(/"([^"]+)"/g)) ids.add(id[1]);
  }
  return ids;
}

function hideCallSiteIds(): Set<string> {
  const ids = new Set<string>();
  for (const file of sourceFiles(SRC)) {
    const rel = relative(REPO, file).split("\\").join("/");
    if (rel === DEFINITION_FILE) continue;
    idsIn(readFileSync(file, "utf8"), ids);
  }
  return ids;
}

describe("the call site scan", () => {
  it("counts a gate on several ids as a use of each one", () => {
    const source = `lazy: gateProfileHiddenAll(
      ["conquest.list", "runlite.list"],
      () => import("./pages/OperationsPage"),
    )`;
    expect([...idsIn(source)]).toEqual(["conquest.list", "runlite.list"]);
  });
});

describe("HIDEABLE_NAV_IDS", () => {
  it("found call sites to check against", () => {
    // A guard on the extraction itself: a scan that stopped finding call
    // sites would otherwise pass this suite by finding nothing to compare.
    expect(hideCallSiteIds().size).toBeGreaterThan(5);
  });

  it("matches every isProfileHidden/gateProfileHidden call site exactly", () => {
    const callSiteIds = hideCallSiteIds();
    const listedIds = new Set(HIDEABLE_NAV_IDS);

    const missingFromList = [...callSiteIds].filter((id) => !listedIds.has(id));
    const unwired = new Set(UNWIRED_ANALYTICS_IDS);
    const deadInList = [...listedIds].filter(
      (id) => !callSiteIds.has(id) && !unwired.has(id),
    );

    expect(
      missingFromList,
      "gated in code but missing from HIDEABLE_NAV_IDS",
    ).toEqual([]);
    expect(
      deadInList,
      "listed in HIDEABLE_NAV_IDS but nothing gates on it",
    ).toEqual([]);
  });

  it("lists every analytics key as hideable", () => {
    for (const id of ANALYTICS_HIDE_IDS) expect(HIDEABLE_NAV_IDS).toContain(id);
  });

  it("only marks an analytics key unwired while nothing gates on it", () => {
    const callSiteIds = hideCallSiteIds();
    const wired = UNWIRED_ANALYTICS_IDS.filter((id) => callSiteIds.has(id));
    expect(wired, "gated in code but still listed as unwired").toEqual([]);
    for (const id of UNWIRED_ANALYTICS_IDS)
      expect(ANALYTICS_HIDE_IDS).toContain(id);
  });

  it("gates the match statistics key", () => {
    expect(hideCallSiteIds().has("analytics.matchStats")).toBe(true);
  });
});
