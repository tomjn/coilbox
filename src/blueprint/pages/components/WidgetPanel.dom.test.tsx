// @vitest-environment happy-dom
/** What the blueprint widget panel says about an installed widget. */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const status = vi.hoisted(() => ({ stale: [] as string[] }));

vi.mock("@/content/bindings", async (original) => ({
  ...(await original<typeof import("@/content/bindings")>()),
  contentWidgetStatus: async () => ({
    installed: true,
    current: false,
    files: ["Widgets/coilbox_blueprints.lua", "coilbox/place.lua"],
    stale: status.stale,
  }),
}));
vi.mock("@/play/config", () => ({
  usePreferredTarget: () => ({ target: { dataDir: "/home/player/.spring" } }),
}));
vi.mock("@/play/PlayProvider", () => ({ usePlay: () => ({ running: false }) }));

import { WidgetPanel } from "./WidgetPanel";

afterEach(cleanup);

const NOTICE = ["coilbox-licence/NOTICE.md", "coilbox-licence/COPYING"];

describe("WidgetPanel", () => {
  it("does not count the shared licence notice as a widget file that differs", async () => {
    status.stale = NOTICE;
    render(<WidgetPanel />);
    await screen.findByText(
      "Installed, and its licence notice is missing or out of date",
    );
    expect(screen.getByText("Update widget")).toBeTruthy();
  });

  it("counts only the widget's own files that differ", async () => {
    status.stale = ["coilbox/place.lua", ...NOTICE];
    render(<WidgetPanel />);
    await screen.findByText(
      "Installed, and 1 of 2 files differ from what this coilbox ships",
    );
  });
});
