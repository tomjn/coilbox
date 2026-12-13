import { describe, expect, it } from "vitest";
import { botNameRefusal } from "./botName";

describe("botNameRefusal", () => {
  it.each([
    ["", "The name is empty."],
    [" a", "The name starts or ends with a space."],
    ["a ", "The name starts or ends with a space."],
    ["a;b", "The name contains a semicolon."],
    ["a\tb", "The name contains a tab or line break."],
    ['"a', "The name starts with a quote mark."],
    ["Bob", "Another player already has this name."],
  ])("refuses %j", (name, reason) => {
    expect(botNameRefusal(name, ["Bob"])).toBe(reason);
  });

  it("takes a name with spaces inside it", () => {
    expect(botNameRefusal("Queen Bee", ["Bob"])).toBeNull();
  });
});
