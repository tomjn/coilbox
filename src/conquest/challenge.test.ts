import { describe, expect, it } from "vitest";
import { encodeChallenge } from "../challenge/code";
import {
  challengeSettingsFromGalaxy,
  decodeConquestChallenge,
  encodeConquestChallenge,
  galaxyFromChallenge,
  optionsFromChallenge,
  parseConquestChallengeSettings,
  substitutedMapCount,
} from "./challenge";
import { type GenerateOptions, generateGalaxy } from "./generate";
import { generateMap } from "./mapStyle";
import { labelLandMasses } from "./terrainGen";
import { generatedTerrain } from "./territories";

const maps = Array.from({ length: 12 }, (_, i) => ({
  name: `Map ${i}`,
  width: 4 + i,
  height: 4 + i,
}));

const base: GenerateOptions = {
  seed: 4242,
  game: { shortname: "TG" },
  maps,
  nodeCount: 20,
  factionCount: 2,
  layout: "spiral",
  skin: "theatre",
  startingSystems: 2,
  fogOfWar: true,
  id: "generated-4242",
  title: "TG Conquest",
};

describe("conquest challenge codec", () => {
  it("carries a threat level through a code, and plays it at the code's level", () => {
    const hard = generateGalaxy({ ...base, threatLevel: 3 }, "t0");
    const decoded = decodeConquestChallenge(
      encodeConquestChallenge(hard) as string,
    );
    if (!decoded.ok) throw new Error("expected a successful decode");
    expect(decoded.settings.threatLevel).toBe(3);
    const rebuilt = galaxyFromChallenge(
      decoded.settings,
      { maps, names: undefined },
      hard.id,
      "t0",
    );
    expect(rebuilt.factions.map((f) => f.aggression)).toEqual(
      hard.factions.map((f) => f.aggression),
    );
    expect(rebuilt.generated?.threatLevel).toBe(3);
  });

  it("carries a 160 system galaxy through a code, with every system's map", () => {
    const galaxy = generateGalaxy({ ...base, nodeCount: 160 }, "t0");
    const decoded = decodeConquestChallenge(
      encodeConquestChallenge(galaxy) as string,
    );
    if (!decoded.ok) throw new Error("expected a successful decode");
    expect(decoded.settings.nodeCount).toBe(160);
    expect(Object.keys(decoded.settings.nodeMaps ?? {})).toHaveLength(160);
    const rebuilt = galaxyFromChallenge(
      decoded.settings,
      { maps, names: undefined },
      galaxy.id,
      "t0",
    );
    expect(rebuilt.nodes).toHaveLength(160);
    expect(rebuilt.nodes.map((n) => n.battle.mapName)).toEqual(
      galaxy.nodes.map((n) => n.battle.mapName),
    );
  });

  it("clamps a size a code makes up to 160, and leaves 80 as it was", () => {
    const settings = challengeSettingsFromGalaxy(generateGalaxy(base, "t0"));
    const decode = (nodeCount: number) => {
      const out = decodeConquestChallenge(
        encodeChallenge("conquest", { ...settings, nodeCount }),
      );
      if (!out.ok) throw new Error("expected a successful decode");
      return out.settings.nodeCount;
    };
    expect(decode(80)).toBe(80);
    expect(decode(81)).toBe(81);
    expect(decode(5000)).toBe(160);
    expect(decode(1)).toBe(5);
  });

  it("carries a centre start through a code, and rebuilds the same galaxy", () => {
    const galaxy = generateGalaxy({ ...base, startPosition: "centre" }, "t0");
    const decoded = decodeConquestChallenge(
      encodeConquestChallenge(galaxy) as string,
    );
    if (!decoded.ok) throw new Error("expected a successful decode");
    expect(decoded.settings.startPosition).toBe("centre");
    const rebuilt = galaxyFromChallenge(
      decoded.settings,
      { maps, names: undefined },
      galaxy.id,
      "t0",
    );
    expect(rebuilt.nodes.map((n) => [n.pos, n.owner])).toEqual(
      galaxy.nodes.map((n) => [n.pos, n.owner]),
    );
    expect(rebuilt.generated?.startPosition).toBe("centre");
  });

  it("writes nothing into a default start code, so the code is the one it was", () => {
    expect(
      encodeConquestChallenge(
        generateGalaxy({ ...base, startPosition: undefined }, "t0"),
      ),
    ).toBe(encodeConquestChallenge(generateGalaxy(base, "t0")));
  });

  it("reads a start position a code makes up as the default", () => {
    const settings = challengeSettingsFromGalaxy(generateGalaxy(base, "t0"));
    for (const startPosition of ["west", 1, "CENTRE", null]) {
      const code = encodeChallenge("conquest", { ...settings, startPosition });
      const out = decodeConquestChallenge(code);
      if (!out.ok) throw new Error("expected a successful decode");
      expect(out.settings.startPosition, String(startPosition)).toBeUndefined();
    }
  });

  it("writes no level into a level 0 code, so the code is the one it was", () => {
    const galaxy = generateGalaxy({ ...base, threatLevel: 0 }, "t0");
    expect(encodeConquestChallenge(galaxy)).toBe(
      encodeConquestChallenge(generateGalaxy(base, "t0")),
    );
  });

  it("clamps a level a code makes up to the top level and reads junk as 0", () => {
    const decode = (threatLevel: unknown) => {
      const settings = challengeSettingsFromGalaxy(generateGalaxy(base, "t0"));
      const code = encodeChallenge("conquest", { ...settings, threatLevel });
      const out = decodeConquestChallenge(code);
      if (!out.ok) throw new Error("expected a successful decode");
      return out.settings.threatLevel;
    };
    expect(decode(99)).toBe(3);
    expect(decode("2")).toBeUndefined();
    expect(decode(-4)).toBeUndefined();
  });

  it("encodes a generated galaxy and decodes back to equivalent settings", () => {
    const galaxy = generateGalaxy(base, "t0");
    const code = encodeConquestChallenge(galaxy);
    expect(code).not.toBeNull();
    const result = decodeConquestChallenge(code as string);
    expect(result).toEqual({
      ok: true,
      settings: challengeSettingsFromGalaxy(galaxy),
    });
  });

  it("returns null for a galaxy with no generation knobs (authored/bundled)", () => {
    const galaxy = generateGalaxy(base, "t0");
    const { generated: _generated, ...authored } = galaxy;
    expect(encodeConquestChallenge(authored)).toBeNull();
  });

  it("recreates an identical galaxy from a decoded challenge", () => {
    const galaxy = generateGalaxy(base, "t0");
    const code = encodeConquestChallenge(galaxy);
    const result = decodeConquestChallenge(code as string);
    if (!result.ok) throw new Error("expected a successful decode");
    const options = optionsFromChallenge(
      result.settings,
      { maps, names: undefined },
      "generated-4242",
    );
    const recreated = generateGalaxy(options, "t1");
    // Everything the player sees should match; only createdAt/updatedAt (the
    // import timestamp) legitimately differs.
    expect(recreated.nodes).toEqual(galaxy.nodes);
    expect(recreated.links).toEqual(galaxy.links);
    expect(recreated.factions).toEqual(galaxy.factions);
    expect(recreated.generated).toEqual(galaxy.generated);
  });

  it("produces a different galaxy for a different seed", () => {
    const a = generateGalaxy(base, "t0");
    const b = generateGalaxy({ ...base, seed: 9999 }, "t0");
    const codeA = decodeConquestChallenge(encodeConquestChallenge(a) as string);
    const codeB = decodeConquestChallenge(encodeConquestChallenge(b) as string);
    expect(codeA).not.toEqual(codeB);
  });

  it("rejects malformed input", () => {
    expect(decodeConquestChallenge("not-a-real-code").ok).toBe(false);
    expect(decodeConquestChallenge("").ok).toBe(false);
  });

  it("rejects a truncated code", () => {
    const galaxy = generateGalaxy(base, "t0");
    const code = encodeConquestChallenge(galaxy) as string;
    const result = decodeConquestChallenge(code.slice(0, code.length - 6));
    expect(result.ok).toBe(false);
  });

  it("names the map every system uses", () => {
    const galaxy = generateGalaxy(base, "t0");
    const settings = challengeSettingsFromGalaxy(galaxy);
    expect(settings?.nodeMaps).toEqual(
      Object.fromEntries(galaxy.nodes.map((n) => [n.id, n.battle.mapName])),
    );
  });

  it("shares the map a system should have used, not its local stand-in", () => {
    const galaxy = generateGalaxy(base, "t0");
    const substituted = {
      ...galaxy,
      nodes: galaxy.nodes.map((n, i) =>
        i === 0
          ? {
              ...n,
              battle: {
                ...n.battle,
                mapName: "Stand-in",
                mapSubstitutedFrom: "Map 7",
              },
            }
          : n,
      ),
    };
    expect(challengeSettingsFromGalaxy(substituted)?.nodeMaps?.["node-0"]).toBe(
      "Map 7",
    );
  });

  it("rebuilds the same maps on an install with a different map pool", () => {
    const galaxy = generateGalaxy(base, "t0");
    const code = encodeConquestChallenge(galaxy) as string;
    const result = decodeConquestChallenge(code);
    if (!result.ok) throw new Error("expected a successful decode");
    // A second machine holding the same maps plus a pile of others, which on
    // its own would shift every tier and hand most systems a different map.
    const theirs = [
      ...Array.from({ length: 20 }, (_, i) => ({
        name: `Their Map ${i}`,
        width: 2 + i,
        height: 2 + i,
      })),
      ...maps,
    ];
    const rebuilt = galaxyFromChallenge(
      result.settings,
      { maps: theirs, names: undefined },
      "generated-4242",
      "t1",
    );
    for (const [i, node] of rebuilt.nodes.entries()) {
      expect(node.battle.mapName).toBe(galaxy.nodes[i].battle.mapName);
    }
    // And this is not the seed doing the work: resolving the maps locally the
    // way coilbox used to is what put the two players on different ground.
    const localDraw = generateGalaxy(
      { ...base, maps: theirs, seed: result.settings.seed },
      "t1",
    );
    expect(localDraw.nodes.map((n) => n.battle.mapName)).not.toEqual(
      galaxy.nodes.map((n) => n.battle.mapName),
    );
  });

  it("marks a system whose named map the recipient does not have", () => {
    const galaxy = generateGalaxy(base, "t0");
    const wanted = galaxy.nodes[0].battle.mapName;
    const code = encodeConquestChallenge(galaxy) as string;
    const result = decodeConquestChallenge(code);
    if (!result.ok) throw new Error("expected a successful decode");
    const theirs = maps.filter((m) => m.name !== wanted);
    const rebuilt = galaxyFromChallenge(
      result.settings,
      { maps: theirs, names: undefined },
      "generated-4242",
      "t1",
    );
    expect(rebuilt.nodes[0].battle.mapName).not.toBe(wanted);
    expect(rebuilt.nodes[0].battle.mapSubstitutedFrom).toBe(wanted);
    expect(substitutedMapCount(rebuilt)).toBeGreaterThan(0);
  });

  it("opens a challenge shared before maps were named", () => {
    const galaxy = generateGalaxy(base, "t0");
    const settings = challengeSettingsFromGalaxy(galaxy);
    if (!settings) throw new Error("expected shareable settings");
    const { nodeMaps: _named, ...old } = settings;
    const code = encodeChallenge("conquest", old);
    const result = decodeConquestChallenge(code);
    if (!result.ok) throw new Error("expected a successful decode");
    expect(result.settings.nodeMaps).toBeUndefined();
    const rebuilt = galaxyFromChallenge(
      result.settings,
      { maps, names: undefined },
      "generated-4242",
      "t1",
    );
    // Same install, so the local draw still lands on the original maps.
    expect(rebuilt.nodes.map((n) => n.battle.mapName)).toEqual(
      galaxy.nodes.map((n) => n.battle.mapName),
    );
    expect(substitutedMapCount(rebuilt)).toBe(0);
  });

  it("names every system and every faction, player first", () => {
    const galaxy = generateGalaxy(
      {
        ...base,
        names: {
          starNames: ["Sol", "Luyten", "Ross 128"],
          factions: [
            { name: "Arm", color: "#22aa44", side: "ARM" },
            { name: "Cortex", color: "#cc2244", side: "COR" },
          ],
        },
      },
      "t0",
    );
    const settings = challengeSettingsFromGalaxy(galaxy);
    expect(settings?.nodeNames).toEqual(
      Object.fromEntries(galaxy.nodes.map((n) => [n.id, n.name])),
    );
    expect(settings?.factions).toEqual([
      { name: "Arm", color: "#22aa44", side: "ARM" },
      { name: "Cortex", color: "#cc2244", side: "COR" },
      { name: galaxy.factions[2].name, color: galaxy.factions[2].color },
    ]);
    // The player is the first of them, on any install, which is what lets a
    // reader line them up by position.
    expect(galaxy.factions[0].id).toBe(galaxy.playerFactionId);
  });

  it("rebuilds the same names on an install with different naming pools", () => {
    const galaxy = generateGalaxy(
      { ...base, names: { starNames: ["Sol", "Luyten", "Ross 128"] } },
      "t0",
    );
    const result = decodeConquestChallenge(
      encodeConquestChallenge(galaxy) as string,
    );
    if (!result.ok) throw new Error("expected a successful decode");
    expect(result.settings.nodeNames).toEqual(
      Object.fromEntries(galaxy.nodes.map((n) => [n.id, n.name])),
    );
    // And this is not the seed doing the work. Generating with the recipient's
    // own pools is what gave the same stars different names.
    const theirs = { starNames: ["Wolf", "Kapteyn"] };
    const localDraw = generateGalaxy({ ...base, names: theirs }, "t1");
    expect(localDraw.nodes.map((n) => n.name)).not.toEqual(
      galaxy.nodes.map((n) => n.name),
    );
    // Importing the challenge on that same install reconciles the names back
    // to the ones the challenge shared, rather than stopping at the round-trip.
    const rebuilt = galaxyFromChallenge(
      result.settings,
      { maps, names: theirs },
      "generated-4242",
      "t1",
    );
    expect(rebuilt.nodes.map((n) => n.name)).toEqual(
      galaxy.nodes.map((n) => n.name),
    );
  });

  it("rebuilds the same factions on an install with different lore factions", () => {
    const galaxy = generateGalaxy(
      {
        ...base,
        names: {
          factions: [
            { name: "Arm", color: "#22aa44", side: "ARM" },
            { name: "Cortex", color: "#cc2244", side: "COR" },
          ],
        },
      },
      "t0",
    );
    const result = decodeConquestChallenge(
      encodeConquestChallenge(galaxy) as string,
    );
    if (!result.ok) throw new Error("expected a successful decode");
    // A second install with its own lore factions, which on its own would hand
    // the same seed a different name, colour and side for every faction.
    const theirs = {
      factions: [
        { name: "Legion", color: "#111111", side: "LEGION" },
        { name: "Empire", color: "#222222", side: "EMPIRE" },
      ],
    };
    const localDraw = generateGalaxy(
      { ...base, names: theirs, seed: result.settings.seed },
      "t1",
    );
    expect(localDraw.factions.map((f) => f.name)).not.toEqual(
      galaxy.factions.map((f) => f.name),
    );
    const rebuilt = galaxyFromChallenge(
      result.settings,
      { maps, names: theirs },
      "generated-4242",
      "t1",
    );
    expect(
      rebuilt.factions.map(({ name, color, side }) => ({
        name,
        color,
        side,
      })),
    ).toEqual(
      galaxy.factions.map(({ name, color, side }) => ({ name, color, side })),
    );
  });

  it("honours the challenge's side verbatim, since this install cannot check it against installed sides at import time", () => {
    const galaxy = generateGalaxy(
      {
        ...base,
        names: {
          factions: [
            { name: "Arm", color: "#22aa44", side: "NOT-A-REAL-SIDE" },
          ],
        },
      },
      "t0",
    );
    const result = decodeConquestChallenge(
      encodeConquestChallenge(galaxy) as string,
    );
    if (!result.ok) throw new Error("expected a successful decode");
    const rebuilt = galaxyFromChallenge(
      result.settings,
      { maps, names: undefined },
      "generated-4242",
      "t1",
    );
    expect(rebuilt.factions[0].side).toBe("NOT-A-REAL-SIDE");
  });

  it("keeps a faction's locally resolved name and colour when the challenge names none for that slot", () => {
    const galaxy = generateGalaxy(base, "t0");
    const settings = challengeSettingsFromGalaxy(galaxy);
    if (!settings) throw new Error("expected shareable settings");
    const withGap = {
      ...settings,
      factions: [{ name: "" }, { name: "Cortex", color: "#cc2244" }],
    };
    const rebuilt = galaxyFromChallenge(
      withGap,
      { maps, names: undefined },
      "generated-4242",
      "t1",
    );
    // The first faction names nothing, so it keeps this install's own draw...
    expect(rebuilt.factions[0].name).toBe(galaxy.factions[0].name);
    expect(rebuilt.factions[0].color).toBe(galaxy.factions[0].color);
    // ...but the second is overridden by what the challenge named.
    expect(rebuilt.factions[1].name).toBe("Cortex");
    expect(rebuilt.factions[1].color).toBe("#cc2244");
  });

  it("opens a challenge shared before names were published", () => {
    const galaxy = generateGalaxy(base, "t0");
    const settings = challengeSettingsFromGalaxy(galaxy);
    if (!settings) throw new Error("expected shareable settings");
    const { nodeNames: _n, factions: _f, ...old } = settings;
    const result = decodeConquestChallenge(encodeChallenge("conquest", old));
    if (!result.ok) throw new Error("expected a successful decode");
    expect(result.settings.nodeNames).toBeUndefined();
    expect(result.settings.factions).toBeUndefined();
    expect(
      galaxyFromChallenge(
        result.settings,
        { maps, names: undefined },
        "generated-4242",
        "t1",
      ).nodes.map((n) => n.name),
    ).toEqual(galaxy.nodes.map((n) => n.name));
  });

  it("keeps a nameless faction in its own slot", () => {
    // Closing the gap would hand the second faction's name to the third, which
    // is worse than a challenge that names nobody.
    const settings = challengeSettingsFromGalaxy(generateGalaxy(base, "t0"));
    if (!settings) throw new Error("expected shareable settings");
    const result = decodeConquestChallenge(
      encodeChallenge("conquest", {
        ...settings,
        factions: [
          { name: "Arm" },
          { colour: "wrong key" },
          { name: "Legion" },
        ],
      }),
    );
    if (!result.ok) throw new Error("expected a successful decode");
    expect(result.settings.factions?.map((f) => f.name)).toEqual([
      "Arm",
      "",
      "Legion",
    ]);
  });

  it("ignores factions that are not a list of factions", () => {
    const settings = challengeSettingsFromGalaxy(generateGalaxy(base, "t0"));
    if (!settings) throw new Error("expected shareable settings");
    for (const factions of ["Arm", 7, null, [], [null, 4]]) {
      const result = decodeConquestChallenge(
        encodeChallenge("conquest", { ...settings, factions }),
      );
      if (!result.ok) throw new Error("expected a successful decode");
      expect(result.settings.factions, String(factions)).toBeUndefined();
    }
  });

  it("stays small enough to paste for the biggest galaxy coilbox makes", () => {
    const big = generateGalaxy(
      {
        ...base,
        nodeCount: 80,
        // Map names as long as the longest real ones in circulation.
        maps: Array.from({ length: 40 }, (_, i) => ({
          name: `All That Glitters Remake Reforged v1.${i}`,
          width: 8 + i,
          height: 8 + i,
        })),
      },
      "t0",
    );
    const code = encodeConquestChallenge(big) as string;
    expect(code.length).toBeLessThan(4096);
  });

  it("carries the planet through a code", () => {
    const galaxy = generateMap(
      { ...base, skin: "territories", layout: "continent", planet: "ice" },
      "t0",
    );
    const decoded = decodeConquestChallenge(
      encodeConquestChallenge(galaxy) as string,
    );
    if (!decoded.ok) throw new Error("expected a successful decode");
    expect(decoded.settings.planet).toBe("ice");
    expect(
      optionsFromChallenge(decoded.settings, { maps, names: undefined }, "x")
        .planet,
    ).toBe("ice");
  });

  it("reads a code with no planet as it always did", () => {
    const decoded = decodeConquestChallenge(
      encodeConquestChallenge(generateGalaxy(base, "t0")) as string,
    );
    if (!decoded.ok) throw new Error("expected a successful decode");
    expect(decoded.settings.planet).toBeUndefined();
    expect("planet" in decoded.settings).toBe(false);
  });

  for (const planet of ["volcanic", "acid"] as const) {
    for (const layout of ["archipelago", "continents"] as const) {
      it(`builds one continent from a ${planet} code that names ${layout}`, () => {
        const galaxy = generateMap(
          { ...base, skin: "territories", layout, planet },
          "t0",
        );
        const decoded = decodeConquestChallenge(
          encodeConquestChallenge(galaxy) as string,
        );
        if (!decoded.ok) throw new Error("expected a successful decode");
        const build = () =>
          galaxyFromChallenge(
            decoded.settings,
            { maps, names: undefined },
            galaxy.id,
            "t0",
          );
        const doc = build();
        expect(doc).toEqual(build());
        const terrain = generatedTerrain(doc);
        if (!terrain) throw new Error("expected generated terrain");
        expect(labelLandMasses(terrain).sizes).toHaveLength(1);
      });
    }
  }

  it("reads a code with an unknown planet as having none", () => {
    const galaxy = generateMap(
      { ...base, skin: "territories", layout: "continent", planet: "ice" },
      "t0",
    );
    const settings = challengeSettingsFromGalaxy(galaxy);
    const parsed = parseConquestChallengeSettings({
      ...settings,
      planet: "pluto",
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.planet).toBeUndefined();
    expect("planet" in (parsed ?? {})).toBe(false);
  });

  it("carries a globe through a code", () => {
    const galaxy = generateMap(
      { ...base, skin: "territories", projection: "globe" },
      "t0",
    );
    const decoded = decodeConquestChallenge(
      encodeConquestChallenge(galaxy) as string,
    );
    if (!decoded.ok) throw new Error("expected a successful decode");
    expect(decoded.settings.projection).toBe("globe");
    const rebuilt = galaxyFromChallenge(
      decoded.settings,
      { maps, names: undefined },
      galaxy.id,
      "t0",
    );
    expect(rebuilt.terrain?.projection).toBe("globe");
    expect(rebuilt.generated?.projection).toBe("globe");
  });

  it("leaves a flat map's code without a projection", () => {
    const galaxy = generateMap({ ...base, skin: "territories" }, "t0");
    const settings = challengeSettingsFromGalaxy(galaxy);
    expect(settings).not.toHaveProperty("projection");
    for (const projection of ["flat", "cube"]) {
      expect(
        parseConquestChallengeSettings({ ...settings, projection }),
      ).not.toHaveProperty("projection");
    }
  });

  it("rejects a code for a different challenge kind", async () => {
    const { encodeChallenge } = await import("../challenge/code");
    const code = encodeChallenge("warpath", {
      seed: 1,
      game: { shortname: "x" },
    });
    expect(decodeConquestChallenge(code).ok).toBe(false);
  });
});
