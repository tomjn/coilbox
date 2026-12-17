import { msg, t } from "@lingui/core/macro";
import type { FramePlugin } from "@picoframe/plugin-sdk";
import { Hammer, Milestone } from "lucide-react";
import CoilMark from "../general/CoilMark";
import { gateFeature, useFeature } from "../general/features";
import { lazyText } from "../i18n/pluginText";
import { gateProfileHidden, isProfileHidden } from "../profile/hidden";
import { getCachedCampaign } from "./campaigns";
import { useHasMissions } from "./useHasMissions";

/**
 * The Campaigns plugin's frontend half — a player-facing Campaigns list plus an
 * **Campaign builder**, behind the mission builders toggle, for authoring sequences of skirmish missions.
 * Campaign documents, imported panorama art and player progress are stored by the
 * `tauri-plugin-coilbox-campaign` crate (ACL id `coilbox-campaign`); the schema
 * lives in `model.ts`.
 *
 * The player-facing Campaigns item joins the existing **Play** group (nav groups
 * merge by id) and is shown only once a campaign or a standalone scenario exists
 * ({@link useHasMissions}).
 * The builder joins the shared **Campaign builder** group beside Scenarios,
 * visible only while that toggle is on. Its routes are additionally
 * `gateFeature`-wrapped so a deep link isn't reachable while hidden.
 */
const campaignPlugin: FramePlugin = {
  id: "campaign",
  version: "0.0.0",
  nav: [
    {
      id: "play",
      label: lazyText(msg`Play`),
      order: 5,
      items: [
        {
          id: "campaign.list",
          label: lazyText(msg`Campaigns`),
          to: "/campaign",
          order: 1,
          icon: Milestone,
          useVisible: useHasMissions,
        },
      ],
    },
    {
      id: "builder",
      label: lazyText(msg`Campaign builder`),
      order: 35,
      items: [
        {
          id: "campaign.builder",
          label: lazyText(msg`Campaigns`),
          to: "/campaign-builder",
          order: 1,
          icon: Hammer,
          // A distribution can also hide Campaign builder outright (issue #372).
          useVisible: () =>
            useFeature("missions") && !isProfileHidden("campaign.builder"),
        },
        // External reference, home launcher only (sidebar: false), opened in
        // the system browser via the Tauri opener.
        {
          id: "campaign.guide",
          label: lazyText(msg`Campaigns guide`),
          href: "https://coilbox.org/developers/campaigns",
          icon: CoilMark,
          sidebar: false,
          order: 3,
          useVisible: () =>
            useFeature("missions") && !isProfileHidden("campaign.builder"),
        },
      ],
    },
  ],
  routes: [
    {
      path: "campaign",
      // The selected campaign's art fills the page with text over it, so it is
      // dark on either theme, as the briefing below is.
      appearance: "dark",
      lazy: () => import("./pages/CampaignsPage"),
      crumb: lazyText(msg`Campaigns`),
    },
    {
      // Crumbs resolve the campaign/mission *titles* from the session cache; the
      // route params are opaque UUIDs. A cache miss (deep link before the list has
      // loaded) falls back to a generic label.
      path: "campaign/:id",
      lazy: () => import("./pages/CampaignDetailPage"),
      crumb: (c) =>
        (c.params.id && getCachedCampaign(c.params.id)?.campaign.title) ||
        t`Campaign`,
    },
    {
      // No literal segment between the ids, so the breadcrumb trail is
      // Campaigns / <campaign> / <mission> with no phantom intermediate crumb.
      path: "campaign/:id/:missionId",
      // A briefing is always full-bleed art with a card over it, and all three
      // things it can be are dark: an authored panorama, a lit 3D unit or map,
      // or the slate gradient the page falls back to. The scrim over them is the
      // page background, so on the light theme the art came out smeared white
      // (#1809 on a third screen). The campaign detail route above is not the
      // same case, since a campaign with no backdrop is an ordinary list page
      // and reads correctly on either theme.
      appearance: "dark",
      lazy: () => import("./pages/MissionBriefingPage"),
      crumb: (c) => {
        const loaded = c.params.id ? getCachedCampaign(c.params.id) : undefined;
        const mission = loaded?.campaign.missions.find(
          (m) => m.id === c.params.missionId,
        );
        // A hidden mission is not named, even while its address redirects.
        if (mission?.release?.players === "hidden") return t`Mission`;
        return mission?.title || t`Mission`;
      },
    },
    {
      path: "campaign-builder",
      lazy: gateFeature(
        "missions",
        gateProfileHidden(
          "campaign.builder",
          () => import("./pages/CampaignBuilderPage"),
        ),
      ),
      crumb: lazyText(msg`Campaign builder`),
    },
    {
      path: "campaign-builder/:id",
      lazy: gateFeature(
        "missions",
        gateProfileHidden(
          "campaign.builder",
          () => import("./pages/CampaignEditPage"),
        ),
      ),
      crumb: lazyText(msg`Edit`),
    },
  ],
};

export default campaignPlugin;
