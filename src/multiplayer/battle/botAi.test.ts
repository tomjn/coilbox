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

import { changeBotAi } from "./botAi";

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
