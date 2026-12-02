import { describe, expect, it } from "vitest";
import type { Container, ContainerKind } from "@/container/container";
import { RENDER_BLEED_SQUARES, renderFrame } from "./assets/vocabulary";
import {
  type BlueprintShape,
  BUILDING_GAP,
  blueprintSheet,
  pictureBox,
  planLabel,
  readPreview,
} from "./preview";

function container(kind: ContainerKind, payload: unknown): Container {
  return {
    format: "coilbox",
    container: 1,
    kind,
    kindVersion: 1,
    payload,
  };
}

/** Settings a real conquest challenge carries, which is the least the
 * generator will accept. */
const CONQUEST = {
  seed: 12345,
  title: "A shared galaxy",
  game: { shortname: "sf" },
  nodeCount: 20,
  factionCount: 2,
  layout: "spiral",
};

/** Settings a real warpath challenge carries, which is the least the
 * generator will accept. */
const WARPATH = {
  seed: 7,
  length: "long",
  difficulty: 3,
  ascension: 2,
  game: { shortname: "sf" },
  factionId: "arm",
};

describe("readPreview", () => {
  it("groups a preset's participants into ally teams", () => {
    const preview = readPreview(
      container("preset", {
        gameName: "Splinter Faction 1.0",
        mapName: "Somewhere",
        participants: [
          {
            id: "p0",
            kind: "you",
            name: "tomjn",
            side: "ARM",
            color: [1, 0, 0],
            allyTeam: 0,
          },
          {
            id: "p1",
            kind: "ai",
            ai: { shortName: "BARb", name: "BARbarian" },
            side: "__random__",
            color: [0, 0.5, 1],
            allyTeam: 1,
          },
          {
            id: "p2",
            kind: "ai",
            ai: { shortName: "BARb" },
            side: "",
            color: [0, 1, 0],
            allyTeam: 1,
          },
        ],
      }),
    );

    expect(preview).toEqual({
      kind: "preset",
      playing: 3,
      teams: [
        {
          allyTeam: 0,
          members: [
            { id: "p0", label: "tomjn", side: "ARM", color: "rgb(255 0 0)" },
          ],
        },
        {
          allyTeam: 1,
          members: [
            {
              id: "p1",
              label: "BARbarian",
              side: "Random",
              color: "rgb(0 128 255)",
            },
            { id: "p2", label: "BARb", side: null, color: "rgb(0 255 0)" },
          ],
        },
      ],
    });
  });

  it("names an AI-less slot rather than leaving it blank", () => {
    const preview = readPreview(
      container("preset", {
        participants: [{ kind: "ai", allyTeam: 0, color: [0, 0, 0] }],
      }),
    );
    // No participant id in the payload, so the row is identified by position.
    expect(preview).toMatchObject({
      teams: [{ members: [{ id: "slot-0", label: "Open slot" }] }],
    });
  });

  it("has nothing to show for a preset where nobody is playing", () => {
    const preview = readPreview(
      container("preset", {
        participants: [{ kind: "you", spectator: true, allyTeam: 0 }],
      }),
    );
    expect(preview).toBeNull();
  });

  it("reads what a setup pack installs, sort by sort", () => {
    const preview = readPreview(
      container("setup-pack", {
        game: { name: "Splinter Faction 1.0" },
        engineVersion: "105.1.1",
        maps: ["Comet Catcher Redux", "Supreme Isthmus"],
      }),
    );
    expect(preview).toEqual({
      kind: "setup-pack",
      games: ["Splinter Faction 1.0"],
      engine: "105.1.1",
      maps: ["Comet Catcher Redux", "Supreme Isthmus"],
      blueprints: [],
    });
  });

  it("reads a pack that pins no engine as pinning none", () => {
    const preview = readPreview(
      container("setup-pack", {
        game: { name: "BAR" },
        engineVersion: ".spring",
        maps: ["Comet Catcher Redux"],
      }),
    );
    expect(preview).toEqual({
      kind: "setup-pack",
      games: ["BAR"],
      engine: null,
      maps: ["Comet Catcher Redux"],
      blueprints: [],
    });
  });

  it("has nothing to show for a pack that names nothing", () => {
    expect(readPreview(container("setup-pack", { maps: [] }))).toBeNull();
  });

  it("lists every game a collection pack names, not just one", () => {
    const preview = readPreview(
      container("setup-pack", {
        games: [{ name: "Splinter Faction 1.0" }, { name: "BAR" }],
        maps: ["Comet Catcher Redux"],
      }),
    );
    expect(preview).toMatchObject({
      games: ["Splinter Faction 1.0", "BAR"],
      maps: ["Comet Catcher Redux"],
    });
  });

  it("previews a pack that names only games", () => {
    const preview = readPreview(
      container("setup-pack", { games: [{ name: "BAR" }] }),
    );
    expect(preview).toEqual({
      kind: "setup-pack",
      games: ["BAR"],
      engine: null,
      maps: [],
      blueprints: [],
    });
  });

  it("previews a pack that names only maps", () => {
    const preview = readPreview(
      container("setup-pack", {
        maps: ["Comet Catcher Redux", "Supreme Isthmus"],
      }),
    );
    expect(preview).toEqual({
      kind: "setup-pack",
      games: [],
      engine: null,
      maps: ["Comet Catcher Redux", "Supreme Isthmus"],
      blueprints: [],
    });
  });

  it("names and draws each blueprint a pack carries", () => {
    const preview = readPreview(
      container("setup-pack", {
        games: [{ name: "BAR" }],
        blueprints: [
          {
            name: "Opening solars",
            game: { name: "BAR test-1", shortname: "BYAR" },
            buildings: [
              { def: "armsolar", offset: { x: 0, z: 0 }, facing: 0 },
              { def: "armlab", offset: { x: 96, z: 0 }, facing: 1 },
            ],
            footprints: { armsolar: { x: 4, z: 4 }, armlab: { x: 8, z: 6 } },
          },
          { name: "Nothing yet", buildings: [], footprints: {} },
          { name: "Damaged", buildings: "no" },
        ],
      }),
    );
    if (preview?.kind !== "setup-pack") throw new Error("expected a pack");
    expect(preview.blueprints.map((b) => b.name)).toEqual([
      "Opening solars",
      "Nothing yet",
    ]);
    expect(preview.blueprints[0].layout?.squares).toHaveLength(2);
    expect(preview.blueprints[1].layout).toBeNull();
    // Carried so the pack page can colour each layout from its own game.
    expect(preview.blueprints[0].game).toEqual({
      name: "BAR test-1",
      shortname: "BYAR",
    });
    expect(preview.blueprints[1].game).toBeUndefined();
  });

  it("names a map a pack lists twice once, and drops the blanks", () => {
    expect(
      readPreview(
        container("setup-pack", {
          maps: ["Supreme Isthmus", "", "Supreme Isthmus", 7],
        }),
      ),
    ).toEqual({
      kind: "setup-pack",
      games: [],
      engine: null,
      maps: ["Supreme Isthmus"],
      blueprints: [],
    });
  });

  it("rebuilds a conquest challenge's galaxy from its seed", () => {
    const preview = readPreview(
      container("challenge", { mode: "conquest", settings: CONQUEST }),
    );
    expect(preview).toMatchObject({
      kind: "challenge",
      stats: [
        { label: "Systems", value: "20" },
        { label: "Enemies", value: "2" },
        { label: "Layout", value: "spiral" },
      ],
    });
    if (preview?.kind !== "challenge" || !preview.galaxy) {
      throw new Error("expected a galaxy");
    }
    const { systems, lanes, factionColors } = preview.galaxy;
    expect(systems).toHaveLength(20);
    expect(lanes.length).toBeGreaterThan(0);
    // Player plus its enemies, and every system fitted into the unit square.
    expect(factionColors).toHaveLength(3);
    for (const s of systems) {
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThanOrEqual(1);
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.y).toBeLessThanOrEqual(1);
    }
    expect(systems.some((s) => s.capital)).toBe(true);
    expect(systems.some((s) => s.faction === null)).toBe(true);
  });

  it("draws a galaxy and a theatre as points, with no land", () => {
    for (const skin of [undefined, "galaxy", "theatre"]) {
      const preview = readPreview(
        container("challenge", {
          mode: "conquest",
          settings: { ...CONQUEST, skin },
        }),
      );
      if (preview?.kind !== "challenge" || !preview.galaxy) {
        throw new Error("expected a galaxy");
      }
      expect(preview.galaxy.skin).toBe(skin ?? "galaxy");
      expect(preview.galaxy.land).toBeUndefined();
    }
  });

  it("draws a Territories challenge as provinces on its own land (issue #3507)", () => {
    const preview = readPreview(
      container("challenge", {
        mode: "conquest",
        settings: { ...CONQUEST, skin: "territories" },
      }),
    );
    expect(preview).toMatchObject({
      stats: [{ label: "Provinces", value: "20" }, {}, {}],
    });
    if (preview?.kind !== "challenge" || !preview.galaxy?.land) {
      throw new Error("expected a land map");
    }
    const { skin, systems, lanes, land } = preview.galaxy;
    expect(skin).toBe("territories");
    expect(systems).toHaveLength(20);
    // One outline for each province, every point inside the unit square.
    expect(land.outlines.map((o) => o.system)).toEqual(
      systems.map((_, i) => i),
    );
    for (const { ring } of land.outlines) {
      expect(ring.length).toBeGreaterThanOrEqual(3);
      for (const [x, y] of ring) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(1);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(1);
      }
    }
    // Every link is a border or a crossing, and the map has sea as well as land.
    expect(land.laneKinds).toHaveLength(lanes.length);
    expect(
      land.laneKinds.every((k) => k === "border" || k === "crossing"),
    ).toBe(true);
    const cells = land.runs.reduce((n, [, from, to]) => n + to - from + 1, 0);
    expect(cells).toBeGreaterThan(0);
    expect(cells).toBeLessThan(land.grid * land.grid);
  });

  it("draws a Cities challenge as cities on land, each one standing on it", () => {
    const preview = readPreview(
      container("challenge", {
        mode: "conquest",
        settings: { ...CONQUEST, skin: "cities" },
      }),
    );
    expect(preview).toMatchObject({
      stats: [{ label: "Cities", value: "20" }, {}, {}],
    });
    if (preview?.kind !== "challenge" || !preview.galaxy?.land) {
      throw new Error("expected a land map");
    }
    const { systems, land } = preview.galaxy;
    expect(land.outlines).toEqual([]);
    expect(land.laneKinds.every((k) => k === "road" || k === "crossing")).toBe(
      true,
    );
    // The generator puts land under every city, so each one is on or beside a
    // land cell of the coarser grid.
    const isLand = (row: number, col: number) =>
      land.runs.some(([r, from, to]) => r === row && col >= from && col <= to);
    for (const s of systems) {
      const col = Math.min(land.grid - 1, Math.floor(s.x * land.grid));
      const row = Math.min(land.grid - 1, Math.floor(s.y * land.grid));
      const near = [-1, 0, 1].some((dr) =>
        [-1, 0, 1].some((dc) => isLand(row + dr, col + dc)),
      );
      expect(near).toBe(true);
    }
  });

  it("draws a land style of real stars as the galaxy it falls back to", () => {
    const preview = readPreview(
      container("challenge", {
        mode: "conquest",
        settings: { ...CONQUEST, skin: "cities", layout: "realstars" },
      }),
    );
    expect(preview).toMatchObject({ stats: [{ label: "Systems" }, {}, {}] });
    if (preview?.kind !== "challenge" || !preview.galaxy) {
      throw new Error("expected a galaxy");
    }
    expect(preview.galaxy.skin).toBe("galaxy");
    expect(preview.galaxy.land).toBeUndefined();
  });

  it("draws the same galaxy every time, because the seed decides it", () => {
    const once = readPreview(
      container("challenge", { mode: "conquest", settings: CONQUEST }),
    );
    const again = readPreview(
      container("challenge", { mode: "conquest", settings: CONQUEST }),
    );
    expect(once).toEqual(again);
  });

  it("has nothing to show for conquest settings it cannot read", () => {
    const preview = readPreview(
      container("challenge", {
        mode: "conquest",
        settings: { seed: "not a number", title: "x" },
      }),
    );
    expect(preview).toBeNull();
  });

  it("rebuilds a warpath challenge's run from its seed", () => {
    const preview = readPreview(
      container("challenge", { mode: "warpath", settings: WARPATH }),
    );
    expect(preview).toMatchObject({
      kind: "challenge",
      galaxy: null,
      stats: [
        { label: "Length", value: "long" },
        { label: "Difficulty", value: "3" },
        { label: "Ascension", value: "2" },
      ],
    });
    if (preview?.kind !== "challenge" || !preview.run) {
      throw new Error("expected a run");
    }
    const { steps, routes, columns } = preview.run;
    // "long" is 13 columns in the generator.
    expect(columns).toBe(13);
    expect(steps.length).toBeGreaterThan(0);
    expect(routes.length).toBeGreaterThan(0);
    expect(steps[0].type).toBe("start");
    expect(steps.at(-1)?.type).toBe("boss");
    for (const step of steps) {
      expect(step.x).toBeGreaterThanOrEqual(0);
      expect(step.x).toBeLessThanOrEqual(1);
      expect(step.y).toBeGreaterThanOrEqual(0);
      expect(step.y).toBeLessThanOrEqual(1);
    }
  });

  it.each(["cities", "territories"])(
    "draws a warpath run across a generated %s map on its land (issue #3582)",
    (style) => {
      const preview = readPreview(
        container("challenge", {
          mode: "warpath",
          settings: {
            ...WARPATH,
            length: "quick",
            map: { source: "generated", style, seed: 11, nodeCount: 12 },
          },
        }),
      );
      if (preview?.kind !== "challenge" || !preview.run?.land) {
        throw new Error("expected a run on land");
      }
      const { steps, routes, land } = preview.run;
      expect(land.land?.runs.length).toBeGreaterThan(0);
      expect(land.skin).toBe(style);
      expect(steps[0].type).toBe("start");
      expect(steps.at(-1)?.type).toBe("boss");
      expect(routes.length).toBeGreaterThan(0);
      // Each stop stands on a location of the map it is drawn on.
      for (const step of steps) {
        const system = land.systems.find((s) => s.id === step.id);
        expect(system).toBeDefined();
        expect([step.x, step.y]).toEqual([system?.x, system?.y]);
      }
      // Only some of the map is on the route, the rest is scenery.
      expect(steps.length).toBeLessThanOrEqual(land.systems.length);
    },
  );

  it("draws no run for a hand-made map, which the sharer's machine holds", () => {
    const preview = readPreview(
      container("challenge", {
        mode: "warpath",
        settings: {
          ...WARPATH,
          map: { source: "handmade", id: "my-map" },
        },
      }),
    );
    expect(preview).toMatchObject({ kind: "challenge", run: null });
  });

  it("draws the same run every time, because the seed decides it", () => {
    const once = readPreview(
      container("challenge", { mode: "warpath", settings: WARPATH }),
    );
    const again = readPreview(
      container("challenge", { mode: "warpath", settings: WARPATH }),
    );
    expect(once).toEqual(again);
  });

  it("leaves ascension off a run that has none, and has no run to draw either", () => {
    const preview = readPreview(
      container("challenge", {
        mode: "warpath",
        settings: { length: "short", difficulty: 1, ascension: 0 },
      }),
    );
    // No game or factionId, so the settings will not parse into a run - the
    // same reason a conquest challenge without them has no galaxy.
    expect(preview).toEqual({
      kind: "challenge",
      galaxy: null,
      run: null,
      stats: [
        { label: "Length", value: "short" },
        { label: "Difficulty", value: "1" },
      ],
    });
  });

  it("counts what a scenario is made of, wrapped or bare", () => {
    const scenario = {
      objectives: [{}, {}],
      triggers: [{}, {}, {}],
      zones: [{}],
      teams: { p1: {}, p2: {} },
      actors: [],
      dialogue: [{}],
    };
    const expected = {
      kind: "scenario",
      map: null,
      stats: [
        { label: "Objectives", value: "2" },
        { label: "Triggers", value: "3" },
        { label: "Zones", value: "1" },
        { label: "Teams", value: "2" },
        { label: "Dialogue", value: "1" },
      ],
    };
    expect(readPreview(container("scenario", { scenario }))).toEqual(expected);
    expect(readPreview(container("scenario", scenario))).toEqual(expected);
  });

  it("has nothing to show for an empty scenario", () => {
    const preview = readPreview(
      container("scenario", { scenario: { objectives: [], triggers: [] } }),
    );
    expect(preview).toBeNull();
  });

  it("reads a scenario's map off its setup (issue #2600)", () => {
    const preview = readPreview(
      container("scenario", {
        scenario: {
          objectives: [{}],
          setup: { mapName: "Comet Catcher Redux", gameName: "SF 0.1" },
        },
      }),
    );
    expect(preview).toMatchObject({
      kind: "scenario",
      map: "Comet Catcher Redux",
    });
  });

  it("shows a scenario with only an unnamed map and no other stats", () => {
    const preview = readPreview(
      container("scenario", {
        scenario: { setup: { mapName: "Comet Catcher Redux" } },
      }),
    );
    expect(preview).toEqual({
      kind: "scenario",
      map: "Comet Catcher Redux",
      stats: [],
    });
  });

  it("leaves the map null for a draft with none set yet", () => {
    const preview = readPreview(
      container("scenario", {
        scenario: { objectives: [{}], setup: { mapName: "" } },
      }),
    );
    expect(preview).toMatchObject({ kind: "scenario", map: null });
  });

  it("sizes a blueprint's squares by what each building stands on", () => {
    const preview = readPreview(
      container("blueprint", {
        name: "A wall of solars",
        buildings: [
          { def: "armsolar", offset: { x: 0, z: 0 }, facing: 0 },
          { def: "armlab", offset: { x: 64, z: 0 }, facing: 0 },
        ],
        footprints: { armsolar: { x: 1, z: 1 }, armlab: { x: 3, z: 2 } },
      }),
    );
    expect(preview?.kind).toBe("blueprint");
    if (preview?.kind !== "blueprint") return;
    const [solar, lab] = preview.layout.squares;
    // A gap is taken off each side, so a one-square building is 1 - 0.12 * 2.
    expect(solar.width).toBeCloseTo(0.76);
    expect(solar.height).toBeCloseTo(0.76);
    expect(lab.width).toBeCloseTo(2.76);
    expect(lab.height).toBeCloseTo(1.76);
  });

  it("turns a blueprint's building on its side when it faces east or west", () => {
    const preview = readPreview(
      container("blueprint", {
        name: "Turned",
        buildings: [{ def: "armlab", offset: { x: 0, z: 0 }, facing: 1 }],
        footprints: { armlab: { x: 3, z: 2 } },
      }),
    );
    if (preview?.kind !== "blueprint") throw new Error("no blueprint preview");
    expect(preview.layout.width).toBeCloseTo(2);
    expect(preview.layout.height).toBeCloseTo(3);
  });

  it("fits a blueprint drawn around its origin inside its own box", () => {
    const preview = readPreview(
      container("blueprint", {
        name: "Around the origin",
        buildings: [
          { def: "armsolar", offset: { x: -64, z: -32 }, facing: 0 },
          { def: "armsolar", offset: { x: 64, z: 96 }, facing: 0 },
          { def: "armlab", offset: { x: 0, z: 0 }, facing: 0 },
        ],
        footprints: { armsolar: { x: 1, z: 1 }, armlab: { x: 3, z: 2 } },
      }),
    );
    if (preview?.kind !== "blueprint") throw new Error("no blueprint preview");
    const { width, height, squares } = preview.layout;
    expect(squares).toHaveLength(3);
    for (const square of squares) {
      expect(square.x).toBeGreaterThanOrEqual(0);
      expect(square.y).toBeGreaterThanOrEqual(0);
      expect(square.x + square.width).toBeLessThanOrEqual(width);
      expect(square.y + square.height).toBeLessThanOrEqual(height);
    }
  });

  it("stands a blueprint's unknown def on one square rather than dropping it", () => {
    const preview = readPreview(
      container("blueprint", {
        name: "Half measured",
        ordered: true,
        buildings: [
          { def: "armsolar", offset: { x: 0, z: 0 }, facing: 0 },
          { def: "whatisthis", offset: { x: 32, z: 0 }, facing: 0 },
        ],
        footprints: { armsolar: { x: 1, z: 1 } },
      }),
    );
    if (preview?.kind !== "blueprint") throw new Error("no blueprint preview");
    expect(preview.layout.ordered).toBe(true);
    expect(preview.layout.squares.map((s) => s.def)).toEqual([
      "armsolar",
      "whatisthis",
    ]);
    const unknown = preview.layout.squares[1];
    expect(unknown.width).toBeCloseTo(0.76);
    expect(unknown.height).toBeCloseTo(0.76);
  });

  it("names the game a blueprint's units belong to, for looking their pictures up", () => {
    const preview = readPreview(
      container("blueprint", {
        name: "For a game",
        game: { name: "Beyond All Reason test-1", shortname: "BAR" },
        buildings: [{ def: "armsolar", offset: { x: 0, z: 0 }, facing: 0 }],
        footprints: { armsolar: { x: 1, z: 1 } },
      }),
    );
    if (preview?.kind !== "blueprint") throw new Error("no blueprint preview");
    // The shortname and never the archive name: a unit picture is keyed to
    // survive a version bump.
    expect(preview.game).toBe("BAR");
  });

  it("names no game for a layout exported where the game could not be read", () => {
    const preview = readPreview(
      container("blueprint", {
        name: "Nameless",
        game: { name: "Beyond All Reason test-1" },
        buildings: [{ def: "armsolar", offset: { x: 0, z: 0 }, facing: 0 }],
      }),
    );
    if (preview?.kind !== "blueprint") throw new Error("no blueprint preview");
    expect(preview.game).toBeNull();
  });

  it("has nothing to draw for a blueprint with no buildings in it", () => {
    expect(
      readPreview(container("blueprint", { name: "Empty", buildings: [] })),
    ).toBeNull();
    expect(
      readPreview(container("blueprint", { name: "Damaged", buildings: 5 })),
    ).toBeNull();
  });

  it("shows nothing for a kind the hub does not carry", () => {
    expect(
      readPreview(container("campaign", { type: "ta", missions: [] })),
    ).toBeNull();
  });

  it("shows nothing for a payload that is not an object", () => {
    expect(readPreview(container("preset", "nonsense"))).toBeNull();
    expect(readPreview(container("preset", null))).toBeNull();
  });

  it("shows nothing rather than throwing on a payload of the wrong shape", () => {
    expect(
      readPreview(container("preset", { participants: "not a list" })),
    ).toBeNull();
    expect(
      readPreview(container("challenge", { mode: "conquest", settings: 5 })),
    ).toBeNull();
  });
});

describe("blueprintSheet", () => {
  /** A layout of one building, as many build squares across as asked for. */
  const shape = (width: number, height: number): BlueprintShape => ({
    width,
    height,
    ordered: false,
    terrain: [],
    squares: [{ def: "armlab", sized: true, x: 0, y: 0, width, height }],
  });

  /** A library card's picture, which is the smallest place a layout is drawn at
   *  a size somebody reads it at. */
  const card = { width: 232, height: 96 };

  it("covers the whole box it is drawn in, at one scale on both axes", () => {
    const sheet = blueprintSheet(shape(21, 18), card);
    expect(sheet.width * sheet.scale).toBeCloseTo(card.width);
    expect(sheet.height * sheet.scale).toBeCloseTo(card.height);
  });

  it("centres the layout on the sheet", () => {
    const sheet = blueprintSheet(shape(21, 18), card);
    expect(sheet.left).toBeCloseTo(-(sheet.width - 21) / 2);
    expect(sheet.top).toBeCloseTo(-(sheet.height - 18) / 2);
  });

  it("keeps a build square of clear ground on every side", () => {
    for (const [across, down] of [
      [21, 18],
      [3, 3],
      [60, 8],
    ]) {
      const sheet = blueprintSheet(shape(across, down), card);
      expect(sheet.left).toBeLessThanOrEqual(-1);
      expect(sheet.top).toBeLessThanOrEqual(-1);
      expect(sheet.left + sheet.width).toBeGreaterThanOrEqual(across + 1);
      expect(sheet.top + sheet.height).toBeGreaterThanOrEqual(down + 1);
    }
  });

  it("rules every build square, so every footprint edge lands on a rule", () => {
    // The size "Opening solars" is drawn at on a card, where a grid of every
    // second square left its five square solar collectors straddling the rules.
    const sheet = blueprintSheet(shape(21, 18), card);
    const consecutive = sheet.verticals.map((_, i) => sheet.verticals[0] + i);
    expect(sheet.verticals).toEqual(consecutive);
    for (const edge of [0, 5, 16, 21]) expect(sheet.verticals).toContain(edge);
    for (const edge of [0, 5, 13, 18])
      expect(sheet.horizontals).toContain(edge);
  });

  it("rules from the layout's own origin, wherever the sheet starts", () => {
    const sheet = blueprintSheet(shape(21, 18), card);
    for (const at of [...sheet.verticals, ...sheet.horizontals]) {
      expect(Number.isInteger(at)).toBe(true);
    }
    expect(sheet.verticals[0]).toBeGreaterThanOrEqual(sheet.left);
    expect(sheet.verticals[0] - 1).toBeLessThan(sheet.left);
  });

  it("stops ruling a base too big to draw a build square of", () => {
    // Six hundred squares across a card is half a pixel a square, which is fill
    // rather than a grid.
    const sheet = blueprintSheet(shape(600, 400), card);
    expect(sheet.verticals).toEqual([]);
    expect(sheet.horizontals).toEqual([]);
    // The layout is still drawn, and still centred.
    expect(sheet.left).toBeCloseTo(-(sheet.width - 600) / 2);
  });

  it("does not blow a small layout up to fill the box", () => {
    const sheet = blueprintSheet(shape(1, 1), card);
    expect(sheet.scale).toBe(16);
    expect(sheet.width).toBeCloseTo(232 / 16);
  });
});

describe("pictureBox", () => {
  const square = {
    def: "armlab",
    sized: true,
    x: 2 + BUILDING_GAP,
    y: 1 + BUILDING_GAP,
    width: 3 - BUILDING_GAP * 2,
    height: 2 - BUILDING_GAP * 2,
  };

  it("covers the ground a building stands on and the render's bleed round it", () => {
    const box = pictureBox(square, { framed: true });
    // The footprint the square was shrunk from, plus a whole build square on
    // every side, which is the frame the render was taken in.
    expect(box.x).toBeCloseTo(2 - RENDER_BLEED_SQUARES);
    expect(box.y).toBeCloseTo(1 - RENDER_BLEED_SQUARES);
    expect(box.width).toBeCloseTo(3 + RENDER_BLEED_SQUARES * 2);
    expect(box.height).toBeCloseTo(2 + RENDER_BLEED_SQUARES * 2);
  });

  it("gives a picture that is not a render the square itself", () => {
    // A build pic standing in for a render has no bleed to add back, so widening
    // its box would scale somebody's icon up for no reason.
    expect(pictureBox(square, { framed: false })).toEqual({
      x: square.x,
      y: square.y,
      width: square.width,
      height: square.height,
    });
  });

  /**
   * A model reaching past one build square is framed with more, and the plan
   * has to draw it over the extra ground or the unit lands small (#2952). The
   * picture's own pixel size is the only thing that says how much.
   */
  it("reads the bleed a widened render was framed with out of its pixels", () => {
    const frame = renderFrame(3, 2, 3);
    const box = pictureBox(square, {
      framed: true,
      widthPx: frame.widthPx,
      heightPx: frame.heightPx,
    });
    expect(box.x).toBeCloseTo(2 - 3);
    expect(box.width).toBeCloseTo(3 + 3 * 2);
    expect(box.height).toBeCloseTo(2 + 3 * 2);
  });

  it("falls back to the floor for a picture no frame explains", () => {
    // A render from some rule this build does not have, so the rule it was
    // taken under is the one that was always there.
    const box = pictureBox(square, {
      framed: true,
      widthPx: 200,
      heightPx: 200,
    });
    expect(box.width).toBeCloseTo(3 + RENDER_BLEED_SQUARES * 2);
  });
});

describe("planLabel", () => {
  const shape = (buildings: number, width = 5, height = 5): BlueprintShape => ({
    width,
    height,
    ordered: false,
    terrain: [],
    squares: Array.from({ length: buildings }, (_, i) => ({
      def: "armsolar",
      sized: true,
      x: i,
      y: 0,
      width: 1,
      height: 1,
    })),
  });

  it("counts one building in the singular", () => {
    expect(planLabel(shape(1))).toBe("1 building over 5 by 5 build squares");
  });

  it("counts more than one in the plural", () => {
    expect(planLabel(shape(4))).toBe("4 buildings over 5 by 5 build squares");
  });

  it("rounds the sheet's sides, which a footprint gap leaves fractional", () => {
    expect(planLabel(shape(2, 5.76, 3.24))).toBe(
      "2 buildings over 6 by 3 build squares",
    );
  });
});
