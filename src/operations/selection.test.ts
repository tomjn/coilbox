import { describe, expect, it } from "vitest";
import type { Operation, OperationGroup } from "./operations";
import {
  openingOperation,
  readMode,
  readOpKey,
  writeMode,
  writeOpKey,
} from "./selection";

const op = (key: string) => ({ key }) as unknown as Operation;
const group = (...keys: string[]): OperationGroup => ({
  game: "SF",
  operations: keys.map(op),
});
const params = (query: string) => new URLSearchParams(query);

describe("reading the address", () => {
  it("reads the selected key", () => {
    expect(readOpKey(params("op=conquest:a"))).toBe("conquest:a");
    expect(readOpKey(params(""))).toBeNull();
  });

  it("reads a filter the page offers", () => {
    expect(
      readMode(params("mode=warpath"), ["conquest", "warpath", "maps"]),
    ).toBe("warpath");
  });

  it("ignores a filter the page does not offer, or does not know", () => {
    expect(readMode(params("mode=conquest"), ["maps"])).toBeUndefined();
    expect(readMode(params("mode=nonsense"), ["maps"])).toBeUndefined();
    expect(readMode(params(""), ["maps"])).toBeUndefined();
  });
});

describe("writing the address", () => {
  it("keeps every other parameter", () => {
    expect(writeOpKey(params("mode=maps&hub=1"), "map:a").toString()).toBe(
      "mode=maps&hub=1&op=map%3Aa",
    );
    expect(writeMode(params("op=map%3Aa&hub=1"), "warpath").toString()).toBe(
      "op=map%3Aa&hub=1&mode=warpath",
    );
  });

  it("replaces the old value, and clears a filter with none", () => {
    expect(writeOpKey(params("op=a"), "b").get("op")).toBe("b");
    expect(writeMode(params("mode=maps"), undefined).has("mode")).toBe(false);
  });
});

describe("openingOperation", () => {
  const groups = [group("a", "b"), group("c")];

  it("opens the card the address names when it is on the shelf", () => {
    expect(openingOperation(groups, op("a"), params("op=c"))?.key).toBe("c");
  });

  it("opens the latest in progress when the address names a card the filter removed", () => {
    expect(openingOperation(groups, op("b"), params("op=gone"))?.key).toBe("b");
  });

  it("opens the latest in progress when nothing is named", () => {
    expect(openingOperation(groups, op("c"), params(""))?.key).toBe("c");
  });

  it("opens the first card of the first group when nothing is in progress", () => {
    expect(openingOperation(groups, undefined, params(""))?.key).toBe("a");
  });

  // The Operations crumb on a map page has no query, so the page opens on the
  // card whose map the player has just left (issue #6395).
  it("opens the card the player returns from over the latest in progress", () => {
    expect(openingOperation(groups, op("a"), params(""), "c")?.key).toBe("c");
  });

  it("prefers the card the address names to the one returned from", () => {
    expect(openingOperation(groups, op("a"), params("op=b"), "c")?.key).toBe(
      "b",
    );
  });

  it("ignores a returned-from card the filter removed", () => {
    expect(openingOperation(groups, op("b"), params(""), "gone")?.key).toBe(
      "b",
    );
  });

  it("opens nothing when there is no card", () => {
    expect(openingOperation([], undefined, params(""))).toBeUndefined();
  });
});
