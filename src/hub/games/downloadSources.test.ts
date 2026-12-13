import { describe, expect, it } from "vitest";
import type { SuggestedDownload, SuggestedGame } from "@/content/branding";
import { gameDownloads } from "./downloadSources";

const curated = (
  download: SuggestedDownload,
  entryId = "mf",
): SuggestedGame => ({ id: "x", title: "X", entryId, download });

const from = (...downloads: SuggestedDownload[]) =>
  gameDownloads("mf", { games: downloads.map((d) => curated(d)), repos: [] });

describe("gameDownloads", () => {
  it("orders the sources as downloadGame.ts tries them", () => {
    expect(
      from(
        { kind: "rapid", tag: "mf:stable" },
        { kind: "url", url: "https://a.test/mf.sdz", filename: "mf.sdz" },
        { kind: "github", repo: "o/mf", asset: "full" },
      ),
    ).toEqual([
      { kind: "github", value: "o/mf", asset: "full" },
      { kind: "url", value: "https://a.test/mf.sdz", filename: "mf.sdz" },
      { kind: "rapid", value: "mf:stable" },
    ]);
  });

  it("drops a source the hub would refuse, and keeps the rest", () => {
    expect(
      from(
        { kind: "rapid", tag: "no-branch" },
        { kind: "github", repo: "https://github.com/o/mf" },
        { kind: "github", sourceKey: "unknown" },
        { kind: "url", url: "ftp://a.test/mf.sdz", filename: "mf.sdz" },
        { kind: "url", url: "https://", filename: "mf.sdz" },
        { kind: "url", url: "https://a.test/mf.sdz", filename: "a/b.sdz" },
        {
          kind: "url",
          url: `https://a.test/${"a".repeat(512)}`,
          filename: "mf.sdz",
        },
        { kind: "map", springName: "Tumult" },
        { kind: "rapid", tag: "mf:stable" },
      ),
    ).toEqual([{ kind: "rapid", value: "mf:stable" }]);
  });

  it("sends at most twelve", () => {
    const many = Array.from(
      { length: 20 },
      (_, n): SuggestedDownload => ({ kind: "rapid", tag: `mf:${n}` }),
    );
    expect(from(...many)).toHaveLength(12);
  });

  it("takes nothing from another game's suggestion or an unbranded game", () => {
    const catalog = {
      games: [curated({ kind: "rapid", tag: "ba:stable" }, "ba")],
      repos: [],
    };
    expect(gameDownloads("mf", catalog)).toEqual([]);
    expect(gameDownloads(undefined, catalog)).toEqual([]);
  });
});
