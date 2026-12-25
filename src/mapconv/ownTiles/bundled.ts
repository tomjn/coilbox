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
  // Only the hash of coilbox's own set is stored, so nothing says that another is right.
  const other = found.filter((name) => name !== SET_ID);
  if (other.length > 0)
    return `Only ${SET_ID} can ship. Take ${other.join(", ")} out.`;
  if (!found.includes(SET_ID)) return `${SET_ID} is missing.`;
  const set = join(folder, SET_ID);
  const read = (name: string) => readFileSync(join(set, name));
  if (!existsSync(join(set, SET_FILE))) return `${SET_ID} is not a tile set.`;
  const { tiles } = JSON.parse(read(SET_FILE).toString("utf8")) as {
    tiles: { id: string; licence?: string }[];
  };
  const wrong = tiles.find((tile) => tile.licence !== licence);
  if (wrong)
    return `The licence of ${wrong.id} is "${wrong.licence}" and not "${licence}".`;
  if (
    !existsSync(join(set, LICENCE_FILE)) ||
    read(LICENCE_FILE).toString("utf8").trim() === ""
  )
    return `${SET_ID} has no text in ${LICENCE_FILE}.`;
  const files = Object.fromEntries(
    readdirSync(set).map((name) => [name, new Uint8Array(read(name))]),
  );
  if (hash(zipFiles(files)) !== zipHash)
    return `The files of ${SET_ID} are not the ones that "bun run tiles:own" makes.`;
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
