import { describe, expect, it } from "vitest";
import { generateGalaxy } from "./generate";
import type { ConquestState, GalaxyDoc } from "./model";
import { newConquestState } from "./model";
import { advanceAfterBattle, advanceTurn, attackableNodes } from "./rules";
import { unrestOf } from "./unrest";

type Fought = Pick<
  ConquestState,
  "turn" | "incursions" | "history" | "lastRound"
>;

const quiet: Fought = { turn: 10, incursions: [], history: [] };

const battle = (nodeId: string, turn: number) =>
  ({ nodeId, turn, mode: "attack", outcome: "victory" }) as const;

const shown = (state: Partial<Fought>) =>
  Object.fromEntries(unrestOf({ ...quiet, ...state }));

describe("unrestOf", () => {
  it("shows nothing on a quiet map", () => {
    expect(shown({})).toEqual({});
  });

  it("burns every location with a live incursion", () => {
    expect(
      shown({
        incursions: [
          { nodeId: "a", factionId: "e", expiresOnTurn: 11 },
          { nodeId: "b", factionId: "e", expiresOnTurn: 12 },
        ],
      }),
    ).toEqual({ a: "burning", b: "burning" });
  });

  it("burns a location a battle was fought at last turn", () => {
    expect(shown({ history: [battle("a", 9)] })).toEqual({ a: "burning" });
  });

  it("burns a location an enemy captured in the last round", () => {
    expect(
      shown({ lastRound: [{ factionId: "e", nodeId: "a", from: "neutral" }] }),
    ).toEqual({ a: "burning" });
  });

  it("smoulders where a battle was fought the turn before", () => {
    expect(shown({ history: [battle("a", 8)] })).toEqual({ a: "smouldering" });
  });

  it("shows nothing for a battle three turns ago", () => {
    expect(shown({ history: [battle("a", 7)] })).toEqual({});
  });

  it("burns a location that would also smoulder, whichever way it burns", () => {
    const history = [battle("a", 8)];
    expect(
      shown({
        history,
        incursions: [{ nodeId: "a", factionId: "e", expiresOnTurn: 11 }],
      }),
    ).toEqual({ a: "burning" });
    expect(shown({ history: [...history, battle("a", 9)] })).toEqual({
      a: "burning",
    });
    expect(
      shown({
        history,
        lastRound: [{ factionId: "e", nodeId: "a", from: "p" }],
      }),
    ).toEqual({ a: "burning" });
  });
});

// The records above are written by rules.ts, so it is played here too.
describe("unrestOf a conquest as it is played", () => {
  /** A map whose enemies never move, so only the player's battles show. */
  function still(): { galaxy: GalaxyDoc; state: ConquestState } {
    const generated = generateGalaxy(
      {
        seed: 7,
        game: { shortname: "TG" },
        maps: [{ name: "m" }],
        nodeCount: 12,
        factionCount: 2,
      },
      "t0",
    );
    const player = generated.playerFactionId;
    const galaxy: GalaxyDoc = {
      ...generated,
      factions: generated.factions.filter((f) => f.id === player),
    };
    return { galaxy, state: newConquestState(galaxy, { seed: 7 }, "t0") };
  }

  it.each(["victory", "defeat"] as const)(
    "burns for a turn after an attack that ends in %s, then smoulders for one",
    (outcome) => {
      const { galaxy, state } = still();
      const { id } = attackableNodes(galaxy, state)[0];
      let now = advanceAfterBattle(galaxy, state, id, "attack", outcome);
      expect(unrestOf(now)).toEqual(new Map([[id, "burning"]]));
      now = advanceTurn(galaxy, now);
      expect(unrestOf(now)).toEqual(new Map([[id, "smouldering"]]));
      now = advanceTurn(galaxy, now);
      expect(unrestOf(now)).toEqual(new Map());
    },
  );

  it("burns a location under attack, and for a turn after its defence is lost", () => {
    const { galaxy, state } = still();
    const { id } = attackableNodes(galaxy, state)[0];
    let now: ConquestState = {
      ...state,
      owners: { ...state.owners, [id]: state.playerFactionId },
      incursions: [{ nodeId: id, factionId: "e", expiresOnTurn: 3 }],
    };
    expect(unrestOf(now)).toEqual(new Map([[id, "burning"]]));
    now = advanceAfterBattle(galaxy, now, id, "defend", "defeat");
    expect(now.owners[id]).toBe("e");
    expect(now.incursions).toEqual([]);
    expect(unrestOf(now)).toEqual(new Map([[id, "burning"]]));
    now = advanceTurn(galaxy, now);
    expect(unrestOf(now)).toEqual(new Map([[id, "smouldering"]]));
  });

  it("burns a location for one turn after an unanswered incursion takes it", () => {
    const { galaxy, state } = still();
    const { id } = attackableNodes(galaxy, state)[0];
    // A strong enemy, so the odds are close to certain.
    const owners = Object.fromEntries(
      Object.keys(state.owners).map((n) => [n, "e"]),
    );
    const capital = galaxy.nodes.find((n) => n.kind === "capital")?.id ?? "";
    const seeds = Array.from({ length: 50 }, (_, seed) => seed);
    const taken = seeds
      .map((seed) =>
        advanceTurn(galaxy, {
          ...state,
          seed,
          owners: {
            ...owners,
            [capital]: state.playerFactionId,
            [id]: state.playerFactionId,
          },
          incursions: [{ nodeId: id, factionId: "e", expiresOnTurn: 1 }],
        }),
      )
      .find((s) => s.owners[id] === "e");
    if (!taken) throw new Error("the incursion never took the location");
    expect(taken.history).toEqual([]);
    expect(unrestOf(taken)).toEqual(new Map([[id, "burning"]]));
    expect(unrestOf(advanceTurn(galaxy, taken))).toEqual(new Map());
  });
});
