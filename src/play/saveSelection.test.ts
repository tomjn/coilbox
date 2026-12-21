import { describe, expect, it } from "vitest";
import {
  openingCard,
  readSaveKey,
  SAVE_PARAM,
  writeSaveKey,
} from "./saveSelection";
import type { SaveCard, SaveGroup, SaveListing } from "./saves";

function card(key: string, modifiedMs: number): SaveCard<SaveListing> {
  const save = {
    filename: `${key}.ssf`,
    path: `/r/Saves/${key}.ssf`,
    sizeBytes: 1,
    modifiedMs,
  };
  const entry = { save, folder: "/r" };
  return { key, title: key, newest: entry, saves: [entry] };
}

const group = (
  game: string | null,
  ...cards: SaveCard<SaveListing>[]
): SaveGroup<SaveListing> => ({ game, date: 0, cards });

describe("save selection", () => {
  it("reads and writes the key, keeping other parameters", () => {
    const written = writeSaveKey(new URLSearchParams("x=1"), "match:run 1");
    expect(written.get("x")).toBe("1");
    expect(written.get(SAVE_PARAM)).toBe("match:run 1");
    expect(readSaveKey(written)).toBe("match:run 1");
    expect(readSaveKey(new URLSearchParams())).toBeNull();
  });

  it("opens on the card the address names", () => {
    const groups = [group("A", card("a", 3000)), group("B", card("b", 1000))];
    expect(openingCard(groups, new URLSearchParams("save=b"))?.key).toBe("b");
  });

  it("opens on the newest save of all when the address names none or one that is gone", () => {
    const groups = [
      group("A", card("a", 2000)),
      group(null, card("gameless", 3000)),
    ];
    expect(openingCard(groups, new URLSearchParams())?.key).toBe("gameless");
    expect(openingCard(groups, new URLSearchParams("save=gone"))?.key).toBe(
      "gameless",
    );
  });

  it("opens on nothing when there are no cards", () => {
    expect(openingCard([], new URLSearchParams())).toBeUndefined();
  });
});
