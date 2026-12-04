import { msg } from "@lingui/core/macro";
import { NavGate } from "@picoframe/frame";
import type { FramePlugin } from "@picoframe/plugin-sdk";
import type { ComponentType } from "react";
import { CoilboxGlyph } from "../components/CoilboxGlyph";
import { lazyText } from "../i18n/pluginText";
import { isHubEnabled } from "../profile/profile";
import UploadRunBadge from "./assets/UploadRunBadge";
import { isHubItemPageReachable } from "./config";
import HubSettings from "./pages/SettingsSection";
import ReplayAutoSend from "./replaySend/ReplayAutoSend";
import UsageReportSender from "./UsageReportSender";
import ArchiveUploadBadge from "./upload/ArchiveUploadBadge";

/**
 * The Coilbox hub plugin (issue #1347): one screen listing what other players
 * have shared, with the same filters the website's gallery has.
 *
 * In the Library group as Hub, first named Community (issue #4584). It shipped as a group of one
 * with no label, which the frame draws as a stray top-level item with nothing
 * saying what it belongs to, and then sat first in a Downloads group. Other
 * people's containers are things the library can hold, so they are listed beside
 * the maps and games they come with.
 *
 * The nav item deliberately has no `end`, so an item's own page (`/hub/<id>`)
 * keeps it lit rather than leaving the sidebar looking like nowhere is open.
 *
 * The import box at Settings > Import stays where it is (`../deeplink`). A
 * profile can switch the hub off, and somebody who was handed a link still needs
 * somewhere to paste it when it is.
 *
 * The settings section (`/settings/hub`, issue #1353) is the control for the
 * `hub.url` user setting that `useHubUrl` (`./config`) already layers over a
 * distribution profile's `hubUrl` and the built-in default. It shares the plain
 * `isHubEnabled()` gate rather than `visible` above, so it stays reachable
 * whenever the hub is on even if a profile hides the browse nav item specifically
 * (`hub.browse`). Other hub consumers, like the share drawer's "open hub"
 * button, still read the setting.
 */

/** Both gates the nav item applies, so the route can apply the same pair, and
 *  so can anything outside the hub linking to an item page (`./config`). */
const visible = isHubItemPageReachable;

/** Redirect home when the hub is off or hidden, so the route is no more
 * reachable than the nav item that leads to it. */
function gated(loader: () => Promise<{ default: ComponentType }>) {
  return async () => {
    const { default: Page } = await loader();
    return { default: gatedPage(Page) };
  };
}

function gatedPage(Page: ComponentType) {
  function GatedHubPage() {
    return (
      <NavGate use={visible}>
        <Page />
      </NavGate>
    );
  }
  return GatedHubPage;
}

const hubPlugin: FramePlugin = {
  id: "hub",
  version: "0.0.0",
  // Between the download queue and the notifications bell, because it is the
  // same kind of thing as the queue: work coilbox is doing now, with a way to
  // stop it. Ungated, unlike the nav item: it only ever renders while a run is
  // going, and a run can only start once somebody has agreed to uploads.
  slots: [
    { slot: "topbar.right", order: 2.5, Component: UploadRunBadge },
    { slot: "topbar.right", order: 2.6, Component: ArchiveUploadBadge },
    // Draws nothing. It sends finished matches while the player has asked for
    // that (issue #5494).
    { slot: "topbar.right", order: 2.7, Component: ReplayAutoSend },
    // Draws nothing. It sends the daily usage report (issue #5606).
    { slot: "topbar.right", order: 2.8, Component: UsageReportSender },
  ],
  settings: [
    {
      id: "hub",
      title: lazyText(msg`Coilbox hub`),
      order: 40,
      icon: CoilboxGlyph,
      Component: HubSettings,
      useVisible: isHubEnabled,
    },
  ],
  nav: [
    {
      // Groups merge by id across plugins.
      id: "library",
      label: lazyText(msg`Library`),
      order: 15,
      items: [
        {
          id: "hub.browse",
          label: lazyText(msg`Hub`),
          to: "/hub",
          order: 1.25,
          icon: CoilboxGlyph,
          useVisible: visible,
        },
      ],
    },
  ],
  routes: [
    {
      path: "hub",
      lazy: gated(() => import("./pages/BrowsePage")),
      crumb: lazyText(msg`Coilbox hub`),
    },
    {
      // One item in full, and where a `<hub>/i/<id>` link lands (issue #1366).
      // The id is an opaque uuid and the title is only known once the page has
      // fetched it, so the crumb is the generic word.
      path: "hub/:id",
      lazy: gated(() => import("./pages/ItemPage")),
      crumb: lazyText(msg`Item`),
    },
  ],
};

export default hubPlugin;
