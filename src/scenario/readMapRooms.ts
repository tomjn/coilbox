/**
 * Reading the rooms and doors of an installed map (issue #7510). Compile writes them into
 * `mapconfig/coilbox_rooms.lua`, and no other map has that file.
 */

import { unitsyncArchiveFile, unitsyncArchiveTree } from "@/content/bindings";
import { scenarioEvalMission } from "./bindings";
import { type MapRooms, parseMapRooms } from "./mapRooms";

const ROOMS = "mapconfig/coilbox_rooms.lua";

/** `LuaTable::GetBool`, whose keys have no case. */
function luaBool(table: unknown, key: string): boolean {
  if (typeof table !== "object" || table === null) return false;
  const found = Object.entries(table).find(
    ([name]) => name.toLowerCase() === key,
  )?.[1];
  return found === true || found === 1 || found === "1" || found === "true";
}

/**
 * The rooms of a map, or null for a map with none. Throws when the map or its file cannot be read,
 * which is not the same answer.
 */
export async function readMapRooms(
  target: { enginePath: string; dataDir: string },
  mapName: string,
): Promise<MapRooms | null> {
  const { enginePath, dataDir } = target;
  const tree = await unitsyncArchiveTree({
    ...{ enginePath, dataDir, archive: mapName },
  });
  if (tree.files.length === 0)
    throw new Error(tree.errors.join(" ") || `${mapName} has no files`);
  const pathOf = (file: string) =>
    tree.files.find(({ path }) => path.toLowerCase() === file)?.path;
  const rooms = pathOf(ROOMS);
  if (!rooms) return null;

  // By the name of its file unitsync finds the archive at once. By the name of the map it opens
  // each archive until one fits.
  const archive = tree.archivePath?.split(/[\\/]/).at(-1) ?? mapName;
  const evaluated = async (file: string) => {
    // Its own bytes, because a text for a preview ends at 512 KB and the rows of a large map are
    // longer.
    const read = await unitsyncArchiveFile({
      ...{ enginePath, dataDir, archive, file, raw: true },
    });
    if (!read.dataUrl) throw new Error(read.failure ?? `${file} is not there`);
    const bytes = atob(read.dataUrl.slice(read.dataUrl.indexOf(",") + 1));
    const source = new TextDecoder().decode(
      Uint8Array.from(bytes, (c) => c.charCodeAt(0)),
    );
    return (await scenarioEvalMission({ source })).mission;
  };

  const mapinfo = pathOf("mapinfo.lua");
  const [file, info] = await Promise.all([
    evaluated(rooms),
    // One that needs the engine to run says nothing about the ground. It can change on nearly
    // every map.
    mapinfo ? evaluated(mapinfo).catch(() => null) : null,
  ]);
  const read = parseMapRooms(file, !luaBool(info, "notdeformable"));
  if (!read) throw new Error(`${rooms} has no rooms in it`);
  return read;
}
