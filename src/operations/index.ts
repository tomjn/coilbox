import { msg } from "@lingui/core/macro";
import type { FramePlugin } from "@picoframe/plugin-sdk";
import { Compass } from "lucide-react";
import { lazyText } from "../i18n/pluginText";
import { NeedsGameNavBadge } from "../play/navBadges";
import { gateProfileHiddenAll, isProfileHidden } from "../profile/hidden";

/**
 * The Operations plugin's frontend half (issue #6364): one page for every
 * conquest, warpath run and playable hand-made map, in place of the Conquest
 * and Warpath lists. What each operation is lives with its mode, in the
 * `conquest` and `runlite` plugins, and the pure list the page shows is
 * `operations.ts`.
 *
 * The item joins the **Play** group where Conquest was, with the same "Needs a
 * game" badge. A distribution hides a mode with `conquest.list` or
 * `runlite.list`, and those ids keep their meaning. The page is gone only when
 * both are hidden.
 */
const operationsPlugin: FramePlugin = {
  id: "operations",
  version: "0.0.0",
  nav: [
    {
      id: "play",
      label: lazyText(msg`Play`),
      order: 5,
      items: [
        {
          id: "operations.list",
          label: lazyText(msg`Operations`),
          to: "/operations",
          order: 2,
          icon: Compass,
          badge: NeedsGameNavBadge,
          useVisible: () =>
            !(
              isProfileHidden("conquest.list") &&
              isProfileHidden("runlite.list")
            ),
        },
      ],
    },
  ],
  routes: [
    {
      path: "operations",
      // The page is a stage over a picture, with no light version, so it holds
      // the dark ramp whatever theme the player picked, as Campaigns does.
      appearance: "dark",
      lazy: gateProfileHiddenAll(
        ["conquest.list", "runlite.list"],
        () => import("./pages/OperationsPage"),
      ),
      crumb: lazyText(msg`Operations`),
    },
    {
      // Every option of a conquest or a warpath, with a 3D preview of the map
      // (issue #6369). Gated as Operations is.
      path: "operations/new",
      appearance: "dark",
      lazy: gateProfileHiddenAll(
        ["conquest.list", "runlite.list"],
        () => import("./pages/NewOperationPage"),
      ),
      crumb: lazyText(msg`New operation`),
    },
  ],
};

export default operationsPlugin;
