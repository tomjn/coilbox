import { describe, expect, it } from "vitest";
import type { PlayTarget } from "./config";
import {
  cannotResume,
  decideResume,
  needLine,
  needsLabel,
  type ResumeSave,
  type SaveResume,
  type SaveResumeReadings,
  saveEngineRequirements,
  saveRequirements,
} from "./saveResume";

const engine = (
  executable: string,
  dataDir: string,
  version: string,
  reported = true,
): PlayTarget => ({
  enginePath: executable.replace(/\/spring$/, ""),
  executable,
  dataDir,
  engineVersion: version,
  ...(reported && { syncVersion: version }),
});

const A1 = engine("/a/e1/spring", "/a", "2026.08.01");
const A2 = engine("/a/e2/spring", "/a", "2026.11.08");
const B1 = engine("/b/e1/spring", "/b", "2025.04.11");

const player = { name: "Tom", ai: false, team: 0, allyTeam: 0 };
const bot = { name: "Bot", ai: true, team: 1, allyTeam: 1 };

const save = (over: Partial<ResumeSave> = {}): ResumeSave => ({
  format: "ssf",
  engineVersion: "2026.11.08",
  gameType: "Metal Factions v2.58",
  mapName: "Tumult",
  sides: [player, bot],
  youTeam: 0,
  ...over,
});

const readings = (
  over: Partial<SaveResumeReadings> = {},
): SaveResumeReadings => ({
  save: save(),
  folder: "/a",
  targets: [A1, A2, B1],
  preferred: A1,
  installed: { games: ["Metal Factions v2.58"], maps: ["Tumult"] },
  engineChecking: false,
  engineDownload: true,
  ...over,
});

const needs = (r: SaveResume) => (r.kind === "needs" ? r.needs : null);

describe("decideResume: a .ssf", () => {
  it("runs on the engine in its own folder that reported its version", () => {
    expect(decideResume(readings())).toEqual({ kind: "ready", engine: A2 });
  });

  it("prefers the preferred engine when two in the folder match", () => {
    const twin = engine("/a/e3/spring", "/a", "2026.11.08");
    expect(
      decideResume(readings({ targets: [A2, twin], preferred: twin })),
    ).toEqual({ kind: "ready", engine: twin });
  });

  it("never runs on an engine of another version, even the preferred one", () => {
    const r = decideResume(
      readings({ save: save({ engineVersion: "2026.07.07" }) }),
    );
    expect(needs(r)).toEqual([{ kind: "engine", version: "2026.07.07" }]);
    expect(r).not.toHaveProperty("engine");
  });

  it("does not run on an engine of the right version in another folder", () => {
    const r = decideResume(
      readings({ save: save({ engineVersion: "2025.04.11" }) }),
    );
    expect(needs(r)).toEqual([
      { kind: "engine", version: "2025.04.11", elsewhere: true },
    ]);
    expect(r).toMatchObject({ canDownload: false });
  });

  it("finds no engine when none in the folder has the version", () => {
    const r = decideResume(readings({ targets: [B1] }));
    expect(needs(r)).toEqual([{ kind: "engine", version: "2026.11.08" }]);
    expect(r).toMatchObject({ canDownload: true });
  });

  it("does not count an engine that has not reported its version", () => {
    const unreported = engine("/a/e2/spring", "/a", "2026.11.08", false);
    const r = decideResume(readings({ targets: [unreported] }));
    expect(r.kind).toBe("needs");
  });

  it("says it is checking while an engine may be the one", () => {
    const unreported = engine("/a/e2/spring", "/a", "2026.11.08", false);
    expect(
      decideResume(readings({ targets: [unreported], engineChecking: true })),
    ).toEqual({ kind: "checking" });
  });

  it("says it is checking while the download catalogs are read", () => {
    expect(
      decideResume(readings({ targets: [B1], engineDownload: null })),
    ).toEqual({ kind: "checking" });
  });

  it("cannot be downloaded when no catalog has the engine", () => {
    expect(
      decideResume(readings({ targets: [B1], engineDownload: false })),
    ).toMatchObject({ kind: "needs", canDownload: false });
  });

  it("runs on the preferred engine when the version could not be read", () => {
    expect(
      decideResume(
        readings({ save: save({ engineVersion: undefined }), preferred: A1 }),
      ),
    ).toEqual({ kind: "ready", engine: A1 });
  });

  it("runs on the newest engine of the folder when the preferred one is in another", () => {
    expect(
      decideResume(
        readings({
          save: save({ engineVersion: undefined }),
          preferred: B1,
        }),
      ),
    ).toEqual({ kind: "ready", engine: A2 });
  });

  it("needs an engine when the version could not be read and the folder has none", () => {
    const r = decideResume(
      readings({ save: save({ engineVersion: undefined }), targets: [B1] }),
    );
    expect(r).toEqual({ kind: "noEngine" });
    expect(needsLabel(r)).toBe("Needs an engine");
  });
});

describe("decideResume: a .slsf", () => {
  const slsf = save({ format: "slsf", engineVersion: undefined });

  it("runs on the engine its record names, when that is installed", () => {
    expect(
      decideResume(
        readings({ save: slsf, recordEngine: "2026.08.01", preferred: A2 }),
      ),
    ).toEqual({ kind: "ready", engine: A1 });
  });

  it("runs on the preferred engine when the recorded engine is not installed", () => {
    expect(
      decideResume(
        readings({ save: slsf, recordEngine: "2024.01.01", preferred: A1 }),
      ),
    ).toEqual({ kind: "ready", engine: A1 });
  });

  it("runs on the preferred engine with no record", () => {
    expect(decideResume(readings({ save: slsf, preferred: A1 }))).toEqual({
      kind: "ready",
      engine: A1,
    });
  });

  it("does not hunt for an engine version it was never given", () => {
    const r = decideResume(
      readings({ save: save({ format: "slsf", engineVersion: "2025.04.11" }) }),
    );
    expect(r.kind).toBe("ready");
  });
});

describe("decideResume: the game and the map", () => {
  it("needs the game when it is not installed", () => {
    const r = decideResume(
      readings({ installed: { games: [], maps: ["Tumult"] } }),
    );
    expect(needs(r)).toEqual([{ kind: "game", name: "Metal Factions v2.58" }]);
    expect(r).toMatchObject({ engine: A2, canDownload: true });
  });

  it("needs the map when it is not installed", () => {
    const r = decideResume(
      readings({
        installed: { games: ["Metal Factions v2.58"], maps: [] },
      }),
    );
    expect(needs(r)).toEqual([{ kind: "map", name: "Tumult" }]);
  });

  it("names everything missing, engine first", () => {
    const r = decideResume(
      readings({
        targets: [B1],
        installed: { games: [], maps: [] },
      }),
    );
    expect(needs(r)?.map((n) => n.kind)).toEqual(["engine", "game", "map"]);
  });

  it("asks about neither until the scan has answered", () => {
    expect(decideResume(readings({ installed: null })).kind).toBe("ready");
  });

  it("asks about nothing a save does not name", () => {
    expect(
      decideResume(
        readings({
          save: save({ gameType: undefined, mapName: undefined }),
          installed: { games: [], maps: [] },
        }),
      ).kind,
    ).toBe("ready");
  });
});

describe("decideResume: a game the player watched", () => {
  it("cannot be resumed, whatever is installed", () => {
    expect(
      decideResume(readings({ save: save({ youTeam: undefined }) })),
    ).toEqual({ kind: "watched" });
  });
});

describe("what a save needs, said", () => {
  const line = (over: Partial<SaveResumeReadings>) => {
    const r = decideResume(readings(over));
    if (r.kind !== "needs") throw new Error(`not needs: ${r.kind}`);
    return needLine(r);
  };

  it("names the engine", () => {
    expect(line({ targets: [B1] })).toBe(
      "Saved with engine 2026.11.08, which is not installed.",
    );
  });

  it("says the engine cannot be downloaded", () => {
    expect(line({ targets: [B1], engineDownload: false })).toBe(
      "Saved with engine 2026.11.08, which is not installed and cannot be downloaded here.",
    );
  });

  it("names the game and the map", () => {
    expect(line({ installed: { games: [], maps: ["Tumult"] } })).toBe(
      "Needs the game Metal Factions v2.58.",
    );
    expect(
      line({ installed: { games: ["Metal Factions v2.58"], maps: [] } }),
    ).toBe("Needs the map Tumult.");
  });

  it("names them all when more than one is missing", () => {
    expect(line({ targets: [B1], installed: { games: [], maps: [] } })).toBe(
      "Saved with engine 2026.11.08, which is not installed. Needs the game Metal Factions v2.58. Needs the map Tumult.",
    );
  });

  it("gives a card one label for each kind of need", () => {
    const label = (over: Partial<SaveResumeReadings>) =>
      needsLabel(decideResume(readings(over)));
    expect(label({ targets: [B1] })).toBe("Needs an engine");
    expect(label({ installed: { games: [], maps: ["Tumult"] } })).toBe(
      "Needs the game",
    );
    expect(
      label({ installed: { games: ["Metal Factions v2.58"], maps: [] } }),
    ).toBe("Needs the map");
    expect(label({ installed: { games: [], maps: [] } })).toBe(
      "Needs downloads",
    );
    expect(label({})).toBeUndefined();
  });

  it("greys a card for everything but a save that can resume or is being checked", () => {
    expect(cannotResume({ kind: "ready", engine: A1 })).toBe(false);
    expect(cannotResume({ kind: "checking" })).toBe(false);
    expect(cannotResume({ kind: "watched" })).toBe(true);
    expect(cannotResume({ kind: "noEngine" })).toBe(true);
    expect(cannotResume({ kind: "needs", needs: [], canDownload: true })).toBe(
      true,
    );
  });
});

describe("the requirements a download asks for", () => {
  it("builds one requirement for each need, with the engine as an exact version", () => {
    const reqs = saveRequirements([
      { kind: "engine", version: "2025.04.11" },
      { kind: "game", name: "Metal Factions v2.58" },
      { kind: "map", name: "Tumult" },
    ]);
    expect(reqs.map((r) => [r.kind, r.label])).toEqual([
      ["engine", "2025.04.11"],
      ["game", "Metal Factions v2.58"],
      ["map", "Tumult"],
    ]);
    const snapshot = (engineVersions: string[]) => ({
      games: [],
      maps: [],
      engineVersions,
    });
    expect(reqs[0].isInstalled(snapshot(["2025.04.11"]))).toBe(true);
    expect(reqs[0].isInstalled(snapshot(["2025.04.12"]))).toBe(false);
  });

  it("names an engine only for a .ssf that records its version", () => {
    expect(saveEngineRequirements(save()).map((r) => r.label)).toEqual([
      "2026.11.08",
    ]);
    expect(saveEngineRequirements(save({ engineVersion: undefined }))).toEqual(
      [],
    );
    expect(saveEngineRequirements(save({ format: "slsf" }))).toEqual([]);
  });
});
