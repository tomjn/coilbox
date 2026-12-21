import { describe, expect, it } from "vitest";
import { timeInLong, timeInShort } from "./saveTime";

describe("time played", () => {
  it("reads whole minutes", () => {
    expect(timeInLong(40 * 60)).toBe("40 minutes in");
    expect(timeInLong(60)).toBe("1 minute in");
    expect(timeInShort(40 * 60)).toBe("40 min");
  });

  it("rounds to the nearest minute", () => {
    expect(timeInShort(40 * 60 + 29)).toBe("40 min");
    expect(timeInShort(40 * 60 + 30)).toBe("41 min");
  });

  it("says under a minute for a save made at the start", () => {
    expect(timeInLong(10)).toBe("Under a minute in");
    expect(timeInShort(10)).toBe("Under 1 min");
  });

  it("shows hours and minutes past an hour", () => {
    expect(timeInLong(65 * 60)).toBe("1 hour 5 minutes in");
    expect(timeInShort(65 * 60)).toBe("1 h 5 min");
    expect(timeInLong(2 * 3600)).toBe("2 hours in");
    expect(timeInShort(2 * 3600)).toBe("2 h");
  });

  it("carries a rounded-up minute into the hour", () => {
    expect(timeInLong(3600 - 20)).toBe("1 hour in");
  });
});
