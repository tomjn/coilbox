import { describe, expect, it } from "vitest";
import {
  manifestToJson,
  parseManifest,
  type ResolvedManifest,
} from "../handmade/manifest";
import { FACTION_COLORS } from "../names";
import { fiveStars } from "./playFixtures.testhelper";
import {
  addFaction,
  canRemoveFaction,
  canUnpickFaction,
  capitalOf,
  type FactionDraft,
  newFactionId,
  nextFactionColor,
  ownerOf,
  placesOf,
  removeFaction,
  setCapital,
  setDifficulty,
  setOwner,
  setPlayerFaction,
  setWarpath,
  setWarpathKind,
  updateFaction,
} from "./playRules";

/** Re-check a manifest as the page's change function would. */
const parsed = (m: ResolvedManifest) => parseManifest(manifestToJson(m));

/** The manifest comes back from the parser and nothing is wrong with it. */
function expectValid(m: ResolvedManifest) {
  const { manifest, errors } = parsed(m);
  expect(errors).toEqual([]);
  expect(manifest).not.toBeNull();
}

const place = (m: ResolvedManifest, id: string) =>
  placesOf(m).find((p) => p.id === id);

const RIVAL: FactionDraft = {
  name: "Rival Crew",
  color: "#ff3524",
  capital: "loc-5",
  playable: true,
};

/** A map with a second faction, owning loc-5 and loc-4. */
function twoFactions(): ResolvedManifest {
  const added = addFaction(fiveStars(), RIVAL);
  return setOwner(added.manifest, "loc-4", added.id);
}

describe("adding a faction", () => {
  it("adds the faction and makes its capital belong to it", () => {
    const { manifest, id } = addFaction(fiveStars(), RIVAL);
    expect(id).toBe("rival-crew");
    expect(manifest.factions.map((f) => f.id)).toEqual(["player", id]);
    expect(manifest.factions[1]).toEqual({
      id,
      name: "Rival Crew",
      color: "#ff3524",
    });
    expect(place(manifest, "loc-5")).toMatchObject({
      owner: id,
      capital: true,
    });
    expectValid(manifest);
  });

  it("takes a capital from the faction that owned it, not as its capital", () => {
    const owned = setOwner(fiveStars(), "loc-5", "player");
    const { manifest } = addFaction(owned, RIVAL);
    expect(capitalOf(manifest, "player")?.id).toBe("loc-1");
    expect(ownerOf(place(manifest, "loc-5") ?? { name: "" })).toBe(
      "rival-crew",
    );
    expectValid(manifest);
  });

  it("leaves another faction's capital alone", () => {
    const { manifest } = addFaction(fiveStars(), {
      ...RIVAL,
      capital: "loc-1",
    });
    expect(capitalOf(manifest, "player")?.id).toBe("loc-1");
    expect(capitalOf(manifest, "rival-crew")).toBeUndefined();
  });

  it("writes the optional keys it was given and no others", () => {
    const { manifest } = addFaction(fiveStars(), {
      ...RIVAL,
      playable: false,
      aggression: 0,
      aiKey: "Lua:Test",
      side: "Core",
    });
    expect(manifest.factions[1]).toEqual({
      id: "rival-crew",
      name: "Rival Crew",
      color: "#ff3524",
      aggression: 0,
      aiKey: "Lua:Test",
      side: "Core",
      playable: false,
    });
    expectValid(manifest);
  });
});

describe("faction ids and colours", () => {
  it("makes the id from the name", () => {
    expect(newFactionId(fiveStars(), "Iron Pact")).toBe("iron-pact");
  });

  it("adds a number to an id that is taken", () => {
    expect(newFactionId(fiveStars(), "Player")).toBe("player-2");
    const m = addFaction(fiveStars(), { ...RIVAL, name: "Player" }).manifest;
    expect(newFactionId(m, "Player")).toBe("player-3");
  });

  it("adds a number to an id that is empty or neutral", () => {
    expect(newFactionId(fiveStars(), "!!!")).toBe("faction-1");
    expect(newFactionId(fiveStars(), "Neutral")).toBe("neutral-2");
  });

  it("starts on the first colour no faction uses", () => {
    const m = fiveStars();
    expect(nextFactionColor(m)).not.toBe(m.factions[0].color);
    expect(FACTION_COLORS).toContain(nextFactionColor(m));
    expect(nextFactionColor(m)).toBe(
      FACTION_COLORS.find((c) => c !== m.factions[0].color.toLowerCase()),
    );
  });

  it("skips a colour another faction has, whatever its case", () => {
    const m = fiveStars();
    const taken = {
      ...m,
      factions: [{ ...m.factions[0], color: FACTION_COLORS[0].toUpperCase() }],
    };
    expect(nextFactionColor(taken)).toBe(FACTION_COLORS[1]);
  });
});

describe("changing a faction", () => {
  it("keeps the id when the name changes", () => {
    const m = updateFaction(twoFactions(), "rival-crew", {
      ...RIVAL,
      name: "Another Name",
    });
    expect(m.factions[1]).toMatchObject({
      id: "rival-crew",
      name: "Another Name",
    });
    expectValid(m);
  });

  it("moves the capital and leaves the old capital's owner alone", () => {
    const m = updateFaction(twoFactions(), "rival-crew", {
      ...RIVAL,
      capital: "loc-4",
    });
    expect(capitalOf(m, "rival-crew")?.id).toBe("loc-4");
    expect(place(m, "loc-5")).toMatchObject({ owner: "rival-crew" });
    expect(place(m, "loc-5")?.capital).toBeUndefined();
    expectValid(m);
  });

  it("clears the keys the form left empty", () => {
    const full = updateFaction(twoFactions(), "rival-crew", {
      ...RIVAL,
      aggression: 0.5,
      aiKey: "Lua:Test",
      side: "Core",
    });
    const m = updateFaction(full, "rival-crew", RIVAL);
    expect(m.factions[1]).toEqual({
      id: "rival-crew",
      name: "Rival Crew",
      color: "#ff3524",
    });
  });

  it("keeps the last faction the player can pick pickable", () => {
    const m = updateFaction(fiveStars(), "player", {
      name: "Player",
      color: "#2f7dff",
      capital: "loc-1",
      playable: false,
    });
    expect(m.factions[0].playable).not.toBe(false);
    expect(canUnpickFaction(fiveStars(), "player")).toBe(false);
  });

  it("lets the player faction be unticked when another can be picked", () => {
    const two = twoFactions();
    expect(canUnpickFaction(two, "player")).toBe(true);
    const m = updateFaction(two, "player", {
      name: "Player",
      color: "#2f7dff",
      capital: "loc-1",
      playable: false,
    });
    expect(m.factions[0].playable).toBe(false);
    expectValid(m);
  });
});

describe("removing a faction", () => {
  it("leaves its locations neutral with no capital", () => {
    const m = removeFaction(twoFactions(), "rival-crew");
    expect(m.factions.map((f) => f.id)).toEqual(["player"]);
    for (const id of ["loc-4", "loc-5"]) {
      const at = place(m, id);
      expect(ownerOf(at ?? { name: "" })).toBe("neutral");
      expect(at?.capital).toBeUndefined();
    }
    expectValid(m);
  });

  it("clears playerFaction when it named the faction", () => {
    const two = twoFactions();
    const picked = setPlayerFaction(two, "rival-crew");
    expect(picked.playerFaction).toBe("rival-crew");
    expect(removeFaction(picked, "rival-crew").playerFaction).toBeUndefined();
    expect(
      removeFaction(setPlayerFaction(two, "player"), "rival-crew"),
    ).toMatchObject({ playerFaction: "player" });
  });

  it("refuses the last faction", () => {
    const m = fiveStars();
    expect(canRemoveFaction(m, "player")).toBe(false);
    expect(removeFaction(m, "player")).toBe(m);
  });

  it("refuses the last faction the player can pick", () => {
    const two = updateFaction(twoFactions(), "rival-crew", {
      ...RIVAL,
      playable: false,
    });
    expect(canRemoveFaction(two, "player")).toBe(false);
    expect(canRemoveFaction(two, "rival-crew")).toBe(true);
    expect(removeFaction(two, "player")).toBe(two);
  });
});

describe("owners and capitals", () => {
  it("changes an owner", () => {
    const m = setOwner(twoFactions(), "loc-3", "rival-crew");
    expect(place(m, "loc-3")?.owner).toBe("rival-crew");
    expectValid(m);
  });

  it("makes a location neutral", () => {
    const m = setOwner(twoFactions(), "loc-4", undefined);
    expect(ownerOf(place(m, "loc-4") ?? { name: "" })).toBe("neutral");
    expectValid(m);
  });

  it("does not change the owner of a capital", () => {
    const two = twoFactions();
    expect(setOwner(two, "loc-5", "player")).toBe(two);
    expect(setOwner(two, "loc-5", undefined)).toBe(two);
  });

  it("does not give a location to a faction the map lacks", () => {
    const m = fiveStars();
    expect(setOwner(m, "loc-2", "ghost")).toBe(m);
  });

  it("moves the capital to another location the faction owns", () => {
    const m = setCapital(twoFactions(), "loc-4");
    expect(capitalOf(m, "rival-crew")?.id).toBe("loc-4");
    expect(place(m, "loc-5")?.capital).toBeUndefined();
    expect(place(m, "loc-5")?.owner).toBe("rival-crew");
    expectValid(m);
  });

  it("does not make a neutral location a capital", () => {
    const m = fiveStars();
    expect(setCapital(m, "loc-2")).toBe(m);
  });
});

describe("difficulty", () => {
  it("sets a difficulty from 1 to 5", () => {
    expect(
      place(setDifficulty(fiveStars(), "loc-2", 4), "loc-2"),
    ).toMatchObject({ difficulty: 4 });
    expectValid(setDifficulty(fiveStars(), "loc-2", 5));
  });

  it("refuses a difficulty outside the range", () => {
    const m = fiveStars();
    expect(setDifficulty(m, "loc-2", 0)).toBe(m);
    expect(setDifficulty(m, "loc-2", 6)).toBe(m);
    expect(setDifficulty(m, "loc-2", 2.5)).toBe(m);
  });
});

describe("the Warpath start and goal", () => {
  it("writes both ends", () => {
    const m = setWarpath(fiveStars(), "loc-1", "loc-5");
    expect(m.warpath).toEqual({ start: "loc-1", goal: "loc-5" });
    expectValid(m);
    expect(JSON.parse(manifestToJson(m)).warpath).toEqual({
      start: "loc-1",
      goal: "loc-5",
    });
  });

  it("removes warpath when either end is cleared", () => {
    const both = setWarpath(fiveStars(), "loc-1", "loc-5");
    for (const m of [
      setWarpath(both, undefined, "loc-5"),
      setWarpath(both, "loc-1", undefined),
      setWarpath(both, undefined, undefined),
    ]) {
      expect(m.warpath).toBeUndefined();
      expect("warpath" in m).toBe(false);
      expect(JSON.parse(manifestToJson(m))).not.toHaveProperty("warpath");
      expectValid(m);
    }
  });

  it("never writes one end, the same location twice or an unknown one", () => {
    for (const [start, goal] of [
      ["loc-1", undefined],
      [undefined, "loc-5"],
      ["loc-2", "loc-2"],
      ["loc-1", "nowhere"],
    ] as const) {
      const m = setWarpath(fiveStars(), start, goal);
      expect(m.warpath).toBeUndefined();
      expectValid(m);
    }
  });

  it("clears the kind of a location that becomes an end", () => {
    const kinded = setWarpathKind(
      setWarpathKind(fiveStars(), "loc-2", "shop"),
      "loc-3",
      "elite",
    );
    const m = setWarpath(kinded, "loc-2", "loc-3");
    expect(place(m, "loc-2")?.warpath).toBeUndefined();
    expect(place(m, "loc-3")?.warpath).toBeUndefined();
    expectValid(m);
  });

  it("does not set a kind on an end", () => {
    const ends = setWarpath(fiveStars(), "loc-1", "loc-5");
    expect(setWarpathKind(ends, "loc-1", "shop")).toBe(ends);
    expect(setWarpathKind(ends, "loc-5", "shop")).toBe(ends);
  });

  it("sets and clears a kind on any other location", () => {
    const ends = setWarpath(fiveStars(), "loc-1", "loc-5");
    const kinded = setWarpathKind(ends, "loc-3", "reward");
    expect(place(kinded, "loc-3")?.warpath).toEqual({ kind: "reward" });
    expectValid(kinded);
    const cleared = setWarpathKind(kinded, "loc-3", undefined);
    expect(place(cleared, "loc-3")).not.toHaveProperty("warpath");
    expectValid(cleared);
  });
});

describe("player faction", () => {
  it("sets and clears the default faction", () => {
    const two = twoFactions();
    const picked = setPlayerFaction(two, "rival-crew");
    expect(picked.playerFaction).toBe("rival-crew");
    expectValid(picked);
    const cleared = setPlayerFaction(picked, undefined);
    expect("playerFaction" in cleared).toBe(false);
    expectValid(cleared);
  });

  it("only names a faction the player can pick", () => {
    const two = updateFaction(twoFactions(), "rival-crew", {
      ...RIVAL,
      playable: false,
    });
    expect(setPlayerFaction(two, "rival-crew")).toBe(two);
    expect(setPlayerFaction(two, "ghost")).toBe(two);
  });
});

describe("what the edits leave alone", () => {
  it("keeps every location's battle, scenario and blurb through every edit", () => {
    const edits: ((m: ResolvedManifest) => ResolvedManifest)[] = [
      (m) => addFaction(m, { ...RIVAL, capital: "loc-2" }).manifest,
      (m) => addFaction(m, { ...RIVAL, capital: "loc-3" }).manifest,
      (m) => setOwner(m, "loc-2", "player"),
      (m) => setOwner(m, "loc-3", undefined),
      (m) => setDifficulty(m, "loc-2", 3),
      (m) => setWarpathKind(m, "loc-3", "event"),
      (m) => setWarpath(m, "loc-2", "loc-3"),
      (m) => setCapital(setOwner(m, "loc-2", "player"), "loc-2"),
      (m) =>
        updateFaction(
          addFaction(m, { ...RIVAL, capital: "loc-2" }).manifest,
          "rival-crew",
          { ...RIVAL, capital: "loc-3" },
        ),
      (m) =>
        removeFaction(
          addFaction(m, { ...RIVAL, capital: "loc-2" }).manifest,
          "rival-crew",
        ),
    ];
    const before = fiveStars();
    for (const edit of edits) {
      const after = edit(before);
      expectValid(after);
      for (const id of ["loc-1", "loc-2", "loc-3"]) {
        const was = place(before, id);
        const now = place(after, id);
        expect(now?.battle).toEqual(was?.battle);
        expect(now?.scenario).toEqual(was?.scenario);
        expect(now?.blurb).toEqual(was?.blurb);
      }
    }
  });

  it("works on a painted province as on a point", () => {
    const m: ResolvedManifest = {
      ...fiveStars(),
      provinces: [
        {
          id: "north",
          name: "North",
          color: "#ff0000",
          blurb: "Cold.",
        },
      ],
    };
    const { manifest } = addFaction(m, { ...RIVAL, capital: "north" });
    expect(manifest.provinces[0]).toMatchObject({
      owner: "rival-crew",
      capital: true,
      blurb: "Cold.",
      color: "#ff0000",
    });
    expect(manifest.provinces[0]).not.toHaveProperty("pos");
  });
});
