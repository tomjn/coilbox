import { t } from "@lingui/core/macro";
import type { FramePlugin } from "@picoframe/plugin-sdk";
import { makeLegacyRedirect } from "../content/pages/LegacyRedirect";
import { gateProfileHidden } from "../profile/hidden";
import { getCachedRun, subscribeRuns } from "./runs";

/**
 * The single-player roguelite Run plugin's frontend half — a forward-only node
 * graph crossed once on top of the conquest battle engine. The active run and
 * persistent meta-progression are stored by the `tauri-plugin-coilbox-runlite`
 * crate (ACL id `coilbox-runlite`); the schema lives in `model.ts`, the pure
 * generator in `generate.ts`, the pure transitions in `progress.ts`.
 *
 * Warpath has no sidebar item of its own. Its runs are cards on the Operations
 * page (`../operations`), and `runlite.list` in a distribution's `hide` list
 * still removes them, with the page's Warpath entries. The `warpath` path
 * redirects to Operations with its filter on.
 */
const runlitePlugin: FramePlugin = {
  id: "runlite",
  version: "0.0.0",
  routes: [
    {
      // The Warpath list is a filter on the Operations page now. A bookmark or
      // a challenge link keeps its query string.
      path: "warpath",
      lazy: async () => ({
        default: makeLegacyRedirect("/operations", { mode: "warpath" }),
      }),
    },
    {
      // The map moved under Operations (#6365). A bookmark or a link already
      // shared keeps its query string, such as the `?node=` a replay link adds.
      path: "warpath/:runId",
      lazy: async () => ({
        default: makeLegacyRedirect("/operations/warpath/:runId"),
      }),
    },
    {
      path: "operations/warpath/:runId",
      // The node map is drawn over the same starfield the conquest galaxy uses,
      // so it holds the dark ramp whatever theme the player picked (#1809). The
      // list route above is an ordinary page and keeps their theme.
      appearance: "dark",
      lazy: gateProfileHidden("runlite.list", () => import("./pages/RunPage")),
      // The `warpath` segment has no page of its own, so the crumb covers it
      // and the trail reads Operations, then the run's name (#6395).
      crumbSpan: 2,
      crumb: (c) =>
        (c.params.runId && getCachedRun(c.params.runId)?.name) || t`Warpath`,
      // The run loads after the bar first draws, and its name is the crumb.
      crumbSubscribe: subscribeRuns,
    },
  ],
};

export default runlitePlugin;
