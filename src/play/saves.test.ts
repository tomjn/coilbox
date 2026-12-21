import { describe, expect, it } from "vitest";
import type { SaveRecord } from "./bindings";
import {
  buildSaveCards,
  type FolderSaves,
  groupSaves,
  type SaveListing,
} from "./saves";

function save(path: string, over: Partial<SaveListing> = {}): SaveListing {
  const filename = path.split("/").pop() ?? path;
  return {
    filename,
    path,
    sizeBytes: 100,
    modifiedMs: 1000,
    mapName: "Tumult",
    gameType: "Metal Factions v2.58",
    ...over,
  };
}

function record(s: SaveListing, over: Partial<SaveRecord> = {}): SaveRecord {
  return {
    path: s.path,
    sizeBytes: s.sizeBytes,
    modifiedMs: s.modifiedMs,
    matchId: "run-1",
    kind: "skirmish",
    screen: "play.skirmish",
    engineVersion: "2026.11.08",
    ...over,
  };
}

const folder = (
  name: string,
  ...saves: SaveListing[]
): FolderSaves<SaveListing> => ({
  folder: name,
  saves,
});

describe("buildSaveCards", () => {
  it("puts three saves of one match on one card, newest first", () => {
    const a = save("/r/Saves/a.ssf", { modifiedMs: 1000 });
    const b = save("/r/Saves/b.ssf", { modifiedMs: 3000 });
    const c = save("/r/Saves/c.ssf", { modifiedMs: 2000 });
    const cards = buildSaveCards(
      [folder("/r", a, b, c)],
      [a, b, c].map((s) => record(s)),
    );
    expect(cards).toHaveLength(1);
    expect(cards[0].key).toBe("match:run-1");
    expect(cards[0].saves.map((e) => e.save.path)).toEqual([
      "/r/Saves/b.ssf",
      "/r/Saves/c.ssf",
      "/r/Saves/a.ssf",
    ]);
    expect(cards[0].newest.save).toBe(b);
  });

  it("makes a card of its own for a save with no record", () => {
    const a = save("/r/Saves/a.ssf", { modifiedMs: 1000 });
    const b = save("/r/Saves/b.ssf", { modifiedMs: 2000 });
    const cards = buildSaveCards([folder("/r", a, b)], [record(a)]);
    expect(cards.map((c) => c.key)).toEqual([
      "save:/r/Saves/b.ssf",
      "match:run-1",
    ]);
    expect(cards[0].newest.record).toBeUndefined();
    expect(cards[0].tag).toBeUndefined();
  });

  it("ignores a record whose file has changed", () => {
    const a = save("/r/Saves/a.ssf", { modifiedMs: 1000 });
    const resized = save("/r/Saves/b.ssf", { sizeBytes: 999 });
    const touched = save("/r/Saves/c.ssf", { modifiedMs: 5000 });
    const cards = buildSaveCards(
      [folder("/r", a, resized, touched)],
      [
        record(a),
        record(resized, { sizeBytes: 100 }),
        record(touched, { modifiedMs: 1000 }),
      ],
    );
    expect(cards.map((c) => c.key).sort()).toEqual([
      "match:run-1",
      "save:/r/Saves/b.ssf",
      "save:/r/Saves/c.ssf",
    ]);
  });

  it("keeps a file two folders list under the first folder", () => {
    const a = save("/r/Saves/a.ssf");
    const again = save("/r/Saves/a.ssf");
    const cards = buildSaveCards(
      [folder("/first", a), folder("/second", again)],
      [],
    );
    expect(cards).toHaveLength(1);
    expect(cards[0].saves).toHaveLength(1);
    expect(cards[0].newest.folder).toBe("/first");
    expect(cards[0].newest.save).toBe(a);
  });

  it("keeps each save's folder", () => {
    const a = save("/one/Saves/a.ssf", { modifiedMs: 1000 });
    const b = save("/two/Saves/b.ssf", { modifiedMs: 2000 });
    const cards = buildSaveCards(
      [folder("/one", a), folder("/two", b)],
      [record(a), record(b)],
    );
    expect(cards[0].saves.map((e) => e.folder)).toEqual(["/two", "/one"]);
  });

  describe("title", () => {
    it("is the record's title first", () => {
      const a = save("/r/Saves/a.ssf");
      const [card] = buildSaveCards(
        [folder("/r", a)],
        [record(a, { title: "Mission 3" })],
      );
      expect(card.title).toBe("Mission 3");
    });

    it("is the map's name with no record title", () => {
      const a = save("/r/Saves/a.ssf");
      expect(buildSaveCards([folder("/r", a)], [record(a)])[0].title).toBe(
        "Tumult",
      );
      expect(buildSaveCards([folder("/r", a)], [])[0].title).toBe("Tumult");
    });

    it("is the file name, without its extension, with no map name", () => {
      const a = save("/r/Saves/my save.ssf", { mapName: undefined });
      expect(buildSaveCards([folder("/r", a)], [])[0].title).toBe("my save");
    });
  });

  describe("tag", () => {
    const tagFor = (kind: SaveRecord["kind"]) => {
      const a = save("/r/Saves/a.ssf");
      return buildSaveCards([folder("/r", a)], [record(a, { kind })])[0].tag;
    };

    it.each([
      ["skirmish", "skirmish"],
      ["campaign", "campaign"],
      ["conquest", "conquest"],
      ["runlite", "warpath"],
      ["battle", "multiplayer"],
    ] as const)("%s is %s", (kind, tag) => {
      expect(tagFor(kind)).toBe(tag);
    });

    it.each(["save", "replay"] as const)("%s has none", (kind) => {
      expect(tagFor(kind)).toBeUndefined();
    });

    it("has none for a save with no record", () => {
      const a = save("/r/Saves/a.ssf");
      expect(buildSaveCards([folder("/r", a)], [])[0].tag).toBeUndefined();
    });
  });

  it("orders cards newest first", () => {
    const old = save("/r/Saves/old.ssf", { modifiedMs: 1000 });
    const mid = save("/r/Saves/mid.ssf", { modifiedMs: 2000 });
    const fresh = save("/r/Saves/fresh.ssf", { modifiedMs: 3000 });
    const cards = buildSaveCards([folder("/r", old, fresh, mid)], []);
    expect(cards.map((c) => c.newest.save.filename)).toEqual([
      "fresh.ssf",
      "mid.ssf",
      "old.ssf",
    ]);
  });
});

describe("groupSaves", () => {
  const cardsFor = (...saves: SaveListing[]) =>
    buildSaveCards([folder("/r", ...saves)], []);

  it("makes one group per game, the one with the newest save first", () => {
    const mf = save("/r/Saves/mf.ssf", { modifiedMs: 1000 });
    const sf = save("/r/Saves/sf.ssf", {
      modifiedMs: 2000,
      gameType: "Splinter Faction 0.2.08",
    });
    const groups = groupSaves(cardsFor(mf, sf));
    expect(groups.map((g) => g.game)).toEqual([
      "Splinter Faction 0.2.08",
      "Metal Factions v2.58",
    ]);
    expect(groups.map((g) => g.date)).toEqual([2000, 1000]);
  });

  it("puts two versions of one game in one group", () => {
    const v1 = save("/r/Saves/v1.ssf", {
      modifiedMs: 1000,
      gameType: "Metal Factions v2.57",
    });
    const v2 = save("/r/Saves/v2.ssf", {
      modifiedMs: 2000,
      gameType: "Metal Factions v2.58",
    });
    const groups = groupSaves(cardsFor(v1, v2));
    expect(groups).toHaveLength(1);
    expect(groups[0].game).toBe("Metal Factions v2.58");
    expect(groups[0].cards.map((c) => c.newest.save.filename)).toEqual([
      "v2.ssf",
      "v1.ssf",
    ]);
  });

  it("orders the cards of a group newest first", () => {
    const a = save("/r/Saves/a.ssf", { modifiedMs: 1000 });
    const b = save("/r/Saves/b.ssf", { modifiedMs: 3000 });
    const c = save("/r/Saves/c.ssf", { modifiedMs: 2000 });
    const [group] = groupSaves(cardsFor(a, b, c));
    expect(group.cards.map((x) => x.newest.save.filename)).toEqual([
      "b.ssf",
      "c.ssf",
      "a.ssf",
    ]);
  });

  it("puts saves that name no game last, whatever their date", () => {
    const none = save("/r/Saves/none.ssf", {
      modifiedMs: 9000,
      gameType: undefined,
    });
    const mf = save("/r/Saves/mf.ssf", { modifiedMs: 1000 });
    const groups = groupSaves(cardsFor(none, mf));
    expect(groups.map((g) => g.game)).toEqual(["Metal Factions v2.58", null]);
  });

  it("groups a match's card by its newest save", () => {
    const early = save("/r/Saves/early.ssf", { modifiedMs: 1000 });
    const late = save("/r/Saves/late.ssf", { modifiedMs: 2000 });
    const cards = buildSaveCards(
      [folder("/r", early, late)],
      [early, late].map((s) => record(s)),
    );
    const groups = groupSaves(cards);
    expect(groups).toHaveLength(1);
    expect(groups[0].cards[0].saves).toHaveLength(2);
    expect(groups[0].date).toBe(2000);
  });
});
