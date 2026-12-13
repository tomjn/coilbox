import { describe, expect, it, vi } from "vitest";
import { isBlackHex } from "@/lib/teamColor";
import type { BattleConfig } from "./bindings";
import {
  aiByline,
  aiName,
  aiPatch,
  applyRestrictions,
  effectiveTeams,
  initialParticipants,
  latestAiVersions,
  makeAiParticipant,
  nameNumberedAis,
  PALETTE,
  type Participant,
  RANDOM_SIDE,
  resolveRandomSides,
  rgbToHex,
  sanitizeColors,
  setAiBonus,
  setAllAiBonus,
  setParticipantTeam,
  showsFactionColumn,
  toBattleConfig,
  uniqueParticipantIds,
} from "./participants";

describe("showsFactionColumn", () => {
  it("shows the column when there is a choice to make", () => {
    expect(showsFactionColumn([{ name: "Arm" }, { name: "Core" }])).toBe(true);
  });

  it("hides it for a game with one faction, which Zero-K is", () => {
    expect(showsFactionColumn([{ name: "Zero-K" }])).toBe(false);
  });

  it("hides it when the game is not installed and its sides are unknown", () => {
    expect(showsFactionColumn([])).toBe(false);
  });
});

const you = (color: Participant["color"]): Participant => ({
  id: "you",
  kind: "you",
  name: "You",
  side: "",
  color,
  allyTeam: 0,
  spectator: false,
});

const ai = (id: string, color: Participant["color"]): Participant => ({
  id,
  kind: "ai",
  name: id,
  side: "",
  color,
  allyTeam: 1,
  spectator: false,
});

describe("makeAiParticipant colours", () => {
  it("gives each added AI a distinct, non-black colour as participants accumulate", () => {
    let ps = initialParticipants();
    const seen = new Set(ps.map((p) => rgbToHex(p.color)));
    for (let i = 0; i < 8; i++) {
      const next = makeAiParticipant(ps);
      const hex = rgbToHex(next.color);
      expect(isBlackHex(hex)).toBe(false);
      expect(seen.has(hex)).toBe(false);
      seen.add(hex);
      ps = [...ps, next];
    }
  });
});

describe("makeAiParticipant default side", () => {
  it("defaults a newly added AI to Random", () => {
    const p = makeAiParticipant(initialParticipants());
    expect(p.side).toBe(RANDOM_SIDE);
  });

  it("honours an explicit side when given one", () => {
    const p = makeAiParticipant(initialParticipants(), "Armada");
    expect(p.side).toBe("Armada");
  });
});

describe("AI names", () => {
  const barb = { kind: "native" as const, shortName: "BARb" };
  const simple = { kind: "lua" as const, shortName: "Simple AI" };
  const named = (id: string, name: string, a?: Participant["ai"]) => ({
    ...ai(id, [0, 0, 1]),
    name,
    ai: a,
  });

  it("names a new bot after its AI, numbering repeats", () => {
    let ps = [you([1, 0, 0])];
    for (let i = 0; i < 3; i++) ps = [...ps, makeAiParticipant(ps, "", barb)];
    expect(ps.slice(1).map((p) => p.name)).toEqual([
      "BARb",
      "BARb 2",
      "BARb 3",
    ]);
  });

  it("keeps the spaces in the AI's short name", () => {
    expect(aiName(simple, [])).toBe("Simple AI");
  });

  it("gives a bot with no AI yet the lowest free number, not a count", () => {
    const ps = [you([1, 0, 0]), named("b", "AI 2"), named("c", "AI 3")];
    expect(makeAiParticipant(ps).name).toBe("AI 1");
    expect(makeAiParticipant([...ps, named("d", "AI 1")]).name).toBe("AI 4");
  });

  it("renames a bot after the AI it is switched to", () => {
    const p = named("b", "BARb", barb);
    expect(aiPatch(p, simple, [p]).name).toBe("Simple AI");
  });

  it("keeps a name that came from a preset when the AI changes", () => {
    const p = named("b", "Raptor Queen", barb);
    expect(aiPatch(p, simple, [p]).name).toBe("Raptor Queen");
  });

  it("does not take a name another bot already has", () => {
    const ps = [named("a", "Simple AI", simple), named("b", "BARb 2", barb)];
    expect(aiPatch(ps[1], simple, ps).name).toBe("Simple AI 2");
  });

  it("renames a bot numbered as a multiplayer room numbers them", () => {
    const p = named("b", "BARb1", barb);
    expect(aiPatch(p, simple, [p]).name).toBe("Simple AI");
  });

  it("renames numbered bots that have an AI, each to a free name", () => {
    const ps = [
      you([1, 0, 0]),
      named("a", "AI 1", barb),
      named("b", "AI 2", barb),
      named("c", "AI 3"),
    ];
    expect(nameNumberedAis(ps).map((p) => p.name)).toEqual([
      "You",
      "BARb",
      "BARb 2",
      "AI 3",
    ]);
  });

  it("returns the same roster when no bot needs a new name", () => {
    const ps = [you([1, 0, 0]), named("a", "BARb", barb)];
    expect(nameNumberedAis(ps)).toBe(ps);
  });
});

describe("resolveRandomSides", () => {
  const sides = [{ name: "Armada" }, { name: "Cortex" }, { name: "Legion" }];
  const randomAi = (id: string): Participant => ({
    ...ai(id, PALETTE[1]),
    side: RANDOM_SIDE,
  });

  it("resolves a Random row to a concrete side via the injected roll", () => {
    // roll 0.5 * 3 = 1.5 -> floor 1 -> the second side.
    const out = resolveRandomSides([randomAi("a")], sides, () => 0.5);
    expect(out[0].side).toBe("Cortex");
  });

  it("rolls each Random AI independently", () => {
    const rolls = [0, 0.99]; // -> Armada, then Legion
    let i = 0;
    const out = resolveRandomSides(
      [randomAi("a"), randomAi("b")],
      sides,
      () => rolls[i++],
    );
    expect(out.map((p) => p.side)).toEqual(["Armada", "Legion"]);
  });

  it("resolves to the only side when the game has a single side", () => {
    const out = resolveRandomSides(
      [randomAi("a")],
      [{ name: "Solo" }],
      () => 0.9,
    );
    expect(out[0].side).toBe("Solo");
  });

  it("falls back to engine default when the sides list is empty", () => {
    const out = resolveRandomSides([randomAi("a")], []);
    expect(out[0].side).toBe("");
  });

  it("hands a Random row to the game's own Random side for the game to roll", () => {
    const out = resolveRandomSides(
      [randomAi("a")],
      [...sides, { name: "Random" }],
      () => 0,
    );
    expect(out[0].side).toBe("Random");
  });

  it("clamps a roll of exactly 1 to the last side", () => {
    const out = resolveRandomSides([randomAi("a")], sides, () => 1);
    expect(out[0].side).toBe("Legion");
  });

  it("leaves concrete and engine-default rows untouched, returning the same reference", () => {
    const ps = [you(PALETTE[0]), { ...ai("a", PALETTE[1]), side: "Armada" }];
    expect(resolveRandomSides(ps, sides)).toBe(ps);
  });
});

describe("sanitizeColors", () => {
  it("heals a black 'you' row by seeding from the remembered colour", () => {
    const ps = [you([0, 0, 0]), ai("AI 1", PALETTE[1])];
    const out = sanitizeColors(ps, "#ff0000");
    expect(rgbToHex(out[0].color)).toBe("#ff0000");
  });

  it("picks a non-black colour for 'you' when there is no remembered colour", () => {
    const ps = [you([0, 0, 0]), ai("AI 1", PALETTE[1])];
    const out = sanitizeColors(ps, "");
    expect(isBlackHex(rgbToHex(out[0].color))).toBe(false);
  });

  it("keeps a valid 'you' colour and only heals black opponents", () => {
    const green = PALETTE[2];
    const ps = [you(green), ai("AI 1", [0, 0, 0])];
    const out = sanitizeColors(ps, "#ff0000");
    expect(rgbToHex(out[0].color)).toBe(rgbToHex(green)); // untouched
    expect(isBlackHex(rgbToHex(out[1].color))).toBe(false); // healed
  });

  it("returns the same array reference when nothing needs healing", () => {
    const ps = initialParticipants();
    expect(sanitizeColors(ps, "")).toBe(ps);
  });
});

describe("toBattleConfig AI blocks", () => {
  const base = {
    mapName: "All That Glitters v2.2.3",
    gameType: "SplinterFaction 0.1.75",
    startPosType: 0,
    modOptions: {},
  };

  const withAi = (kind: "native" | "lua", shortName: string) =>
    toBattleConfig({
      ...base,
      participants: [
        you(PALETTE[0]),
        {
          ...ai("bot1", PALETTE[1]),
          ai: { kind, shortName, name: shortName },
        },
      ],
    });

  it("emits a game Lua AI as an [AI] block the engine parses, not a team key", () => {
    const cfg = withAi("lua", "SimpleAI");
    // The engine only reads [GAME]\AIn sections; a `LuaAI` team key is ignored,
    // leaving the team with no controller at all.
    expect(cfg.ais).toEqual([
      {
        name: "bot1",
        shortName: "SimpleAI",
        version: "<game>",
        team: 1,
        host: 0,
      },
    ]);
  });

  it("emits a native AI as an [AI] block with no version", () => {
    const cfg = withAi("native", "NullAI");
    expect(cfg.ais).toEqual([
      {
        name: "bot1",
        shortName: "NullAI",
        version: undefined,
        team: 1,
        host: 0,
      },
    ]);
  });
});

describe("toBattleConfig compatibility mode", () => {
  const build = (compatBase?: string) =>
    toBattleConfig({
      participants: [you(PALETTE[0]), ai("bot1", PALETTE[1])],
      mapName: "BlockFort v1",
      gameType: "XTA 9.65 (compat 2)",
      startPosType: 0,
      modOptions: {},
      compatBase,
    });

  it("tells the mutator which game it wraps", () => {
    expect(build("XTA 9.65").modOptions).toEqual({
      coilbox_compat_base: "XTA 9.65",
    });
  });

  it("writes no mod option when compatibility mode is off", () => {
    expect(build().modOptions).toBeUndefined();
  });
});

describe("toBattleConfig options", () => {
  const build = (
    modOptions: Record<string, string>,
    mapOptions?: Record<string, string>,
  ) =>
    toBattleConfig({
      participants: [you(PALETTE[0]), ai("bot1", PALETTE[1])],
      mapName: "BlockFort v1",
      gameType: "SplinterFaction 0.1.75",
      startPosType: 0,
      modOptions,
      mapOptions,
    });

  it("writes what the setup holds and nothing else", () => {
    const config = build({ maxunits: "6000" }, { fog: "0" });
    expect(config.modOptions).toEqual({ maxunits: "6000" });
    expect(config.mapOptions).toEqual({ fog: "0" });
  });

  it("omits both blocks when the setup changed nothing", () => {
    const config = build({});
    expect(config.modOptions).toBeUndefined();
    expect(config.mapOptions).toBeUndefined();
  });
});

describe("effectiveTeams", () => {
  it("defaults to row order when no slots are chosen", () => {
    const ps = [you(PALETTE[0]), ai("a", PALETTE[1]), ai("b", PALETTE[2])];
    const { teamIndexById, leaderIdByTeam } = effectiveTeams(ps);
    expect(teamIndexById.get("you")).toBe(0);
    expect(teamIndexById.get("a")).toBe(1);
    expect(teamIndexById.get("b")).toBe(2);
    expect(leaderIdByTeam).toEqual(["you", "a", "b"]);
  });

  it("honours an explicit permutation", () => {
    const ps = [
      { ...you(PALETTE[0]), team: 1 },
      { ...ai("a", PALETTE[1]), team: 0 },
    ];
    const { teamIndexById } = effectiveTeams(ps);
    expect(teamIndexById.get("you")).toBe(1);
    expect(teamIndexById.get("a")).toBe(0);
  });

  it("groups rows sharing a slot into one team led by the first row", () => {
    const ps = [
      { ...you(PALETTE[0]), team: 0 },
      { ...ai("a", PALETTE[1]), team: 0 },
      { ...ai("b", PALETTE[2]), team: 1 },
    ];
    const { teamIndexById, leaderIdByTeam } = effectiveTeams(ps);
    expect(teamIndexById.get("you")).toBe(0);
    expect(teamIndexById.get("a")).toBe(0);
    expect(teamIndexById.get("b")).toBe(1);
    expect(leaderIdByTeam).toEqual(["you", "b"]);
  });

  it("compacts gaps so indices stay contiguous (1,1,3 -> 0,0,1)", () => {
    const ps = [
      { ...you(PALETTE[0]), team: 1 },
      { ...ai("a", PALETTE[1]), team: 1 },
      { ...ai("b", PALETTE[2]), team: 3 },
    ];
    const { teamIndexById, leaderIdByTeam } = effectiveTeams(ps);
    expect(teamIndexById.get("you")).toBe(0);
    expect(teamIndexById.get("a")).toBe(0);
    expect(teamIndexById.get("b")).toBe(1);
    expect(leaderIdByTeam).toHaveLength(2);
  });

  it("heals invalid slot values back to a per-row slot", () => {
    const ps = [
      { ...you(PALETTE[0]), team: -2 },
      { ...ai("a", PALETTE[1]), team: 1.5 },
    ];
    const { teamIndexById } = effectiveTeams(ps);
    expect(teamIndexById.get("you")).toBe(0);
    expect(teamIndexById.get("a")).toBe(1);
  });

  it("excludes a spectating 'you' row", () => {
    const ps = [{ ...you(PALETTE[0]), spectator: true }, ai("a", PALETTE[1])];
    const { teamIndexById, leaderIdByTeam } = effectiveTeams(ps);
    expect(teamIndexById.has("you")).toBe(false);
    expect(teamIndexById.get("a")).toBe(0);
    expect(leaderIdByTeam).toEqual(["a"]);
  });
});

describe("setParticipantTeam", () => {
  it("assigns the picked slot and materialises effective slots on other rows", () => {
    const ps = [you(PALETTE[0]), ai("a", PALETTE[1])];
    const out = setParticipantTeam(ps, "you", 1);
    expect(out.find((p) => p.id === "you")?.team).toBe(1);
    expect(out.find((p) => p.id === "a")?.team).toBe(1); // shares slot 1 now
  });

  it("lets two rows share a slot after prior explicit assignment", () => {
    let ps = [you(PALETTE[0]), ai("a", PALETTE[1]), ai("b", PALETTE[2])];
    ps = setParticipantTeam(ps, "a", 0); // a joins you on team 0
    const { teamIndexById } = effectiveTeams(ps);
    expect(teamIndexById.get("you")).toBe(0);
    expect(teamIndexById.get("a")).toBe(0);
    expect(teamIndexById.get("b")).toBe(1);
  });

  it("anchors against displayed (compacted) numbers, not stale slot values", () => {
    // Stale draft: slots 4 and 7 display as teams 1 and 2. Moving "you" to
    // displayed team 2 (slot 1) must join a's team, not land somewhere new.
    const ps = [
      { ...you(PALETTE[0]), team: 4 },
      { ...ai("a", PALETTE[1]), team: 7 },
    ];
    const out = setParticipantTeam(ps, "you", 1);
    const { teamIndexById, leaderIdByTeam } = effectiveTeams(out);
    expect(teamIndexById.get("you")).toBe(0);
    expect(teamIndexById.get("a")).toBe(0);
    expect(leaderIdByTeam).toHaveLength(1); // one shared team
  });
});

describe("toBattleConfig team slots", () => {
  const base = {
    mapName: "m",
    gameType: "g",
    startPosType: 0,
    modOptions: {},
  };

  it("emits teams in effective slot order with players and AIs following", () => {
    const cfg = toBattleConfig({
      ...base,
      participants: [
        { ...you(PALETTE[0]), team: 1 },
        {
          ...ai("a", PALETTE[1]),
          ai: { kind: "native", shortName: "X" },
          team: 0,
        },
      ],
    });
    expect(cfg.teams).toHaveLength(2);
    // Team 0 is the AI's (slot 0), team 1 is yours (slot 1).
    expect(rgbToHex(cfg.teams[0].rgbColor)).toBe(rgbToHex(PALETTE[1]));
    expect(rgbToHex(cfg.teams[1].rgbColor)).toBe(rgbToHex(PALETTE[0]));
    expect(cfg.players[0].team).toBe(1);
    expect(cfg.ais[0].team).toBe(0);
  });

  it("emits one shared team with the leader's attributes", () => {
    const cfg = toBattleConfig({
      ...base,
      participants: [
        { ...you(PALETTE[0]), handicap: 10, team: 0 },
        {
          ...ai("a", PALETTE[1]),
          ai: { kind: "native", shortName: "X" },
          allyTeam: 5,
          team: 0,
        },
        {
          ...ai("b", PALETTE[2]),
          ai: { kind: "native", shortName: "X" },
          team: 1,
        },
      ],
    });
    expect(cfg.teams).toHaveLength(2);
    // The shared team takes the leader's ("you") colour, ally and handicap;
    // the sharer's divergent allyTeam value is ignored.
    expect(rgbToHex(cfg.teams[0].rgbColor)).toBe(rgbToHex(PALETTE[0]));
    expect(cfg.teams[0].allyTeam).toBe(0);
    expect(cfg.teams[0].advantage).toBeCloseTo(0.1, 5);
    expect(cfg.players[0].team).toBe(0);
    expect(cfg.ais.map((a) => a.team)).toEqual([0, 1]);
    // Ally teams remap from leaders only: allys 0 (you) and 1 (b).
    expect(cfg.allyTeams).toHaveLength(2);
  });

  it("keeps row-order teams for participants without slots (legacy drafts)", () => {
    const cfg = toBattleConfig({
      ...base,
      participants: [you(PALETTE[0]), ai("a", PALETTE[1])],
    });
    expect(cfg.players[0].team).toBe(0);
    expect(cfg.teams).toHaveLength(2);
  });
});

describe("toBattleConfig start boxes", () => {
  const base = {
    mapName: "m",
    gameType: "g",
    modOptions: {},
  };
  // A roster on allies 0 and 3, so the remap to a contiguous 0..1 range is not
  // the identity and a box keyed by the wrong number would be visible.
  const roster = [
    { ...you(PALETTE[0]), allyTeam: 0 },
    { ...ai("a", PALETTE[1]), allyTeam: 3 },
  ];

  it("writes each ally's box as script fractions under choose-in-game", () => {
    const cfg = toBattleConfig({
      ...base,
      startPosType: 2,
      participants: roster,
      startRects: {
        "0": { left: 0, top: 0, right: 60, bottom: 200 },
        "3": { left: 140, top: 0, right: 200, bottom: 200 },
      },
    });
    // [top, left, bottom, right] on 0..1, from the editor's 0..200 grid.
    expect(cfg.allyTeams[0].startRect).toEqual([0, 0, 1, 0.3]);
    expect(cfg.allyTeams[1].startRect).toEqual([0, 0.7, 1, 1]);
  });

  it("leaves an ally with no box unrestricted", () => {
    const cfg = toBattleConfig({
      ...base,
      startPosType: 2,
      participants: roster,
      startRects: { "0": { left: 0, top: 0, right: 60, bottom: 200 } },
    });
    expect(cfg.allyTeams[0].startRect).toEqual([0, 0, 1, 0.3]);
    expect(cfg.allyTeams[1].startRect).toBeUndefined();
  });

  it("ignores boxes under a start-position mode that does not use them", () => {
    for (const startPosType of [0, 1]) {
      const cfg = toBattleConfig({
        ...base,
        startPosType,
        participants: roster,
        startRects: { "0": { left: 0, top: 0, right: 60, bottom: 200 } },
      });
      expect(cfg.allyTeams.every((a) => a.startRect === undefined)).toBe(true);
    }
  });
});

describe("applyRestrictions", () => {
  const cfg = (): BattleConfig =>
    toBattleConfig({
      participants: [you(PALETTE[0]), ai("a", PALETTE[1])],
      mapName: "m",
      gameType: "g",
      startPosType: 0,
      modOptions: {},
    });

  it("adds advantage and income onto the player team (team 0)", () => {
    const out = applyRestrictions(cfg(), {
      advantage: 0.1,
      incomeMultiplier: 0.2,
    });
    expect(out.teams[0].advantage).toBeCloseTo(0.1, 5);
    expect(out.teams[0].incomeMultiplier).toBeCloseTo(1.2, 5);
  });

  it("leaves the config untouched when there are no restrictions", () => {
    const out = applyRestrictions(cfg(), undefined);
    expect(out.teams[0].advantage).toBeUndefined();
    expect(out.teams[0].incomeMultiplier).toBeUndefined();
  });

  it("is a no-op on a team-less config", () => {
    const empty = { ...cfg(), teams: [] };
    expect(() => applyRestrictions(empty, { advantage: 0.5 })).not.toThrow();
  });

  it("targets the player's team when 'you' is not team 0", () => {
    const permuted = toBattleConfig({
      participants: [
        { ...you(PALETTE[0]), team: 1 },
        { ...ai("a", PALETTE[1]), team: 0 },
      ],
      mapName: "m",
      gameType: "g",
      startPosType: 0,
      modOptions: {},
    });
    const out = applyRestrictions(permuted, { advantage: 0.1 });
    expect(out.teams[1].advantage).toBeCloseTo(0.1, 5); // yours
    expect(out.teams[0].advantage).toBeUndefined(); // the AI's
  });
});

describe("latestAiVersions", () => {
  const native = (shortName: string, version?: string) => ({
    kind: "native",
    shortName,
    version,
  });

  it("keeps the version the engine would run, in the place the AI first appeared", () => {
    expect(
      latestAiVersions([
        native("ZKGBAI", "0.5.1"),
        native("NullAI", "0.1"),
        native("ZKGBAI", "0.5.3"),
        native("ZKGBAI", "0.5.2"),
      ]),
    ).toEqual([native("ZKGBAI", "0.5.3"), native("NullAI", "0.1")]);
  });

  it("orders each part of a version as text, as the engine does", () => {
    expect(
      latestAiVersions([native("ZKGBAI", "0.5.10"), native("ZKGBAI", "0.5.9")]),
    ).toEqual([native("ZKGBAI", "0.5.9")]);
  });

  it("collapses the same version installed in two data folders", () => {
    expect(
      latestAiVersions([native("ZKGBAI", "0.5.3"), native("ZKGBAI", "0.5.3")]),
    ).toEqual([native("ZKGBAI", "0.5.3")]);
  });

  it("leaves a game's Lua AI alone when it shares a native AI's name", () => {
    const lua = { kind: "lua", shortName: "SimpleAI" };
    expect(latestAiVersions([native("SimpleAI", "1"), lua])).toEqual([
      native("SimpleAI", "1"),
      lua,
    ]);
  });
});

describe("aiByline", () => {
  it("joins a v-prefixed numeric version and description", () => {
    expect(aiByline({ version: "1.2", description: "Balanced macro AI" })).toBe(
      "v1.2 · Balanced macro AI",
    );
  });

  it("shows the description alone when there is no version", () => {
    expect(aiByline({ description: "Rushes early" })).toBe("Rushes early");
  });

  it("shows a version alone, v-prefixed only when numeric", () => {
    expect(aiByline({ version: "1.0" })).toBe("v1.0");
    expect(aiByline({ version: "stable" })).toBe("stable");
  });

  it("returns undefined when neither field is present or usable", () => {
    expect(aiByline({})).toBeUndefined();
    expect(aiByline({ version: "  ", description: "" })).toBeUndefined();
  });
});

describe("AI bonus", () => {
  const roster = (): Participant[] => [
    you(PALETTE[0]),
    ai("a", PALETTE[1]),
    ai("b", PALETTE[2]),
  ];

  it("sets one AI's bonus and leaves every other row alone", () => {
    const next = setAiBonus(roster(), "a", 40);
    expect(next.map((p) => p.handicap)).toEqual([undefined, 40, undefined]);
  });

  it("never gives the human a bonus", () => {
    expect(setAiBonus(roster(), "you", 40)[0].handicap).toBeUndefined();
    expect(setAllAiBonus(roster(), 40)[0].handicap).toBeUndefined();
  });

  it("sets the same bonus on every AI at once", () => {
    const next = setAllAiBonus(roster(), 25);
    expect(next.map((p) => p.handicap)).toEqual([undefined, 25, 25]);
  });

  it("treats 0 as not set, so the field is cleared rather than stored", () => {
    const boosted = setAllAiBonus(roster(), 25);
    const cleared = setAiBonus(boosted, "a", 0);
    expect(cleared[1].handicap).toBeUndefined();
    expect("handicap" in cleared[1] && cleared[1].handicap === 0).toBe(false);
    expect(setAllAiBonus(boosted, 0).map((p) => p.handicap)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("keeps a bonus in 0 to 100 whole percent", () => {
    expect(setAiBonus(roster(), "a", 250)[1].handicap).toBe(100);
    expect(setAiBonus(roster(), "a", -5)[1].handicap).toBeUndefined();
    expect(setAiBonus(roster(), "a", 12.6)[1].handicap).toBe(13);
  });

  describe("what reaches the start script input", () => {
    const base = {
      mapName: "All That Glitters v2.2.3",
      gameType: "SplinterFaction 0.1.75",
      startPosType: 0,
      modOptions: {},
    };
    const aiRef = { kind: "native" as const, shortName: "X" };
    const teamOf = (participants: Participant[]) =>
      toBattleConfig({ ...base, participants }).teams[1];

    it("writes the bonus as a fraction in the AI's team advantage", () => {
      const team = teamOf([
        you(PALETTE[0]),
        { ...ai("a", PALETTE[1]), ai: aiRef, handicap: 40 },
      ]);
      expect(team.advantage).toBeCloseTo(0.4, 5);
    });

    it("writes no advantage for an AI with no bonus", () => {
      const team = teamOf([
        you(PALETTE[0]),
        { ...ai("a", PALETTE[1]), ai: aiRef },
      ]);
      expect("advantage" in team).toBe(false);
    });

    it("writes no advantage once a bonus is set back to 0", () => {
      const set = setAiBonus(
        [you(PALETTE[0]), { ...ai("a", PALETTE[1]), ai: aiRef }],
        "a",
        40,
      );
      const team = teamOf(setAiBonus(set, "a", 0));
      expect("advantage" in team).toBe(false);
    });
  });
});

describe("participant ids", () => {
  const restored: Participant[] = [
    you(PALETTE[0]),
    ai("p1", PALETTE[1]),
    ai("p2", PALETTE[2]),
    ai("p3", PALETTE[3]),
  ];

  it("gives an AI added after a restart an id no restored row has", async () => {
    // A fresh module graph is what a restart is: whatever the id source
    // remembered is gone, and the saved draft still holds the ids it issued.
    vi.resetModules();
    await import("./drafts");
    const fresh = await import("./participants");
    let ps = restored;
    for (let i = 0; i < 4; i++) {
      const next = fresh.makeAiParticipant(ps);
      expect(ps.map((p) => p.id)).not.toContain(next.id);
      ps = [...ps, next];
    }
  });

  it("starts a new setup with two different ids", () => {
    const [a, b] = initialParticipants();
    expect(a.id).not.toBe(b.id);
  });

  it("leaves a roster with no repeated id alone", () => {
    expect(uniqueParticipantIds(restored)).toBe(restored);
  });

  it("gives a row that repeats an id a new one and keeps the first", () => {
    const broken = [...restored, ai("p2", PALETTE[4]), ai("p2", PALETTE[5])];
    const healed = uniqueParticipantIds(broken);
    expect(new Set(healed.map((p) => p.id)).size).toBe(broken.length);
    expect(healed.slice(0, 4)).toEqual(restored);
    // Only the id moves: the row is still the one the player set up.
    expect(healed[4]).toEqual({ ...broken[4], id: healed[4].id });
  });
});

describe("a name the player typed", () => {
  const simple = { kind: "lua" as const, shortName: "Simple AI" };
  const typed = {
    ...makeAiParticipant([], "", { kind: "native", shortName: "BARb" }),
    name: "BARb 7",
    namedByPlayer: true,
  };

  it("is kept when the bot's AI changes, even shaped like an AI name", () => {
    expect(aiPatch(typed, simple, [typed]).name).toBe("BARb 7");
  });

  it("is not renamed after its AI when shaped like a numbered name", () => {
    const numbered = [{ ...typed, name: "AI 1" }];
    expect(nameNumberedAis(numbered)).toBe(numbered);
  });
});
