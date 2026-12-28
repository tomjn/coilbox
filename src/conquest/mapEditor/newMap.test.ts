import { i18n } from "@lingui/core";
import { t } from "@lingui/core/macro";
import { afterEach, describe, expect, it } from "vitest";
import { hslToHex } from "@/lib/teamColor";
import { messages as german } from "@/locales/de/messages.po";
import { manifestToJson, parseManifest } from "../handmade/manifest";
import { TERRAIN_MAP_UNITS } from "../terrainGen";
import {
  mapSize,
  newMapId,
  nextProvinceColor,
  startingManifest,
} from "./newMap";

afterEach(() => i18n.loadAndActivate({ locale: "en", messages: {} }));

describe("newMapId", () => {
  it("is the name's slug when nothing has it", () => {
    expect(newMapId("Two Shores", [])).toBe("two-shores");
  });

  it("adds -2, then -3, while the id is taken", () => {
    expect(newMapId("Two Shores", ["two-shores"])).toBe("two-shores-2");
    expect(newMapId("Two Shores", ["two-shores", "two-shores-2"])).toBe(
      "two-shores-3",
    );
  });

  it("is map for a name with no letters or digits", () => {
    expect(newMapId("!!! ???", [])).toBe("map");
    expect(newMapId("***", ["map"])).toBe("map-2");
  });
});

describe("mapSize", () => {
  it("makes the longer side of a wide picture the full width", () => {
    expect(mapSize("land", { width: 3000, height: 1000 })).toEqual({
      width: TERRAIN_MAP_UNITS,
      height: 341.333,
    });
  });

  it("makes the longer side of a tall picture the full height", () => {
    expect(mapSize("land", { width: 700, height: 2100 })).toEqual({
      width: 341.333,
      height: TERRAIN_MAP_UNITS,
    });
  });

  it("makes a starmap square", () => {
    expect(mapSize("space", { width: 3000, height: 1000 })).toEqual({
      width: TERRAIN_MAP_UNITS,
      height: TERRAIN_MAP_UNITS,
    });
  });
});

describe("startingManifest", () => {
  it("makes a starmap the parser accepts, with one star in the middle", () => {
    const manifest = startingManifest({
      id: "deep",
      name: "Deep",
      game: "ba",
      kind: "space",
      size: mapSize("space"),
    });
    const read = parseManifest(manifestToJson(manifest));
    expect(read.errors).toEqual([]);
    expect(read.manifest?.kind).toBe("space");
    expect(read.manifest?.locations).toEqual([
      {
        id: "loc-1",
        name: "Location 1",
        owner: "player",
        capital: true,
        pos: [TERRAIN_MAP_UNITS / 2, TERRAIN_MAP_UNITS / 2],
      },
    ]);
    expect(read.manifest?.factions).toEqual([
      { id: "player", name: "Player", color: "#2f7dff", playable: true },
    ]);
  });

  it("names what it starts with in the app language, and keeps the names", () => {
    i18n.loadAndActivate({ locale: "de", messages: german });
    const manifest = startingManifest({
      id: "deep",
      name: "Deep",
      game: "ba",
      kind: "space",
      size: mapSize("space"),
    });
    const n = 1;
    const location = t`Location ${n}`;
    expect(location).not.toBe("Location 1");
    i18n.loadAndActivate({ locale: "en", messages: {} });
    const read = parseManifest(manifestToJson(manifest));
    expect(read.manifest?.locations[0].name).toBe(location);
    expect(read.manifest?.factions[0].name).toBe("Spieler");
  });

  it("makes a land map the parser accepts, with regions to paint", () => {
    const manifest = startingManifest({
      id: "shores",
      name: "Shores",
      game: "ba",
      kind: "land",
      picture: "picture-1.png",
      heightmap: "height-1.png",
      size: mapSize("land", { width: 2000, height: 1000 }),
    });
    const read = parseManifest(manifestToJson(manifest));
    expect(read.errors).toEqual([]);
    expect(read.manifest?.regions).toEqual({ mode: "auto" });
    expect(read.manifest?.files).toEqual({
      picture: "picture-1.png",
      heightmap: "height-1.png",
    });
    expect(read.manifest?.provinces).toEqual([
      {
        id: "loc-1",
        name: "Location 1",
        owner: "player",
        capital: true,
        anchor: [512, 256],
        color: hslToHex(0, 0.7, 0.5),
      },
    ]);
  });
});

describe("nextProvinceColor", () => {
  const land = startingManifest({
    id: "shores",
    name: "Shores",
    game: "ba",
    kind: "land",
    picture: "p.png",
    size: mapSize("land"),
  });

  it("skips a colour a province uses", () => {
    expect(nextProvinceColor(land)).toBe(hslToHex(137.5, 0.7, 0.5));
  });

  it("skips the background colour", () => {
    const withBackground = {
      ...land,
      background: hslToHex(137.5, 0.7, 0.5),
    };
    expect(nextProvinceColor(withBackground)).toBe(hslToHex(275, 0.7, 0.5));
  });
});
