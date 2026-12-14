import { describe, expect, it } from "vitest";
import { readSetupChoices } from "./setupChoices";

describe("readSetupChoices", () => {
  it("reads a stored world and drops one that is not flat or globe", () => {
    expect(readSetupChoices({ world: "flat" }).world).toBe("flat");
    expect(readSetupChoices({ world: "globe" }).world).toBe("globe");
    expect(readSetupChoices({ world: "cube" }).world).toBeUndefined();
    expect(readSetupChoices({ world: 3 }).world).toBeUndefined();
  });
});
