import { describe, expect, it, vi } from "vitest";

vi.mock("./profile", () => ({
  getGameMatcher: () => (name: string) => name === "Allowed",
}));

import { withinGameFilter } from "./gameScope";

const game = (name: string, archive: string, dependencies: string[] = []) => ({
  name,
  primaryArchive: { name: archive },
  dependencyArchives: dependencies.map((d) => ({ name: d })),
});

const names = (games: ReturnType<typeof game>[]) =>
  withinGameFilter(games).map((g) => g.name);

describe("withinGameFilter", () => {
  it("drops the games the filter excludes", () => {
    expect(
      names([game("Other", "other.sdz"), game("Allowed", "allowed.sdz")]),
    ).toEqual(["Allowed"]);
  });

  it("keeps a game coilbox generated on top of an allowed game", () => {
    expect(
      names([
        game("Allowed", "allowed.sdz"),
        game("Workshop test", "coilbox-workshop-test.sdd", ["allowed.sdz"]),
        game("Scratch", "coilbox-lego-test.sdd", ["other.sdz"]),
        game("Fan mod", "fan.sdz", ["allowed.sdz"]),
      ]),
    ).toEqual(["Allowed", "Workshop test"]);
  });
});
