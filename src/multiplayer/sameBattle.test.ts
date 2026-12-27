import { describe, expect, it } from "vitest";
import { type BattleIdentity, isSameBattle } from "./sameBattle";

const left: BattleIdentity = { host: "alice", title: "Duel", tachyonId: null };
const renamed = { ...left, title: "Late duel" };
const rehosted = { ...left, host: "bob" };
const other = { ...left, host: "bob", title: "Late duel" };

describe("isSameBattle", () => {
  it("needs the host and the title in a direct room", () => {
    const room = { direct: true, protocol: "tasserver" } as const;
    expect(isSameBattle(left, { ...left }, room)).toBe(true);
    expect(isSameBattle(left, renamed, room)).toBe(false);
    expect(isSameBattle(left, rehosted, room)).toBe(false);
  });

  it("goes by the host on a TASServer, where a battle can be renamed", () => {
    const server = { direct: false, protocol: "tasserver" } as const;
    expect(isSameBattle(left, renamed, server)).toBe(true);
    expect(isSameBattle(left, rehosted, server)).toBe(false);
  });

  it("allows a new title or a new host on Zero-K, but not both", () => {
    const server = { direct: false, protocol: "zerok" } as const;
    expect(isSameBattle(left, renamed, server)).toBe(true);
    expect(isSameBattle(left, rehosted, server)).toBe(true);
    expect(isSameBattle(left, other, server)).toBe(false);
  });

  it("goes by the lobby's own id on Tachyon", () => {
    const server = { direct: false, protocol: "tachyon" } as const;
    const lobby = { host: "", title: "Duel", tachyonId: "a" };
    expect(isSameBattle(lobby, { ...lobby, title: "New" }, server)).toBe(true);
    expect(isSameBattle(lobby, { ...lobby, tachyonId: "b" }, server)).toBe(
      false,
    );
  });
});
