import { msg, t } from "@lingui/core/macro";
import type { FramePlugin } from "@picoframe/plugin-sdk";
import { Flag, Target } from "lucide-react";
import CoilMark from "../general/CoilMark";
import { featureVisible, gateFeature } from "../general/features";
import { lazyText } from "../i18n/pluginText";
import { getCachedScenario, subscribeScenarios } from "./scenarios";
import { useHasScenarios } from "./useListedScenarios";

/**
 * The Scenarios plugin's frontend half: a **Scenario builder**, behind the mission builders toggle,
 * for authoring the in-engine content of a mission (spawns, zones, triggers,
 * objectives, dialogue). Documents and dialogue clips are stored by the
 * `tauri-plugin-coilbox-scenario` crate (ACL id `coilbox-scenario`). The schema
 * lives in `model.ts`.
 *
 * The builder joins the shared **Campaign builder** group beside Campaigns (nav
 * groups merge by id), and its routes are `gateFeature`-wrapped so a deep
 * link is not reachable while the toggle is off.
 *
 * The player-facing half is a Scenarios list that plays a scenario bare. It
 * joins the existing **Play** group (nav groups merge by id) beside Campaigns,
 * because a scenario is something you play rather than something you author,
 * and it is shown only once there is a scenario to play
 * ({@link useHasScenarios}). It is not behind a toggle.
 */
const scenarioPlugin: FramePlugin = {
  id: "scenario",
  version: "0.0.0",
  nav: [
    {
      id: "play",
      label: lazyText(msg`Play`),
      order: 5,
      items: [
        {
          id: "scenario.list",
          label: lazyText(msg`Scenarios`),
          to: "/scenarios",
          // Beside Campaigns (order 1) and before Conquest (order 2), which is
          // where a one-off mission belongs. A fraction keeps it there without
          // renumbering three other plugins' items.
          order: 1.5,
          icon: Target,
          useVisible: useHasScenarios,
        },
      ],
    },
    {
      id: "builder",
      label: lazyText(msg`Campaign builder`),
      order: 35,
      items: [
        {
          id: "scenario.builder",
          label: lazyText(msg`Scenarios`),
          to: "/scenario-builder",
          order: 2,
          icon: Flag,
          useVisible: featureVisible("missions"),
        },
        // External reference, home launcher only (sidebar: false), opened in
        // the system browser via the Tauri opener.
        {
          id: "scenario.guide",
          label: lazyText(msg`Scenarios guide`),
          href: "https://coilbox.org/developers/scenarios",
          icon: CoilMark,
          sidebar: false,
          order: 4,
          useVisible: featureVisible("missions"),
        },
      ],
    },
  ],
  routes: [
    {
      path: "scenarios",
      lazy: () => import("./pages/ScenariosPage"),
      crumb: lazyText(msg`Scenarios`),
    },
    {
      path: "scenario-builder",
      lazy: gateFeature(
        "missions",
        () => import("./pages/ScenarioBuilderPage"),
      ),
      crumb: lazyText(msg`Scenario builder`),
    },
    {
      // The route param is an opaque uuid, so the crumb resolves the scenario's
      // name from the session cache, falling back when the list has not loaded.
      path: "scenario-builder/:id",
      lazy: gateFeature("missions", () => import("./pages/ScenarioEditPage")),
      crumb: (c) =>
        (c.params.id && getCachedScenario(c.params.id)?.scenario.name) ||
        t`Scenario`,
      crumbSubscribe: subscribeScenarios,
    },
  ],
};

export default scenarioPlugin;
