import { t } from "@lingui/core/macro";
import type { FramePlugin } from "@picoframe/plugin-sdk";
import { makeLegacyRedirect } from "../content/pages/LegacyRedirect";
import { gateProfileHidden } from "../profile/hidden";
import {
  getCachedConquestState,
  getCachedGalaxy,
  subscribeConquestState,
  subscribeGalaxies,
} from "./conquests";
import {
  getCachedHandmadeMap,
  subscribeHandmadeMaps,
} from "./handmade/useHandmadeMaps";
import { conquestTitle } from "./rules";

/**
 * The Galactic Conquest plugin's frontend half — a single-player strategy
 * layer where winning skirmishes captures territory on a 3D galaxy map.
 * Galaxy documents and run state are stored by the
 * `tauri-plugin-coilbox-conquest` crate (ACL id `coilbox-conquest`); the
 * schema lives in `model.ts`, the pure rules in `rules.ts`.
 *
 * Conquest has no sidebar item of its own. Its conquests are cards on the
 * Operations page (`../operations`), and `conquest.list` in a distribution's
 * `hide` list still removes them, with the page's Conquest entries. The
 * `conquest` path redirects to Operations with its filter on.
 */

const conquestPlugin: FramePlugin = {
  id: "conquest",
  version: "0.0.0",
  routes: [
    {
      // The Conquest list is a filter on the Operations page now. A bookmark
      // or a challenge link keeps its query string.
      path: "conquest",
      lazy: async () => ({
        default: makeLegacyRedirect("/operations", { mode: "conquest" }),
      }),
    },
    {
      // The map moved under Operations (#6365). A bookmark or a link already
      // shared keeps its query string, such as the `?node=` a replay link adds.
      path: "conquest/:id",
      lazy: async () => ({
        default: makeLegacyRedirect("/operations/conquest/:id"),
      }),
    },
    {
      // The battle briefing lives on this page as an overlay (camera zooms to
      // the contested node). There is no separate battle route.
      path: "operations/conquest/:id",
      // The galaxy is a starfield with a HUD over it and has no light version,
      // so the map holds the dark ramp whatever theme the player picked (#1809).
      // The list route above is an ordinary page and keeps their theme.
      appearance: "dark",
      lazy: gateProfileHidden(
        "conquest.list",
        () => import("./pages/GalaxyPage"),
      ),
      // The `conquest` segment has no page of its own, so the crumb covers it
      // and the trail reads Operations, then the map's name (#6395).
      crumbSpan: 2,
      crumb: (c) => {
        const id = c.params.id;
        const galaxy = id ? getCachedGalaxy(id)?.galaxy : undefined;
        return (
          (id &&
            (galaxy
              ? conquestTitle(galaxy, getCachedConquestState(id))
              : getCachedHandmadeMap(id)?.title)) ||
          t`Galaxy`
        );
      },
      // Either list can be the one that names the map, and the run says which
      // faction's capital names a generated one.
      crumbSubscribe: (onChange) => {
        const galaxies = subscribeGalaxies(onChange);
        const maps = subscribeHandmadeMaps(onChange);
        const runs = subscribeConquestState(onChange);
        return () => {
          galaxies();
          maps();
          runs();
        };
      },
    },
    {
      // The map editor keeps the player's theme. It is an ordinary page with
      // the map drawn flat, not the galaxy view. Its trail starts at
      // Operations, the page it came from (#6395). The path has no segment of
      // that name, so the crumb names it and covers the `map-editor` segment.
      path: "map-editor/:id",
      crumbSpan: 2,
      lazy: gateProfileHidden(
        "conquest.mapEditor",
        () => import("./mapEditor/MapEditorPage"),
      ),
      crumb: (c) => [
        t`Operations`,
        (c.params.id && getCachedHandmadeMap(c.params.id)?.title) ||
          t`Map editor`,
      ],
      crumbSubscribe: subscribeHandmadeMaps,
    },
  ],
};

export default conquestPlugin;
