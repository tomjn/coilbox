// @vitest-environment happy-dom

/** Which battle or game the topbar names, and what it says about it (#6210). */

import { describe, expect, it } from "vitest";
import type { ChatKind, ChatMsg } from "@/multiplayer/bindings";
import type { Connections } from "@/multiplayer/connections";
import { type ShownInput, shownGame } from "./useShownGame";

const BAR = "alice@bar:8200";
const OTHER = "alice@other:8200";

function said(from: string, text: string, kind: ChatKind = "saidBattle") {
  return {
    channel: "__battle__7",
    from,
    text,
    kind,
    at: 0,
    id: null,
  } satisfies ChatMsg;
}

/** One live connection in a battle, or in none. */
function connection({
  inBattle = true,
  messages = [] as ChatMsg[],
  hostInGame = false,
} = {}) {
  return {
    live: true,
    mirror: {
      state: {
        currentBattle: inBattle ? 7 : null,
        battles: {
          "7": {
            host: "Host",
            title: "Friday night",
            modname: "Splinter Faction 0.2",
            map: "Tumult",
            channel: "__battle__7",
          },
        },
        channels: { __battle__7: { messages } },
        users: { Host: { status: { ingame: hostInGame } } },
      },
    },
  };
}

const connections = (entries: Record<string, ReturnType<typeof connection>>) =>
  entries as unknown as Connections;

const skirmish = {
  screen: "/play/skirmish",
  game: "Beyond All Reason test-1",
  map: "Comet",
};

function input(over: Partial<ShownInput> = {}): ShownInput {
  return {
    running: false,
    starting: false,
    about: null,
    connections: {},
    focusKey: null,
    ignored: {},
    ...over,
  };
}

const inBattle = (over: Parameters<typeof connection>[0] = {}) => ({
  connections: connections({ [BAR]: connection(over) }),
  focusKey: BAR,
});

describe("which of the two it shows", () => {
  it("shows nothing with no run and no battle", () => {
    expect(shownGame(input())).toBeNull();
    expect(shownGame(input(inBattle({ inBattle: false })))).toBeNull();
  });

  it("shows a launch and then the game, with the screen it came from", () => {
    const run = { about: skirmish };
    expect(shownGame(input({ ...run, starting: true }))).toEqual({
      opens: "screen",
      href: "/play/skirmish",
      game: "Beyond All Reason test-1",
      map: "Comet",
      text: "starting",
    });
    expect(shownGame(input({ ...run, running: true }))?.text).toBe("playing");
  });

  it("shows the game launched from inside a battle, then the battle again", () => {
    const run = { about: skirmish };
    const during = shownGame(input({ ...inBattle(), ...run, running: true }));
    expect(during?.href).toBe("/play/skirmish");
    expect(during?.text).toBe("playing");

    const after = shownGame(input(inBattle()));
    expect(after?.href).toBe("/battle?server=alice%40bar%3A8200");
    expect(after?.text).toEqual({ words: "Friday night" });
  });

  const launchedFrom = (serverKey: string, id: number) => ({
    ...skirmish,
    battle: { serverKey, id },
  });

  it("shows the battle while its own game starts and runs", () => {
    const run = { ...inBattle(), about: launchedFrom(BAR, 7) };
    expect(shownGame(input({ ...run, starting: true }))).toEqual({
      opens: "battle",
      href: "/battle?server=alice%40bar%3A8200",
      game: "Splinter Faction 0.2",
      map: "Tumult",
      text: "starting",
    });
    expect(shownGame(input({ ...run, running: true }))?.text).toBe("playing");
  });

  it.each([
    ["another battle on this server", launchedFrom(BAR, 8)],
    ["the same battle id on another server", launchedFrom(OTHER, 7)],
    // A matchmaking match, or a record written before the battle was kept.
    ["no battle kept", skirmish],
    // A failed write, read after a reload.
    ["nothing kept", null],
  ])("shows the run, not the battle, for %s", (_, about) => {
    const run = { ...inBattle(), running: true };
    expect(shownGame(input({ ...run, about }))).toEqual({
      opens: "screen",
      href: about?.screen ?? null,
      game: about?.game,
      map: about?.map,
      text: "playing",
    });
  });

  it("says the battle is in progress when its host is in game", () => {
    expect(shownGame(input(inBattle({ hostInGame: true })))?.text).toBe(
      "playing",
    );
  });

  it("shows the run when the player has left the battle during it", () => {
    const about = { screen: "/battle?server=x", game: "g", map: "m" };
    expect(shownGame(input({ about, running: true }))).toEqual({
      opens: "screen",
      href: "/battle?server=x",
      game: "g",
      map: "m",
      text: "playing",
    });
  });

  it("has no link and no pictures for a run with no record", () => {
    expect(shownGame(input({ running: true }))).toEqual({
      opens: "screen",
      href: null,
      game: undefined,
      map: undefined,
      text: "playing",
    });
  });

  it("finds a battle on a server that is not the focused one", () => {
    const shown = shownGame(
      input({
        connections: connections({
          [BAR]: connection({ inBattle: false }),
          [OTHER]: connection(),
        }),
        focusKey: BAR,
      }),
    );
    expect(shown?.href).toBe("/battle?server=alice%40other%3A8200");
  });
});

describe("what a battle says", () => {
  const words = (messages: ChatMsg[], ignored = {}) =>
    shownGame(input({ ...inBattle({ messages }), ignored }))?.text;

  it("is its title before anybody has spoken", () => {
    expect(words([])).toEqual({ words: "Friday night" });
  });

  it("is the last message and who sent it, with no formatting codes", () => {
    expect(
      words([said("Bob", "hello"), said("Carol", "\x02ready\x02 now")]),
    ).toEqual({ words: "Carol: ready now" });
    expect(words([said("Bob", "waves", "saidEx")])).toEqual({
      words: "Bob: waves",
    });
  });

  it("passes over an ignored player to the message before", () => {
    expect(
      words([said("Bob", "hello"), said("Troll", "no")], { [BAR]: ["troll"] }),
    ).toEqual({ words: "Bob: hello" });
  });

  it("passes over system, join and leave lines", () => {
    expect(
      words([
        said("Bob", "hello", "said"),
        said("Server", "Bob was kicked", "system"),
        said("Carol", "", "join"),
        said("Dan", "bye", "leave"),
      ]),
    ).toEqual({ words: "Bob: hello" });
  });
});
