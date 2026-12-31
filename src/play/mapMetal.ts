import type { ConfigOption, MapInfoResult } from "@/content/bindings";
import { primeGameInfo, primeMapInfo } from "@/content/config";
import { sameOptionValue } from "./modOptions";

/**
 * A game such as Splinter Faction scatters metal spots at random over a map,
 * unless this mod option asks for the ones the author placed (issue #7528). In
 * a map with rooms, random spots land in the middle of a room or a corridor.
 */
export const PLACEMENT_OPTION = "placementalgo";
export const MAP_DEFINED = "map_defined";

type MapFacts = Pick<MapInfoResult, "hasRooms" | "hasMetal">;

const isPlacement = (o: ConfigOption) =>
  o.type === "list" &&
  o.key === PLACEMENT_OPTION &&
  (o.listItems?.some((item) => item.key === MAP_DEFINED) ?? false);

/** Whether a game can be asked for the map's own metal spots. */
export const hasPlacementOption = (schema: ConfigOption[]): boolean =>
  schema.some(isPlacement);

/** Without metal of its own, a map would leave its players with none at all. */
const wantsOwnMetal = (map: MapFacts | null | undefined) =>
  map?.hasRooms === true && map.hasMetal === true;

/**
 * The game's options as a panel should show them on `map`: on a map with rooms
 * and metal the default is the map's own spots, because that is what a match
 * starts with when nobody chose.
 */
export function withMapMetalDefault(
  schema: ConfigOption[],
  map: MapFacts | null | undefined,
): ConfigOption[] {
  if (!wantsOwnMetal(map) || !hasPlacementOption(schema)) return schema;
  return schema.map((o) =>
    isPlacement(o) ? { ...o, default: MAP_DEFINED } : o,
  );
}

/**
 * The mod options of a match on `map`, with the map's own metal spots asked for
 * when it has rooms and metal and the game has the option. A value somebody set
 * stays, also when it is the game's default.
 */
export function withMapMetal(
  values: Record<string, string>,
  schema: ConfigOption[],
  map: MapFacts | null | undefined,
): Record<string, string> {
  if (PLACEMENT_OPTION in values || !wantsOwnMetal(map)) return values;
  const option = schema.find(isPlacement);
  if (!option || sameOptionValue(option, option.default ?? "", MAP_DEFINED))
    return values;
  return { ...values, [PLACEMENT_OPTION]: MAP_DEFINED };
}

/**
 * {@link withMapMetal} for a match about to start, which reads the game's
 * options and the map. The map is read only for a game with the option. A read
 * that fails leaves the options as they are, so it never stops a launch.
 */
export async function mapMetalAtLaunch(
  values: Record<string, string>,
  match: {
    enginePath: string;
    dataDir: string;
    gameArchive: string;
    mapName: string;
  },
): Promise<Record<string, string>> {
  if (PLACEMENT_OPTION in values) return values;
  const { enginePath, dataDir, gameArchive, mapName } = match;
  try {
    const { options } = await primeGameInfo(enginePath, dataDir, gameArchive);
    if (!hasPlacementOption(options)) return values;
    return withMapMetal(
      values,
      options,
      await primeMapInfo(enginePath, dataDir, mapName),
    );
  } catch (e) {
    console.warn("could not tell whether the map has metal of its own", e);
    return values;
  }
}
