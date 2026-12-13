/**
 * The autohost's balance method (issue #345): which rooms have one, and which
 * arriving lines name it. The lines are the ones Yaribz/SPADS `src/spads.pl`
 * and beyond-all-reason/teiserver `consul_commands.ex` send.
 */
import { beforeEach, describe, expect, it } from "vitest";
import type { ChatMsg, LobbyState } from "../bindings";
import {
  balanceBackend,
  battleEnteredAt,
  noteBattleEntries,
  readBalanceMethod,
} from "./balanceMethod";

const state = (over: Record<string, unknown> = {}) =>
  ({ compflags: [], channels: {}, dms: {}, ...over }) as unknown as LobbyState;

const msg = (from: string, text: string, at = 100): ChatMsg => ({
  channel: null,
  from,
  text,
  kind: "said",
  at,
  id: null,
});

/** A room hosted by `Host`, with these battle chat lines and private threads. */
const room = (chat: ChatMsg[], dms: Record<string, ChatMsg[]> = {}) =>
  state({
    battles: { "1": { host: "Host", channel: "__battle__1" } },
    channels: { __battle__1: { messages: chat } },
    dms,
  });

describe("balanceBackend", () => {
  const bot = {
    protocol: "tasserver" as const,
    state: state(),
    hostIsBot: true,
    directRoom: false,
  };

  it("is SPADS on uberserver and Teiserver on a teiserver connection", () => {
    expect(balanceBackend(bot)).toBe("spads");
    expect(
      balanceBackend({ ...bot, state: state({ compflags: ["teiserver"] }) }),
    ).toBe("teiserver");
  });

  it("is nothing without an autohost bot, in a direct room, or elsewhere", () => {
    expect(balanceBackend({ ...bot, hostIsBot: false })).toBeNull();
    expect(balanceBackend({ ...bot, directRoom: true })).toBeNull();
    expect(balanceBackend({ ...bot, protocol: "zerok" })).toBeNull();
    expect(balanceBackend({ ...bot, protocol: "tachyon" })).toBeNull();
  });
});

describe("readBalanceMethod on SPADS", () => {
  const read = (s: LobbyState) => readBalanceMethod("spads", s, 1, 50);

  it("has no value until the autohost names one", () => {
    expect(read(room([]))).toBeNull();
  });

  it("reads the row of a !list settings answer", () => {
    const row = "balanceMode      clan;skill     clan;skill | skill | random";
    expect(read(room([], { Host: [msg("Host", row)] }))).toBe("clan;skill");
  });

  it("takes the newer of a change announcement and an older answer", () => {
    const answer = msg("Host", "balanceMode  random  random | skill", 60);
    const change = msg(
      "Host",
      "* Global setting changed by Alice (balanceMode=skill)",
      70,
    );
    expect(read(room([change], { Host: [answer] }))).toBe("skill");
  });

  it("reads the mode a !balance names", () => {
    const line =
      "* Balancing according to current balance mode: random (teams were already balanced)";
    expect(read(room([msg("Host", line)]))).toBe("random");
  });

  it("forgets the value once a preset is applied", () => {
    const before = msg(
      "Host",
      "* Global setting changed by Alice (balanceMode=skill)",
      60,
    );
    const preset = msg("Host", '* Preset "duel" (Duel) applied by Alice', 70);
    expect(read(room([before, preset]))).toBeNull();
  });

  it("ignores a player, an older battle and replayed history", () => {
    const text = "* Global setting changed by Alice (balanceMode=skill)";
    expect(read(room([msg("Alice", text)]))).toBeNull();
    expect(read(room([msg("Host", text, 40)]))).toBeNull();
    expect(read(room([{ ...msg("Host", text), id: 7 }]))).toBeNull();
  });
});

describe("readBalanceMethod on Teiserver", () => {
  const read = (s: LobbyState) => readBalanceMethod("teiserver", s, 1, 50);

  it("reads the coordinator's answers", () => {
    const set = msg("Coordinator", "Balance algorithm set to split_noobs");
    expect(read(room([set]))).toBe("split_noobs");
    const status = msg("Coordinator", "Balance algorithm is: loser_picks");
    expect(read(room([], { Coordinator: [status] }))).toBe("loser_picks");
  });

  it("shows nothing for an algorithm the dropdown does not offer", () => {
    const old = msg("Coordinator", "Balance algorithm set to loser_picks", 60);
    const auto = msg("Coordinator", "Balance algorithm set to auto", 70);
    expect(read(room([old, auto]))).toBeNull();
  });

  it("ignores SPADS's balanceMode, which is another setting", () => {
    const row = "balanceMode  skill  skill | random";
    expect(read(room([], { Host: [msg("Host", row)] }))).toBeNull();
  });
});

describe("noteBattleEntries", () => {
  beforeEach(() => noteBattleEntries({}, 0));

  it("keeps the time a battle was entered until it is left", () => {
    noteBattleEntries({ a: 1 }, 10);
    noteBattleEntries({ a: 1 }, 20);
    expect(battleEnteredAt("a", 1)).toBe(10);
    noteBattleEntries({ a: null }, 30);
    noteBattleEntries({ a: 1 }, 40);
    expect(battleEnteredAt("a", 1)).toBe(40);
  });

  it("forgets a connection that has gone", () => {
    noteBattleEntries({ a: 1 }, 10);
    noteBattleEntries({}, 20);
    expect(battleEnteredAt("a", 1)).toBeNull();
  });
});
