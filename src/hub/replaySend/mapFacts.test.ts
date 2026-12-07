import { describe, expect, it, vi } from "vitest";
import type { SweepReport } from "../maps/catalogSweep";
import { type ReplayMapFactsTools, sendReplayMapFacts } from "./mapFacts";

vi.mock("@/profile/profile", () => ({
  isHubAssetUploadOffered: () => true,
}));

const target = { hubUrl: "https://hub", enginePath: "/e", dataDir: "/d" };

const report: SweepReport = {
  read: 1,
  asked: 1,
  wanted: 1,
  sent: 1,
  refused: 0,
  problems: [],
  skipped: [],
  errors: [],
};

function tools(sweep: ReplayMapFactsTools["sweep"]) {
  return {
    begin: vi.fn(async () => "grant-1"),
    end: vi.fn(async () => {}),
    sweep: vi.fn(sweep),
  };
}

describe("sendReplayMapFacts", () => {
  it("sends that one map under a grant for it, then ends the grant", async () => {
    const used = tools(async () => report);
    await sendReplayMapFacts(target, "Supreme Strait v1.3", used);
    expect(used.begin).toHaveBeenCalledWith({
      kind: "map",
      map_name: "Supreme Strait v1.3",
    });
    expect(used.sweep).toHaveBeenCalledWith(
      { ...target, only: "Supreme Strait v1.3" },
      expect.anything(),
    );
    expect(used.end).toHaveBeenCalledWith("grant-1");
  });

  it("does not reject when the map cannot be sent, and still ends the grant", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const used = tools(async () => {
      throw new Error("not installed");
    });
    await expect(
      sendReplayMapFacts(target, "Missing Map", used),
    ).resolves.toBeUndefined();
    expect(used.end).toHaveBeenCalledWith("grant-1");
    warn.mockRestore();
  });

  it("does not reject when no grant can be opened", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const used = tools(async () => report);
    used.begin.mockRejectedValueOnce(new Error("profile says no"));
    await expect(
      sendReplayMapFacts(target, "Any Map", used),
    ).resolves.toBeUndefined();
    expect(used.sweep).not.toHaveBeenCalled();
    expect(used.end).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
