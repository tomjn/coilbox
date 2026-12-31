/**
 * How the game that a map's features are drawn from lights them, read from its files
 * (issue #7508).
 *
 * Splinter Faction, Beyond All Reason, Zero-K and MechCommander: Legacy share one gadget that
 * draws features in place of the engine. It takes metal, roughness and glow from the second
 * texture of a feature with `cuspbr`. In a game without it the engine lights them.
 */

import { useEffect, useState } from "react";
import type { GameItem } from "@/content/bindings";
import { gameTextReader } from "@/widgets/gameHandler";

/**
 * - `bumps`: metal and roughness from the second texture, and the bumps of `normaltex`
 * - `metal`: the same without the bumps, as in Zero-K
 * - `engine`: the engine's own shader, as in Metal Factions
 */
export type FeatureLight = "bumps" | "metal" | "engine";

const GADGET = "luarules/gadgets/cus_gl4.lua";
/** Where some of the games keep the settings of that gadget. The others have them in it. */
const SETTINGS = "luarules/configs/cus_defs.lua";

/** What the two files say, null for one that the game does not have. */
export function lightIn(
  gadget: string | null,
  settings: string | null,
): FeatureLight {
  if (gadget === null) return "engine";
  const text = settings ?? gadget;
  const own = /\bfeaturepbr\s*=\s*\{[^}]*?\bbitOptions\s*=\s*([^,\n]+)/.exec(
    text,
  )?.[1];
  const shared = /\bdefaultBitShaderOptions\s*=\s*([^\n]+)/.exec(text)?.[1];
  const options = own?.replace("defaultBitShaderOptions", shared ?? "");
  return !options || options.includes("OPTION_NORMALMAPPING")
    ? "bumps"
    : "metal";
}

const known = new Map<string, Promise<FeatureLight>>();

/** Reads it once a session for each game. */
function readGameLight(
  enginePath: string,
  dataDir: string,
  game: GameItem,
): Promise<FeatureLight> {
  const key = [enginePath, dataDir, game.primaryArchive.name].join("\u0000");
  let light = known.get(key);
  if (!light) {
    light = (async () => {
      const read = await gameTextReader(enginePath, dataDir, game);
      const gadget = await read(GADGET);
      return lightIn(gadget, gadget === null ? null : await read(SETTINGS));
    })();
    known.set(key, light);
    light.catch(() => known.delete(key));
  }
  return light;
}

/** `light` is undefined with no game, while its files are read, and where they cannot be. */
export function useGameLight(
  enginePath: string | undefined,
  dataDir: string | undefined,
  game: GameItem | undefined,
): { light: FeatureLight | undefined; loading: boolean } {
  const [read, setRead] = useState<{
    game: GameItem;
    light: FeatureLight | undefined;
  } | null>(null);
  const ready = !!enginePath && !!dataDir && !!game;
  useEffect(() => {
    if (!enginePath || !dataDir || !game) return;
    let live = true;
    const answer = (light?: FeatureLight) => {
      if (live) setRead({ game, light });
    };
    readGameLight(enginePath, dataDir, game).then(answer, () => answer());
    return () => {
      live = false;
    };
  }, [enginePath, dataDir, game]);
  const current = ready && read?.game === game ? read : null;
  return { light: current?.light, loading: ready && !current };
}
