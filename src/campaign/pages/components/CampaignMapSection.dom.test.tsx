// @vitest-environment happy-dom
/**
 * A campaign does not store whether its map is drawn flat or on a globe, so the
 * Map section offers no World field (issue #5950).
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Campaign } from "../../model";
import { CampaignMapSection } from "./CampaignMapSection";

vi.mock("@picoframe/frame", async (orig) => ({
  ...(await orig<typeof import("@picoframe/frame")>()),
  useDrawer: () => ({ open: vi.fn(), close: vi.fn() }),
}));
vi.mock("./presentationOpen", () => ({
  presentationOpen: () => true,
  useStoredMapOpen: () => [true, () => {}],
}));
vi.mock("./CampaignMapStage", () => ({ CampaignMapStage: () => null }));
vi.mock("./HandmadeMapPicker", () => ({ HandmadeMapPicker: () => null }));

afterEach(cleanup);

describe("CampaignMapSection", () => {
  it("offers a land map its planet and no world", () => {
    const campaign = {
      missions: [],
      map: {
        source: {
          source: "generated",
          style: "territories",
          seed: 1,
          nodeCount: 18,
        },
      },
    } as unknown as Campaign;
    render(
      <CampaignMapSection
        campaign={campaign}
        map={{ status: "loading" } as never}
        onChange={async () => {}}
      />,
    );
    expect(screen.getByText("Planet")).toBeTruthy();
    expect(screen.queryByText("World")).toBeNull();
  });
});
