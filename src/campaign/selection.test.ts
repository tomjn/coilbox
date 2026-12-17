import { describe, expect, it } from "vitest";
import type { LoadedScenario } from "../scenario/storage";
import { openingScenario, readSelection, writeSelection } from "./selection";

const read = (query: string) => readSelection(new URLSearchParams(query));

describe("readSelection", () => {
  it("reads a campaign, a scenario or neither", () => {
    expect(read("selected=a")).toEqual({ kind: "campaign", id: "a" });
    expect(read("scenario=s")).toEqual({ kind: "scenario", id: "s" });
    expect(read("hub=x")).toBeNull();
    expect(read("selected=&scenario=")).toBeNull();
  });

  it("takes the scenario when both are there", () => {
    expect(read("selected=a&scenario=s")).toEqual({
      kind: "scenario",
      id: "s",
    });
  });
});

describe("writeSelection", () => {
  const write = (query: string, kind: "campaign" | "scenario", id: string) =>
    writeSelection(new URLSearchParams(query), { kind, id }).toString();

  it("removes the other selection and keeps everything else", () => {
    expect(write("import=c&selected=a", "scenario", "s")).toBe(
      "import=c&scenario=s",
    );
    expect(write("scenario=s&hub=x", "campaign", "a")).toBe("hub=x&selected=a");
  });

  it("leaves the parameters it was given alone", () => {
    const params = new URLSearchParams("selected=a");
    writeSelection(params, { kind: "scenario", id: "s" });
    expect(params.toString()).toBe("selected=a");
  });
});

describe("openingScenario", () => {
  const scenario = (id: string, unreleased = false): LoadedScenario => ({
    source: "local",
    scenario: {
      id,
      ...(unreleased ? { release: { status: "soon", players: "locked" } } : {}),
    } as LoadedScenario["scenario"],
  });
  const opens = (all: LoadedScenario[], ...won: string[]) =>
    openingScenario(all, Object.fromEntries(won.map((id) => [id, "2026"])))
      ?.scenario.id;

  it("opens on the first not won, else the first", () => {
    const all = [scenario("a"), scenario("b")];
    expect(opens(all)).toBe("a");
    expect(opens(all, "a")).toBe("b");
    expect(opens(all, "a", "b")).toBe("a");
    expect(opens([])).toBeUndefined();
  });

  it("passes over an unreleased one unless there is nothing else", () => {
    expect(opens([scenario("draft", true), scenario("a")])).toBe("a");
    expect(opens([scenario("draft", true), scenario("a")], "a")).toBe("a");
    expect(opens([scenario("draft", true)])).toBe("draft");
  });
});
