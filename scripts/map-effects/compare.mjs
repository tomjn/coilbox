#!/usr/bin/env node
// Checks that a map drawn from its saved picture looks as it does drawn in
// full, at each camera pose, in headless Chrome through agent-browser, against
// a vite that is already running. See stillMap.ts.
//
//   node scripts/map-effects/compare.mjs --planet ice --port 1479
//
// Options: --label (names the output, default still), --planet (default
// temperate), --port (the vite dev server's, default 1479), --query (added to
// the page's query) and --out (default docs/reports/map-effects).
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    label: { type: "string", default: "still" },
    planet: { type: "string", default: "temperate" },
    port: { type: "string", default: "1479" },
    query: { type: "string", default: "" },
    out: { type: "string", default: "docs/reports/map-effects" },
  },
});
mkdirSync(values.out, { recursive: true });

const session = `map-compare-${values.label}-${values.planet}`;
const ab = (...a) =>
  execFileSync("agent-browser", a, {
    encoding: "utf8",
    env: { ...process.env, AGENT_BROWSER_SESSION: session },
    maxBuffer: 1 << 28,
  });
const query = new URLSearchParams(values.query);
query.set("planet", values.planet);

ab("set", "viewport", "1285", "1003", "2");
try {
  ab(
    "open",
    `http://localhost:${values.port}/scripts/map-effects/view.html?${query}`,
  );
  ab(
    "wait",
    "--fn",
    "window.__mapReady || window.__mapError",
    "--timeout",
    "180000",
  );
  const error = JSON.parse(ab("eval", "window.__mapError || ''"));
  if (error) throw new Error(error);
  for (const pose of ["far", "close", "tilt"]) {
    const { pictures, ...result } = JSON.parse(
      JSON.parse(ab("eval", `JSON.stringify(window.__compare("${pose}"))`)),
    );
    for (const [name, png] of Object.entries(pictures)) {
      writeFileSync(
        `${values.out}/${values.label}-${values.planet}-${pose}-${name}.png`,
        Buffer.from(png, "base64"),
      );
    }
    console.log(`${values.planet} ${pose} ${JSON.stringify(result)}`);
  }
} finally {
  ab("close");
}
