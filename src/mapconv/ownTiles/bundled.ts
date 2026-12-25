/**
 * Whether the tile sets that ship with coilbox may ship (issue #6450). A build for
 * players runs this first, through `scripts/check-bundled-tiles.ts`.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { hash } from "./measure";
import { NOT_CHOSEN, SET_FILE, SET_ID, zipFiles } from "./set";

/** The text of the licence, beside `tileset.json`. */
const LICENCE_FILE = "LICENCE.txt";
/** What is in the folder for whoever looks at it. */
const README = "README.md";

/**
 * What is wrong with the sets in `folder`, or null. `zipHash` is the stored hash of the
 * zip of coilbox's own set.
 */
export function bundledFault(
  folder: string,
  licence: string,
  zipHash: string,
): string | null {
  const found = readdirSync(folder).filter((name) => name !== README);
  if (licence === NOT_CHOSEN)
    return found.length > 0
      ? `The tile set has no licence, so it must not be given to anybody. Take ${found.join(", ")} out.`
      : null;
  if (!found.includes(SET_ID)) return `${SET_ID} is missing.`;
  for (const set of found) {
    const read = (name: string) => readFileSync(join(folder, set, name));
    if (!existsSync(join(folder, set, SET_FILE)))
      return `${set} is not a tile set.`;
    const { tiles } = JSON.parse(read(SET_FILE).toString("utf8")) as {
      tiles: { id: string; licence?: string }[];
    };
    const other = tiles.find((tile) => tile.licence !== licence);
    if (other)
      return `The licence of ${other.id} in ${set} is "${other.licence}" and not "${licence}".`;
    if (
      !existsSync(join(folder, set, LICENCE_FILE)) ||
      read(LICENCE_FILE).toString("utf8").trim() === ""
    )
      return `${set} has no text in ${LICENCE_FILE}.`;
    if (set !== SET_ID) continue;
    const files = Object.fromEntries(
      readdirSync(join(folder, set)).map((name) => [
        name,
        new Uint8Array(read(name)),
      ]),
    );
    if (hash(zipFiles(files)) !== zipHash)
      return `The files of ${set} are not the ones that "bun run tiles:own" makes.`;
  }
  return null;
}

/** {@link bundledFault} of the source tree at `root`. */
export function bundledFaultIn(root: string, licence: string): string | null {
  const hashes = readFileSync(
    join(root, "src/mapconv/ownTiles/fixtures/hashes.txt"),
    "utf8",
  );
  const zipHash = /^zip (\w+)$/m.exec(hashes)?.[1] ?? "";
  return bundledFault(join(root, "src-tauri/tilesets"), licence, zipHash);
}
