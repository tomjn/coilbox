/**
 * What the bake caches key on besides a model's geometry: the code and the
 * values each model's bake reads, so an edit bakes again only the models it
 * can change.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type * as THREE from "three";
import {
  ELMO,
  elmos,
  FACADE,
  STOREY,
} from "../../src/conquest/galaxy3d/landmarks/facade";
import {
  GROOVE_DEPTH,
  RECESS_DEPTH,
  SEAM_DEPTH,
} from "../../src/conquest/galaxy3d/landmarks/material";
import { hasWindows } from "./townkit";

/** Each file's SHA-256, a path relative to this folder or absolute. */
export const fileHashes = (files: string[]): string[] =>
  files.map((f) =>
    createHash("sha256")
      .update(readFileSync(new URL(f, import.meta.url).pathname))
      .digest("hex"),
  );

/**
 * The values the shared patterns read from the app's facade.ts and
 * material.ts. These are hashed rather than those files, so an edit elsewhere
 * in them, such as to the app's shader, bakes nothing again.
 */
export const SHARED_VALUES = JSON.stringify({
  ELMO,
  STOREY,
  FACADE,
  elmos: elmos.toString(),
  SEAM_DEPTH,
  GROOVE_DEPTH,
  RECESS_DEPTH,
});

/** The code that draws open town windows in Persepolis's bake, which only buildings with windows run. */
const WINDOWS = fileHashes([
  "./window-facade.ts",
  "../../src/conquest/galaxy3d/landmarks/facade.ts",
]).join();

/** The same code in the model package's bake tool, which is in Rust. */
const PACKAGE_WINDOWS = fileHashes([
  "../../crates/coilbox-town-bake/src/window.rs",
  "../../src/conquest/galaxy3d/landmarks/facade.ts",
]).join();

/** What a model's key takes from the window code: its hash if any colourway has windows, else nothing. */
const keyed =
  (code: string) =>
  (geometries: THREE.BufferGeometry[], outpost: boolean): string =>
    geometries.some((g) => hasWindows(g, outpost)) ? code : "";

/** Persepolis's key, which hashes `window-facade.ts`. */
export const windowsKey = keyed(WINDOWS);

/** The model package's key, which hashes the bake tool's `window.rs`. */
export const packageWindowsKey = keyed(PACKAGE_WINDOWS);
