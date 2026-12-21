import { msg, t } from "@lingui/core/macro";
import type { FramePlugin } from "@picoframe/plugin-sdk";
import { Orbit } from "lucide-react";
import { lazyText } from "../i18n/pluginText";
import { NeedsGameNavBadge } from "../play/navBadges";
import { gateProfileHidden, isProfileHidden } from "../profile/hidden";
import {
  getCachedConquestState,
  getCachedGalaxy,
  subscribeConquestState,
  subscribeGalaxies,
} from "./conquests";
import { conquestTitle } from "./rules";
import {
  getCachedHandmadeMap,
  subscribeHandmadeMaps,
} from "./handmade/useHandmadeMaps";

/**
 * The Galactic Conquest plugin's frontend half — a single-player strategy
 * layer where winning skirmishes captures territory on a 3D galaxy map.
 * Galaxy documents and run state are stored by the
 * `tauri-plugin-coilbox-conquest` crate (ACL id `coilbox-conquest`); the
 * schema lives in `model.ts`, the pure rules in `rules.ts`.
 *
 * The Conquest item joins the existing **Play** group (nav groups merge by
 * id). It is always visible: the procedural generator means conquest works for
 * any game with skirmish AIs, and whether a game is actually available is a
 * unitsync question the page answers itself (with guidance when none is found).
 * A file-count nav gate would wrongly hide it for rapid installs, which land in
 * `packages/`+`pool/` rather than as an archive in `games/`. Per #419, it does
 * carry a "Needs a game" badge in that state — visible but not gated — via
 * `NeedsGameNavBadge`.
 */

const conquestPlugin: FramePlugin = {
  id: "conquest",
  version: "0.0.0",
  nav: [
    {
      id: "play",
      label: lazyText(msg`Play`),
      order: 5,
      items: [
        {
          id: "conquest.list",
          label: lazyText(msg`Conquest`),
          to: "/conquest",
          order: 2,
          icon: Orbit,
          badge: NeedsGameNavBadge,
          // A distribution can hide Conquest entirely (issue #372).
          useVisible: () => !isProfileHidden("conquest.list"),
        },
      ],
    },
  ],
  routes: [
    {
      path: "conquest",
      lazy: gateProfileHidden(
        "conquest.list",
        () => import("./pages/ConquestListPage"),
      ),
      crumb: lazyText(msg`Conquest`),
    },
    {
      // The battle briefing lives on this page as an overlay (camera zooms to
      // the contested node). There is no separate battle route.
      path: "conquest/:id",
      // The galaxy is a starfield with a HUD over it and has no light version,
      // so the map holds the dark ramp whatever theme the player picked (#1809).
      // The list route above is an ordinary page and keeps their theme.
      appearance: "dark",
      lazy: gateProfileHidden(
        "conquest.list",
        () => import("./pages/GalaxyPage"),
      ),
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
      // the map drawn flat, not the galaxy view.
      path: "map-editor/:id",
      lazy: gateProfileHidden(
        "conquest.mapEditor",
        () => import("./mapEditor/MapEditorPage"),
      ),
      crumb: (c) =>
        (c.params.id && getCachedHandmadeMap(c.params.id)?.title) ||
        t`Map editor`,
      crumbSubscribe: subscribeHandmadeMaps,
    },
  ],
};

export default conquestPlugin;
