#!/usr/bin/env node
// Saves a screenshot of view.html at each camera pose, in headless Chrome
// through agent-browser, against a vite that is already running.
//
//   node scripts/map-effects/shoot.mjs --planet ice --port 1479 --label snow
//
// Options: --label (names the output, default run), --planet (default
// temperate), --port (the vite dev server's, default 1479), --poses (comma list
// of far, close and tilted, default all three), --query (added to the page's
// query) and --out (default docs/reports/map-effects).
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

// The pose's name on the command line and in the file, and the page's.
const POSES = { far: "far", close: "close", tilted: "tilt" };

const { values } = parseArgs({
  options: {
    label: { type: "string", default: "run" },
    planet: { type: "string", default: "temperate" },
    port: { type: "string", default: "1479" },
    poses: { type: "string", default: Object.keys(POSES).join(",") },
    query: { type: "string", default: "" },
    out: { type: "string", default: "docs/reports/map-effects" },
  },
});
const poses = values.poses.split(",");
for (const name of poses) {
  if (!POSES[name]) throw new Error(`unknown pose ${name}`);
}
mkdirSync(values.out, { recursive: true });

const session = `map-effects-${values.label}-${values.planet}`;
const ab = (...a) =>
  execFileSync("agent-browser", a, {
    encoding: "utf8",
    env: { ...process.env, AGENT_BROWSER_SESSION: session },
    maxBuffer: 1 << 26,
  });

// The size of the app's window, as map-frame-timing measures it.
ab("set", "viewport", "1285", "1003", "2");
try {
  for (const name of poses) {
    const query = new URLSearchParams(values.query);
    query.set("planet", values.planet);
    query.set("pose", POSES[name]);
    query.set("_", String(Date.now()));
    ab(
      "open",
      `http://localhost:${values.port}/scripts/map-effects/view.html?${query}`,
    );
    // The page says when the map is built and the particles have run. The map
    // never goes idle while they move, so nothing here waits for that.
    ab(
      "wait",
      "--fn",
      "window.__mapReady || window.__mapError",
      "--timeout",
      "180000",
    );
    const error = JSON.parse(ab("eval", "window.__mapError || ''"));
    if (error) throw new Error(`${name}: ${error}`);
    const file = resolve(
      values.out,
      `${values.label}-${values.planet}-${name}.png`,
    );
    ab("screenshot", file);
    console.log(`${file} ${JSON.parse(ab("eval", "window.__mapReady"))}`);
  }
} finally {
  ab("close");
}
