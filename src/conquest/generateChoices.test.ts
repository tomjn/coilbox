import { describe, expect, it } from "vitest";
import { readGenerateChoices } from "./generateChoices";

describe("readGenerateChoices", () => {
  it("reads a stored planet and drops one of the wrong type", () => {
    expect(readGenerateChoices({ planet: "ice" }).planet).toBe("ice");
    expect(readGenerateChoices({ planet: 3 }).planet).toBeUndefined();
  });

  it("reads a stored world and drops one that is not flat or globe", () => {
    expect(readGenerateChoices({ world: "flat" }).world).toBe("flat");
    expect(readGenerateChoices({ world: "globe" }).world).toBe("globe");
    expect(readGenerateChoices({ world: "cube" }).world).toBeUndefined();
    expect(readGenerateChoices({ world: 3 }).world).toBeUndefined();
  });
});
