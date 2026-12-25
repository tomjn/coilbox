#!/usr/bin/env bun
/**
 * Stops a build for players when the terrain tiles in `src-tauri/tilesets/` are missing, are
 * without their licence, or are not as `bun run tiles:own` makes them (issue #6450).
 * `beforeBuildCommand` in `tauri.conf.json` runs it.
 */

import { join } from "node:path";
import { bundledFaultIn } from "../src/mapconv/ownTiles/bundled";
import { LICENCE } from "../src/mapconv/ownTiles/set";

const fault = bundledFaultIn(join(import.meta.dir, ".."), LICENCE);
if (fault) {
  console.error(`src-tauri/tilesets: ${fault}`);
  process.exit(1);
}
