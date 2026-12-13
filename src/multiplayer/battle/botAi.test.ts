import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Battle } from "../bindings";

const sent = vi.hoisted(() => [] as [string, Record<string, unknown>][]);

vi.mock("../bindings", () => {
  const record = (command: string) => async (args: Record<string, unknown>) => {
    sent.push([command, args]);
    return { sent: true };
  };
  return {
    mpAddBot: record("add"),
    mpRemoveBot: record("remove"),
    mpUpdateBot: record("update"),
  };
});

import {
  changeBotAi,
  forgetTypedBotName,
  markTypedBotName,
  renameBot,
  roomBotNameRefusal,
} from "./botAi";

const status = {
  ready: true,
  teamId: 3,
  ally: 1,
  mode: true,
  handicap: 10,
  sync: 1,
  side: 1,
};

/** A room holding one bot called `name` running BARb, and any `others`. */
function room(name: string, others: string[] = []): Battle {
  const bot = (n: string) => ({
    name: n,
    owner: "Host",
    aiDll: "BARb",
    battleStatus: status,
    teamColor: 255,
  });
  return {
    members: {},
    bots: Object.fromEntries([name, ...others].map((n) => [n, bot(n)])),
  } as unknown as Battle;
}

const change = (
  protocol: "tasserver" | "zerok" | "tachyon",
  battle: Battle,
  name: string,
) =>
  changeBotAi({
    serverKey: "k",
    protocol,
    battle,
    name,
    aiShortName: "Simple AI",
  });

const seat = { serverKey: "k", ...status, color: 255, aiDll: "Simple AI" };

beforeEach(() => {
  sent.length = 0;
});

describe.each(["tasserver", "zerok"] as const)("%s", (protocol) => {
  it("renames a bot Coilbox named after the new AI", async () => {
    await change(protocol, room("BARb"), "BARb");
    expect(sent).toEqual([
      ["remove", { serverKey: "k", name: "BARb" }],
      ["add", { ...seat, name: "SimpleAI" }],
    ]);
  });

  it("numbers the new name when it is taken", async () => {
    await change(protocol, room("BARb1", ["SimpleAI"]), "BARb1");
    expect(sent.at(-1)).toEqual(["add", { ...seat, name: "SimpleAI1" }]);
  });
});

it("tasserver keeps another name across the re-add", async () => {
  await change("tasserver", room("Queen"), "Queen");
  expect(sent).toEqual([
    ["remove", { serverKey: "k", name: "Queen" }],
    ["add", { ...seat, name: "Queen" }],
  ]);
});

it("zerok changes the AI of another name in place", async () => {
  await change("zerok", room("CAI (1)"), "CAI (1)");
  expect(sent).toEqual([["update", { ...seat, name: "CAI (1)" }]]);
});

it("tachyon sends the new name with the AI", async () => {
  await change("tachyon", room("BARb"), "BARb");
  expect(sent).toEqual([
    ["update", { ...seat, name: "BARb", newName: "SimpleAI" }],
  ]);
});

it("tachyon sends no new name for a bot with another name", async () => {
  await change("tachyon", room("Queen"), "Queen");
  expect(sent).toEqual([["update", { ...seat, name: "Queen" }]]);
});

const rename = (protocol: "tasserver" | "zerok" | "tachyon", newName: string) =>
  renameBot({
    serverKey: "k",
    protocol,
    battle: room("BARb"),
    name: "BARb",
    newName,
  });

const kept = { ...seat, aiDll: "BARb" };

describe("renaming a bot", () => {
  it.each(["tasserver", "zerok"] as const)(
    "%s removes it and adds it back under the new name",
    async (protocol) => {
      await rename(protocol, "Queen");
      expect(sent).toEqual([
        ["remove", { serverKey: "k", name: "BARb" }],
        ["add", { ...kept, name: "Queen" }],
      ]);
      forgetTypedBotName("k", "Queen");
    },
  );

  it("tachyon renames it in one request", async () => {
    await rename("tachyon", "Queen Bee");
    expect(sent).toEqual([
      ["update", { ...kept, name: "BARb", newName: "Queen Bee" }],
    ]);
    forgetTypedBotName("k", "Queen Bee");
  });

  it.each(["tasserver", "zerok", "tachyon"] as const)(
    "%s keeps a typed name shaped like an AI name across an AI change",
    async (protocol) => {
      await rename(protocol, "BARb7");
      sent.length = 0;
      await change(protocol, room("BARb7"), "BARb7");
      expect(sent.at(-1)?.[1].name).toBe("BARb7");
      expect(sent.at(-1)?.[1].newName).toBeUndefined();
      forgetTypedBotName("k", "BARb7");
    },
  );

  it("renames a bot after its AI again once the typed name is forgotten", async () => {
    markTypedBotName("k", "BARb7");
    forgetTypedBotName("k", "BARb7");
    await change("tachyon", room("BARb7"), "BARb7");
    expect(sent.at(-1)?.[1].newName).toBe("SimpleAI");
  });
});

describe("a name the room refuses", () => {
  const refuse = (
    protocol: "tasserver" | "zerok" | "tachyon",
    name: string,
  ) => {
    const battle = room("BARb", ["Other"]);
    battle.members = { Host: {} } as unknown as Battle["members"];
    return roomBotNameRefusal(battle, protocol, name, "BARb");
  };

  it.each(["tasserver", "zerok", "tachyon"] as const)(
    "%s refuses an empty, taken or semicolon name",
    (protocol) => {
      expect(refuse(protocol, "")).toBe("The name is empty.");
      expect(refuse(protocol, "a;b")).toBe("The name contains a semicolon.");
      expect(refuse(protocol, "Other")).toBe(
        "Another player already has this name.",
      );
      expect(refuse(protocol, "Host")).toBe(
        "Another player already has this name.",
      );
      expect(refuse(protocol, "Queen")).toBeNull();
    },
  );

  it("refuses spaces on the classic protocol alone", () => {
    expect(refuse("tasserver", "Queen Bee")).toBe(
      "This room cannot carry spaces in a bot's name.",
    );
    expect(refuse("zerok", "Queen Bee")).toBeNull();
    expect(refuse("tachyon", "Queen Bee")).toBeNull();
  });

  it("refuses more than 20 characters on Tachyon alone", () => {
    const long = "a".repeat(21);
    expect(refuse("tachyon", long)).toBe(
      "The name is longer than 20 characters.",
    );
    expect(refuse("tachyon", "a".repeat(20))).toBeNull();
    expect(refuse("tasserver", long)).toBeNull();
  });
});
