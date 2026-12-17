import { describe, expect, it } from "vitest";
import type { LoadedScenario } from "../scenario/storage";
import type { LoadedCampaign } from "./campaigns";
import {
  campaignFallbackMap,
  campaignGame,
  campaignGameLabel,
  campaignIsPlayable,
  campaignSourceBadge,
  campaignSummary,
  campaignUnplayableReason,
  groupCampaigns,
  sortCampaigns,
} from "./listing";
import type { Campaign, CampaignMission } from "./model";
import { readProgressFile } from "./progress";

/** A mission carrying only the snapshot fields a row reads. */
function mission(gameName: string, mapName = "Comet Catcher"): CampaignMission {
  return {
    id: crypto.randomUUID(),
    title: "M",
    briefing: "",
    objectives: [],
    snapshot: { gameName, mapName } as CampaignMission["snapshot"],
    disabledUnits: [],
    skippable: false,
  };
}

function campaign(
  missions: CampaignMission[],
  updatedAt = "2026-09-01T12:00:00.000Z",
): Campaign {
  return {
    schemaVersion: 1,
    id: "c",
    type: "ta",
    title: "C",
    description: "",
    missions,
    createdAt: "",
    updatedAt,
  };
}

const now = Date.parse("2026-09-01T12:00:00.000Z");

describe("campaignGameLabel", () => {
  it("names the game when every mission is on it", () => {
    expect(campaignGameLabel(campaign([mission("BAR"), mission("BAR")]))).toBe(
      "BAR",
    );
  });

  it("counts the games when the missions do not agree", () => {
    expect(
      campaignGameLabel(
        campaign([mission("BAR"), mission("Zero-K"), mission("BAR")]),
      ),
    ).toBe("2 games");
  });

  it("has no answer for a campaign with no missions", () => {
    expect(campaignGameLabel(campaign([]))).toBeNull();
  });

  it("ignores a mission whose snapshot names no game", () => {
    expect(campaignGameLabel(campaign([mission("BAR"), mission("")]))).toBe(
      "BAR",
    );
  });
});

describe("campaignSummary", () => {
  it("reads game, size and last edit", () => {
    const c = campaign([mission("BAR")], "2026-09-01T10:00:00.000Z");
    expect(campaignSummary(c, now)).toBe("BAR · 1 mission · edited 2h ago");
  });

  it("drops the game rather than leading with a gap", () => {
    expect(campaignSummary(campaign([], "2026-09-01T10:00:00.000Z"), now)).toBe(
      "0 missions · edited 2h ago",
    );
  });

  it("drops the edit time when the document carries none", () => {
    expect(campaignSummary(campaign([mission("BAR")], ""), now)).toBe(
      "BAR · 1 mission",
    );
  });
});

describe("campaignIsPlayable", () => {
  it("plays a campaign whose every mission names a game and a map", () => {
    expect(campaignIsPlayable(campaign([mission("BAR"), mission("BAR")]))).toBe(
      true,
    );
  });

  it("cannot play a campaign with no missions", () => {
    expect(campaignIsPlayable(campaign([]))).toBe(false);
  });

  it("cannot play a campaign whose mission names no game", () => {
    expect(campaignIsPlayable(campaign([mission("")]))).toBe(false);
  });

  it("cannot play a campaign whose mission names no map", () => {
    expect(campaignIsPlayable(campaign([mission("BAR", "")]))).toBe(false);
  });

  // Play order is the array order, so a mission nobody can launch stops the
  // campaign there however many good ones came first.
  it("cannot play a campaign whose last mission is incomplete", () => {
    expect(campaignIsPlayable(campaign([mission("BAR"), mission("")]))).toBe(
      false,
    );
  });

  // A preset-only mission is a supported campaign mission that plays as an
  // ordinary skirmish, so a campaign of them is finished, not a draft.
  it("plays a campaign whose missions carry no scenario", () => {
    const c = campaign([mission("BAR")]);
    expect(c.missions[0].scenario).toBeUndefined();
    expect(campaignIsPlayable(c)).toBe(true);
  });
});

describe("campaignUnplayableReason", () => {
  it("has nothing to say about a campaign that plays", () => {
    expect(
      campaignUnplayableReason(campaign([mission("BAR"), mission("BAR")])),
    ).toBeNull();
  });

  it("says a campaign has no missions yet", () => {
    expect(campaignUnplayableReason(campaign([]))).toBe("No missions yet");
  });

  // Naming the mission is the whole point: the play list is reachable without
  // the builder, so "unfinished" on its own would be a problem the reader
  // cannot go and look at.
  it("numbers the mission that has no map, counting from one", () => {
    expect(
      campaignUnplayableReason(
        campaign([mission("BAR"), mission("BAR"), mission("BAR", "")]),
      ),
    ).toBe("Mission 3 has no map");
  });

  it("numbers the mission that has no game", () => {
    expect(campaignUnplayableReason(campaign([mission("")]))).toBe(
      "Mission 1 has no game",
    );
  });

  it("names both when a mission has neither", () => {
    expect(campaignUnplayableReason(campaign([mission("", "")]))).toBe(
      "Mission 1 has no game or map",
    );
  });

  // Play order is the array order, so the first one to stop is the one to fix.
  it("reports the first short mission, not the last", () => {
    expect(
      campaignUnplayableReason(
        campaign([mission("BAR"), mission("BAR", ""), mission("")]),
      ),
    ).toBe("Mission 2 has no map");
  });
});

describe("campaignFallbackMap", () => {
  it("takes the first mission's map, not any later one", () => {
    const c = campaign([
      mission("BAR", "Comet Catcher"),
      mission("BAR", "Delta Siege"),
    ]);
    expect(campaignFallbackMap(c)).toBe("Comet Catcher");
  });

  it("has no map for a campaign with no missions", () => {
    expect(campaignFallbackMap(campaign([]))).toBeNull();
  });

  it("has no map when the first mission names none", () => {
    expect(campaignFallbackMap(campaign([mission("BAR", "")]))).toBeNull();
  });
});

describe("sortCampaigns", () => {
  /** A list entry as `useCampaigns` holds one, named so the order is readable. */
  function row(id: string, updatedAt: string, source: "local" | "bundled") {
    return { campaign: { ...campaign([]), id, updatedAt }, source };
  }

  const ids = (list: { campaign: Campaign }[]) =>
    list.map((l) => l.campaign.id);

  it("puts the newest edit first", () => {
    const sorted = sortCampaigns([
      row("older", "2026-08-01T00:00:00.000Z", "local"),
      row("newest", "2026-09-01T00:00:00.000Z", "local"),
      row("middle", "2026-08-20T00:00:00.000Z", "local"),
    ]);
    expect(ids(sorted)).toEqual(["newest", "middle", "older"]);
  });

  it("keeps bundled campaigns below the author's own, however new they are", () => {
    const sorted = sortCampaigns([
      row("bundled-today", "2026-09-01T00:00:00.000Z", "bundled"),
      row("mine-last-month", "2026-08-01T00:00:00.000Z", "local"),
    ]);
    expect(ids(sorted)).toEqual(["mine-last-month", "bundled-today"]);
  });

  it("orders bundled campaigns among themselves by edit too", () => {
    const sorted = sortCampaigns([
      row("bundled-old", "2026-01-01T00:00:00.000Z", "bundled"),
      row("bundled-new", "2026-08-01T00:00:00.000Z", "bundled"),
    ]);
    expect(ids(sorted)).toEqual(["bundled-new", "bundled-old"]);
  });

  // A hand-authored or bundled document can omit `updatedAt`, which
  // `parseCampaignJson` reads as "". Sorting it to the top would be a worse
  // arbitrary order than the read order it replaced.
  it("sinks a campaign with no timestamp below the dated ones", () => {
    const sorted = sortCampaigns([
      row("undated", "", "local"),
      row("dated", "2026-01-01T00:00:00.000Z", "local"),
    ]);
    expect(ids(sorted)).toEqual(["dated", "undated"]);
  });

  it("leaves campaigns that cannot be told apart in the order they were read", () => {
    const sorted = sortCampaigns([
      row("first", "", "local"),
      row("second", "", "local"),
      row("third", "", "local"),
    ]);
    expect(ids(sorted)).toEqual(["first", "second", "third"]);
  });

  it("does not reorder the caller's array", () => {
    const list = [
      row("old", "2026-01-01T00:00:00.000Z", "local"),
      row("new", "2026-09-01T00:00:00.000Z", "local"),
    ];
    sortCampaigns(list);
    expect(ids(list)).toEqual(["old", "new"]);
  });
});

describe("campaignSourceBadge", () => {
  it("names the game a game's campaign ships in", () => {
    const origin = {
      gameName: "Splinter Faction",
      archivePath: "/g.sd7",
      folder: "c",
      loose: false,
    };
    expect(campaignSourceBadge({ source: "game", origin })).toBe(
      "From Splinter Faction",
    );
  });

  it("marks a bundled campaign and leaves the player's own alone", () => {
    expect(campaignSourceBadge({ source: "bundled" })).toBe("Bundled");
    expect(campaignSourceBadge({ source: "local" })).toBeNull();
  });
});

/** A listed campaign on these games, one mission each. */
function listed(
  id: string,
  games: string[],
  over: Partial<Campaign> = {},
  source: LoadedCampaign["source"] = "local",
): LoadedCampaign {
  return {
    campaign: {
      ...campaign(games.map((g) => mission(g))),
      id,
      title: id,
      ...over,
    },
    source,
  };
}

/** A game's own campaign, which belongs to the game whatever its missions say. */
function shipped(
  id: string,
  gameName: string,
  games: string[],
): LoadedCampaign {
  return {
    ...listed(id, games, {}, "game"),
    origin: { gameName, archivePath: "/g.sd7", folder: id, loose: false },
  };
}

describe("campaignGame", () => {
  it("gives a game's own campaign to that game", () => {
    expect(campaignGame(shipped("a", "Zero-K v1", ["BAR", "XTA"]))).toBe(
      "Zero-K v1",
    );
  });

  it("gives a campaign to the one game its missions name", () => {
    expect(campaignGame(listed("a", ["BAR", "BAR"]))).toBe("BAR");
  });

  it("counts two versions of one game as one game", () => {
    expect(
      campaignGame(
        listed("a", ["SplinterFaction 0.2.07", "SplinterFaction 0.2.08"]),
      ),
    ).toBe("SplinterFaction 0.2.07");
  });

  it("has no game for a campaign with no missions", () => {
    expect(campaignGame(listed("a", []))).toBeNull();
  });

  it("has no game for a campaign spanning games", () => {
    expect(campaignGame(listed("a", ["BAR", "Zero-K"]))).toBeNull();
  });

  it("has no game while a mission names none", () => {
    expect(campaignGame(listed("a", ["BAR", ""]))).toBeNull();
  });
});

describe("missions that are not Ready (issue #6214)", () => {
  const soon = (gameName: string, mapName = ""): CampaignMission => ({
    ...mission(gameName, mapName),
    release: { status: "soon", players: "locked" },
  });
  const hidden = (gameName: string, mapName = ""): CampaignMission => ({
    ...mission(gameName, mapName),
    release: { status: "draft", players: "hidden" },
  });

  it("makes a campaign with none Ready a draft", () => {
    expect(campaignUnplayableReason(campaign([soon(""), hidden("")]))).toBe(
      "No missions are ready yet",
    );
  });

  it("changes neither the game nor the verdict with a blank one", () => {
    const loaded = listed("a", ["BAR"]);
    loaded.campaign.missions.push(soon(""));
    expect(campaignUnplayableReason(loaded.campaign)).toBeNull();
    expect(campaignGame(loaded)).toBe("BAR");
    expect(campaignGameLabel(loaded.campaign)).toBe("BAR");
  });

  it("takes the games named when none is Ready", () => {
    const loaded = listed("a", []);
    loaded.campaign.missions.push(soon(""), soon("BAR"));
    expect(campaignGame(loaded)).toBe("BAR");
  });

  it("numbers a mission as the player's list does", () => {
    const broken = campaign([mission("BAR"), hidden(""), mission("BAR", "")]);
    expect(campaignUnplayableReason(broken)).toBe("Mission 2 has no map");
  });

  it("never draws a hidden mission's map for the campaign", () => {
    const first = hidden("BAR", "Secret");
    expect(
      campaignFallbackMap(campaign([first, mission("BAR", "Comet")])),
    ).toBe("Comet");
    expect(campaignFallbackMap(campaign([first, soon("BAR", "Tabula")]))).toBe(
      "Tabula",
    );
    expect(campaignFallbackMap(campaign([first]))).toBeNull();
  });
});

describe("groupCampaigns", () => {
  const played = (times: Record<string, string>) =>
    readProgressFile(
      JSON.stringify({
        campaigns: Object.fromEntries(
          Object.entries(times).map(([id, updatedAt]) => [
            id,
            { completedMissionIds: [], updatedAt },
          ]),
        ),
      }),
    );
  const unplayed = played({});
  const shape = (groups: ReturnType<typeof groupCampaigns>) =>
    groups.map((g) => [g.game, g.campaigns.map((l) => l.campaign.id)]);
  const at = (day: number) => `2026-01-0${day}T00:00:00Z`;

  it("orders games by most recent play, then never played, then no game", () => {
    const loaded = [
      listed("none", [], { updatedAt: at(9) }),
      listed("never-new", ["New"], { updatedAt: at(4) }),
      listed("never-old", ["Old"], { updatedAt: at(3) }),
      listed("first", ["A"], { updatedAt: at(2) }),
      listed("second", ["B"], { updatedAt: at(1) }),
    ];
    expect(
      shape(
        groupCampaigns(
          loaded,
          played({ first: at(5), second: at(6), none: at(8) }),
          [],
        ),
      ),
    ).toEqual([
      ["B", ["second"]],
      ["A", ["first"]],
      ["New", ["never-new"]],
      ["Old", ["never-old"]],
      [null, ["none"]],
    ]);
  });

  it("puts two versions of a game and its own campaign in one group", () => {
    const groups = groupCampaigns(
      [
        listed("mine", ["SplinterFaction 0.2.07"]),
        shipped("theirs", "SplinterFaction 0.2.08", []),
      ],
      unplayed,
      [],
    );
    expect(shape(groups)).toEqual([
      ["SplinterFaction 0.2.07", ["mine", "theirs"]],
    ]);
  });

  it("puts a campaign after the one it requires", () => {
    // Newest first is the sort, so `two` would otherwise lead.
    const groups = groupCampaigns(
      [
        listed("one", ["A"], { updatedAt: at(1), lineageId: "lineage-one" }),
        listed("two", ["A"], {
          updatedAt: at(3),
          requires: [{ id: "lineage-one", title: "one" }],
        }),
        listed("other", ["A"], { updatedAt: at(2) }),
      ],
      unplayed,
      [],
    );
    expect(shape(groups)).toEqual([["A", ["other", "one", "two"]]]);
  });

  it("finds a game's campaign by the id in its file", () => {
    const first = shipped("chapter-1", "A", []);
    first.campaign.lineageId = "elsewhere";
    const second = shipped("chapter-2", "A", []);
    second.campaign.requires = [{ id: "chapter-1", title: "" }];
    expect(shape(groupCampaigns([second, first], unplayed, []))).toEqual([
      ["A", ["chapter-1", "chapter-2"]],
    ]);
  });

  it("keeps the sort for campaigns that require each other", () => {
    // `after` requires one of the loop, so it still follows it.
    const loop = (id: string, needs: string, day: number) =>
      listed(id, ["A"], {
        updatedAt: at(day),
        requires: [{ id: needs, title: "" }],
      });
    const groups = groupCampaigns(
      [loop("after", "x", 3), loop("x", "y", 2), loop("y", "x", 1)],
      unplayed,
      [],
    );
    expect(shape(groups)).toEqual([["A", ["x", "after", "y"]]]);
  });

  const scenario = (
    id: string,
    gameName: string,
    origin?: string,
  ): LoadedScenario => ({
    source: origin === undefined ? "local" : "game",
    origin:
      origin === undefined
        ? undefined
        : { gameName: origin, archivePath: "a", folder: "f", loose: false },
    scenario: { id, setup: { gameName } } as LoadedScenario["scenario"],
  });
  const scenarios = (groups: ReturnType<typeof groupCampaigns>) =>
    groups.map((g) => [
      g.game,
      g.campaigns.map((l) => l.campaign.id),
      g.scenarios.map((l) => l.scenario.id),
    ]);

  it("joins scenarios to their game at any version, in the order given", () => {
    const groups = groupCampaigns([listed("mine", ["BAR 1.0"])], unplayed, [
      scenario("newer", "BAR 2.0"),
      scenario("older", "BAR 1.0"),
    ]);
    expect(scenarios(groups)).toEqual([
      ["BAR 1.0", ["mine"], ["newer", "older"]],
    ]);
  });

  it("puts a game's scenario with the game that ships it", () => {
    const groups = groupCampaigns([], unplayed, [
      scenario("theirs", "Zero-K 1", "BAR 2.0"),
      scenario("mine", "BAR 1.0"),
    ]);
    expect(scenarios(groups)).toEqual([["BAR 2.0", [], ["theirs", "mine"]]]);
  });

  it("puts games with only scenarios after the rest, by name, and no game last", () => {
    const groups = groupCampaigns(
      [listed("none", []), listed("played", ["Zero-K"])],
      played({ played: at(5), none: at(8) }),
      [
        scenario("unset", ""),
        scenario("s", "SplinterFaction 0.2"),
        scenario("m", "Metal Factions v2"),
      ],
    );
    expect(scenarios(groups)).toEqual([
      ["Zero-K", ["played"], []],
      ["Metal Factions v2", [], ["m"]],
      ["SplinterFaction 0.2", [], ["s"]],
      [null, ["none"], ["unset"]],
    ]);
  });

  it("orders scenario-only games by their names without versions", () => {
    const groups = groupCampaigns([], unplayed, [
      scenario("b", "Tech $VERSION"),
      scenario("a", "Tech Annihilation 1"),
    ]);
    expect(groups.map((g) => g.game)).toEqual([
      "Tech $VERSION",
      "Tech Annihilation 1",
    ]);
  });

  it("keeps a game with scenarios and no campaigns behind one never played", () => {
    const groups = groupCampaigns([listed("new", ["Zed"])], unplayed, [
      scenario("s", "Alpha"),
    ]);
    expect(groups.map((g) => g.game)).toEqual(["Zed", "Alpha"]);
  });
});

describe("an unreleased mission on another game (issue #6214)", () => {
  const elsewhere: CampaignMission = {
    ...mission("Zero-K"),
    id: "elsewhere",
    release: { status: "draft", players: "hidden" },
  };

  it("leaves the campaign on the game of its Ready missions", () => {
    const c = campaign([mission("BAR"), elsewhere]);
    expect(campaignGame({ campaign: c, source: "local" })).toBe("BAR");
    expect(campaignGameLabel(c)).toBe("BAR");
  });

  it("counts when no mission is Ready", () => {
    const c = campaign([elsewhere]);
    expect(campaignGame({ campaign: c, source: "local" })).toBe("Zero-K");
    expect(campaignGameLabel(c)).toBe("Zero-K");
  });
});
