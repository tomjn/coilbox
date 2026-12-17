import { msg, t } from "@lingui/core/macro";
import type { FramePlugin } from "@picoframe/plugin-sdk";
import { Flag } from "lucide-react";
import { makeLegacyRedirect } from "../content/pages/LegacyRedirect";
import CoilMark from "../general/CoilMark";
import { featureVisible, gateFeature } from "../general/features";
import { lazyText } from "../i18n/pluginText";
import { getCachedScenario, subscribeScenarios } from "./scenarios";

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
 * Players find standalone scenarios on the Campaigns page. Until issue #6241 they
 * had their own page at `/scenarios`. That address still redirects, because
 * shared links and a distribution's welcome page can hold it.
 */
const scenarioPlugin: FramePlugin = {
  id: "scenario",
  version: "0.0.0",
  nav: [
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
      lazy: async () => ({ default: makeLegacyRedirect("/campaign") }),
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
