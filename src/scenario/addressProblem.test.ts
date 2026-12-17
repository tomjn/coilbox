import { describe, expect, it } from "vitest";
import { addressProblem } from "./addressProblem";
import { parseScenario } from "./model";
import type { LoadedScenario } from "./storage";

function loaded(overrides: Record<string, unknown> = {}): LoadedScenario {
  const scenario = parseScenario({
    id: "s1",
    name: "Scenario",
    runtimeVersion: 1,
    setup: {
      gameName: "Game 1.0",
      mapName: "Some Map",
      startPosType: 0,
      modOptionValues: {},
      participants: [],
    },
    teams: {},
    ...overrides,
  });
  if (!scenario) throw new Error("fixture is not a valid scenario");
  return { scenario, source: "local" };
}

const noMap = {
  gameName: "Game 1.0",
  mapName: "",
  startPosType: 0,
  modOptionValues: {},
  participants: [],
};

describe("addressProblem", () => {
  it("has nothing to say about a released scenario with a game and map", () => {
    expect(addressProblem([loaded()], "s1")).toBeNull();
  });

  it("says one that is not there may have been deleted", () => {
    expect(addressProblem([loaded()], "other")).toBe(
      "That scenario isn't here any more. It may have been deleted.",
    );
  });

  it("says an unreleased one is not released, whatever else it lacks", () => {
    const soon = loaded({
      release: { status: "soon", players: "locked" },
      setup: noMap,
    });

    expect(addressProblem([soon], "s1")).toBe(
      "That scenario is not released yet.",
    );
  });

  it("says one with no map has nothing to play", () => {
    expect(addressProblem([loaded({ setup: noMap })], "s1")).toBe(
      "That scenario names no game and map, so there is nothing to play yet.",
    );
  });
});
