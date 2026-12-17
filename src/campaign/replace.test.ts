import { describe, expect, it } from "vitest";
import type { LoadedCampaign } from "./campaigns";
import type { Campaign, ProgressFile } from "./model";
import { emptyProgressFile } from "./progress";
import { copyEdits, fileAge, replaceableCopies } from "./replace";

const IMPORTED_AT = "2026-12-01T10:00:00.000Z";

function campaign(extra: Partial<Campaign> = {}): Campaign {
  return {
    schemaVersion: 1,
    id: "id",
    type: "ta",
    title: "Beachhead",
    description: "",
    missions: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...extra,
  };
}

/** A copy somebody imported and has not touched since. */
function importedCopy(extra: Partial<Campaign> = {}): Campaign {
  return campaign({
    id: "copy",
    lineageId: "original",
    updatedAt: IMPORTED_AT,
    imported: { at: IMPORTED_AT, version: "2026-11-01T00:00:00.000Z" },
    ...extra,
  });
}

const local = (c: Campaign): LoadedCampaign => ({
  campaign: c,
  source: "local",
});
const file = campaign({
  id: "original",
  updatedAt: "2026-12-10T00:00:00.000Z",
});

describe("which stored campaigns a file can replace", () => {
  // An author who imports their own export over the original would delete it.
  it("offers nothing for the author's original, which has no lineage", () => {
    const original = campaign({ id: "original" });

    expect(
      replaceableCopies([local(original)], file, emptyProgressFile()),
    ).toEqual([]);
  });

  it("offers only the imported copy when the original is stored beside it", () => {
    const original = campaign({ id: "original" });
    const copy = importedCopy();

    expect(
      replaceableCopies(
        [local(original), local(copy)],
        file,
        emptyProgressFile(),
      ),
    ).toEqual([copy]);
  });

  it("never offers a bundled campaign or a game's, whatever its lineage", () => {
    const copy = importedCopy();
    const stored: LoadedCampaign[] = [
      { campaign: importedCopy({ id: "bundled" }), source: "bundled" },
      {
        campaign: importedCopy({ id: "game" }),
        source: "game",
      },
      local(copy),
    ];

    expect(replaceableCopies(stored, file, emptyProgressFile())).toEqual([
      copy,
    ]);
  });

  it("offers nothing for a copy of a different campaign", () => {
    const other = importedCopy({ lineageId: "somebody-else" });

    expect(
      replaceableCopies([local(other)], file, emptyProgressFile()),
    ).toEqual([]);
  });

  it("offers nothing for a duplicate, which has neither field", () => {
    const duplicate = campaign({ id: "dup", title: "Copy of Beachhead" });

    expect(
      replaceableCopies([local(duplicate)], file, emptyProgressFile()),
    ).toEqual([]);
  });

  it("lists the most recently played first", () => {
    const a = importedCopy({ id: "a" });
    const b = importedCopy({ id: "b" });
    const c = importedCopy({ id: "c" });
    const playedAt = (updatedAt: string) => ({
      activeId: "p",
      playthroughs: [
        { id: "p", startedAt: updatedAt, updatedAt, completedMissionIds: [] },
      ],
    });
    const progress: ProgressFile = {
      ...emptyProgressFile(),
      campaigns: {
        a: playedAt("2026-03-01T00:00:00.000Z"),
        b: playedAt("2026-06-01T00:00:00.000Z"),
      },
    };

    expect(
      replaceableCopies([local(a), local(b), local(c)], file, progress).map(
        (x) => x.id,
      ),
    ).toEqual(["b", "a", "c"]);
  });
});

describe("whether a copy was changed since it was imported", () => {
  it("is unchanged while updatedAt is the time of the import", () => {
    expect(copyEdits(importedCopy())).toBe("unchanged");
  });

  it("is changed once it was saved again", () => {
    expect(
      copyEdits(importedCopy({ updatedAt: "2026-12-02T00:00:00.000Z" })),
    ).toBe("changed");
  });

  // A clock put back makes an edit look earlier than the import.
  it("is changed when the edit is dated before the import", () => {
    expect(
      copyEdits(importedCopy({ updatedAt: "2026-11-15T00:00:00.000Z" })),
    ).toBe("changed");
  });

  it("is not known when nothing records the import", () => {
    expect(copyEdits(importedCopy({ imported: undefined }))).toBe("unknown");
  });
});

describe("how old the file is next to a copy", () => {
  const unedited = importedCopy();

  it("is newer, the same or older than the version the copy came from", () => {
    const at = (updatedAt: string) => campaign({ updatedAt });

    expect(fileAge(unedited, at("2026-11-02T00:00:00.000Z"))).toBe("newer");
    expect(fileAge(unedited, at("2026-11-01T00:00:00.000Z"))).toBe("same");
    expect(fileAge(unedited, at("2026-10-01T00:00:00.000Z"))).toBe("older");
  });

  // The day somebody imported it says nothing about the campaign, so a file they
  // pass on is read at the version it held, not at the day it was imported.
  it("reads a file another player passed on at the version it held", () => {
    const passedOn = importedCopy({
      id: "theirs",
      imported: { at: IMPORTED_AT, version: "2026-12-20T00:00:00.000Z" },
    });
    const copy = importedCopy({
      updatedAt: "2026-12-15T00:00:00.000Z",
      imported: {
        at: "2026-12-15T00:00:00.000Z",
        version: "2026-12-15T00:00:00.000Z",
      },
    });

    expect(fileAge(copy, passedOn)).toBe("newer");
  });

  // Imported on 1 December from a version of 1 November, changed on 5 December.
  // A release of 4 December is newer than the version the copy came from.
  it("compares with the version the copy came from when the copy was changed", () => {
    const edited = importedCopy({ updatedAt: "2026-12-05T00:00:00.000Z" });
    const at = (updatedAt: string) => campaign({ updatedAt });

    expect(fileAge(edited, at("2026-12-04T00:00:00.000Z"))).toBe("newer");
    expect(fileAge(edited, at("2026-11-01T00:00:00.000Z"))).toBe("same");
    expect(fileAge(edited, at("2026-10-01T00:00:00.000Z"))).toBe("older");
  });

  it("is not known when a date does not parse", () => {
    expect(fileAge(unedited, campaign({ updatedAt: "" }))).toBe("unknown");
    expect(fileAge(unedited, campaign({ updatedAt: "last week" }))).toBe(
      "unknown",
    );
    expect(
      fileAge(
        importedCopy({ updatedAt: "", imported: { at: "", version: "" } }),
        file,
      ),
    ).toBe("unknown");
  });

  it("is newer, or not known, for a copy with no record of its import", () => {
    const old = importedCopy({ imported: undefined });

    expect(
      fileAge(old, campaign({ updatedAt: "2026-12-30T00:00:00.000Z" })),
    ).toBe("newer");
    expect(
      fileAge(old, campaign({ updatedAt: "2026-10-01T00:00:00.000Z" })),
    ).toBe("unknown");
  });
});
