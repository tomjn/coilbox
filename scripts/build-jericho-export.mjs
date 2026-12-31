#!/usr/bin/env bun
/**
 * Builds the downloadable exports of the missions that the docs offer, each from its fixture.
 *
 * `src/scenario/fixtures/<name>.json` is a bare scenario document, which is
 * what the compile tests and the headless harness read. The app's Import wants a
 * coilbox container instead, so the fixture alone cannot be opened on another
 * machine. This wraps it in that container and writes the result to
 * `docs/public/scenarios/`, which VitePress serves verbatim, so a docs page can
 * link straight at a downloadable file.
 *
 * `src/scenario/example.test.ts` re-encodes the same exports and fails when a
 * committed file does not match, so none can rot as the format moves.
 *
 * Run with `bun scripts/build-jericho-export.mjs`.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSrc } from "./loadSrc.ts";

const { parseScenario } = await loadSrc("src/scenario/model.ts");
const { encodeScenarioExport, scenarioMediaFiles } = await loadSrc(
  "src/scenario/transfer.ts",
);

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
/** Each fixture, and what its export is called. */
const MISSIONS = {
  jericho: "silence-the-jericho",
  "stop-the-launch": "stop-the-launch",
};

for (const [name, called] of Object.entries(MISSIONS)) {
  const fixture = join(ROOT, `src/scenario/fixtures/${name}.json`);
  const out = join(ROOT, `docs/public/scenarios/${called}.json`);
  const scenario = parseScenario(JSON.parse(readFileSync(fixture, "utf8")));
  if (!scenario) throw new Error(`${fixture} does not parse as a scenario`);

  // An export carries every portrait and voice clip its dialogue names, inlined as
  // a data URI. These missions name none, so nothing has to be read off disk. If a
  // clip is ever added, those bytes live in the app's own media store rather than in
  // this repo, so refuse rather than write an export that quietly loses them.
  const files = scenarioMediaFiles(scenario);
  if (files.length > 0) {
    throw new Error(
      `${name}.json now names dialogue media (${files.join(", ")}), which this script cannot read. Export it from the app instead.`,
    );
  }

  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${encodeScenarioExport({ scenario, media: {} })}\n`);

  // `docs/public` is linted like the rest of the repo, and Biome prints a short
  // JSON array on one line where `JSON.stringify` always breaks it. Format the
  // file here, the way `stars:catalogue` does, so regenerating is one command and
  // the result passes `biome ci`. The test compares parsed content for the same
  // reason: whitespace here belongs to Biome, not to the encoder.
  execFileSync("bunx", ["biome", "check", "--write", out], {
    stdio: "inherit",
  });
  console.log(`wrote ${out}`);
}
