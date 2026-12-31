/**
 * Reading the rooms and doors of an installed map (issue #7510). Compile writes them into
 * `mapconfig/coilbox_rooms.lua`, and no other map has that file.
 */

import { unitsyncArchiveFile, unitsyncArchiveTree } from "@/content/bindings";
import { scenarioEvalMission } from "./bindings";
import { type MapRooms, parseMapRooms } from "./mapRooms";

const ROOMS = "mapconfig/coilbox_rooms.lua";

/** `LuaTable::GetBool`. */
const luaBool = (found: unknown): boolean =>
  found === true || found === 1 || found === "1" || found === "true";

/**
 * Lua that gives only `notDeformable` of a `mapinfo.lua`, whatever its case. Most of those files have
 * tables that start at 0, which do not come across as JSON.
 */
export const fixedGroundLua = (mapinfo: string): string => `
local info = (function(...)
${mapinfo}
end)()
local fixed = false
for key, value in pairs(info) do
	if type(key) == "string" and key:lower() == "notdeformable" then
		fixed = value
	end
end
return { fixed = fixed }
`;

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
  const evaluated = async (file: string, taking = (lua: string) => lua) => {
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
    return (await scenarioEvalMission({ source: taking(source) })).mission;
  };

  const mapinfo = pathOf("mapinfo.lua");
  const [file, info] = await Promise.all([
    evaluated(rooms),
    // One that needs the engine to run says nothing about the ground. It can change on nearly
    // every map.
    mapinfo ? evaluated(mapinfo, fixedGroundLua).catch(() => null) : null,
  ]);
  const isFixed = luaBool((info as { fixed?: unknown } | null)?.fixed);
  const read = parseMapRooms(file, !isFixed);
  if (!read) throw new Error(`${rooms} has no rooms in it`);
  return read;
}
