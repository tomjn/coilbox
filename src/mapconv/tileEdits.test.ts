import { describe, expect, it } from "vitest";
import type { TileInfo } from "./bindings";
import { deleteFeatures, moveFeatures } from "./featureEdits";
import {
  emptyMapDoc,
  type MapDoc,
  type MapFeature,
  parseMapDoc,
  serializeMapDoc,
} from "./mapDoc";
import {
  clampTileMove,
  deleteTiles,
  fillMap,
  hasLevelEdges,
  moveTiles,
  placeTile,
  raiseTiles,
  restackTiles,
  setTileHeight,
  snapTile,
  type TileWorld,
  tileAt,
  withAuthorsFeatures,
} from "./tileEdits";

const tree = (x: number, z: number): MapFeature => ({
  name: "tree",
  x,
  z,
  rot: 90,
});

const info = (
  id: string,
  size: [number, number],
  features: MapFeature[] = [],
): TileInfo => ({
  id,
  name: id,
  world: "Demo",
  sizeX: size[0],
  sizeZ: size[1],
  baseHeight: 5,
  lowest: 0,
  highest: 0,
  features,
  source: "",
  licence: "",
});

const wood = info("wood", [512, 256], [tree(64, 64), tree(448, 200)]);
const flat = info("flat", [256, 256]);
const vent = info(
  "vent",
  [128, 128],
  [
    {
      name: "GeoVent",
      x: 64,
      z: 64,
      rot: 0,
      marks: [{ picture: "vent", x: 0, z: 0 }],
    },
  ],
);
const all = [wood, flat, vent];
const sizeOf = ({ tile }: { tile: string }) =>
  all.find((one) => one.id === tile) ?? flat;
const world: TileWorld = {
  sizeOf,
  width: 1024,
  height: 1024,
  find: (set, id) => {
    const tile = all.find((one) => one.id === id);
    return (
      tile && { tile, markPictures: { vent: `.tiles/${set}/marks/1.png` } }
    );
  },
};

const place = (
  doc: MapDoc,
  tile: TileInfo,
  x: number,
  z: number,
  set = "demo",
) => placeTile(doc, { set, tile, at: { x, z } }, world).doc;
const ids = (...list: string[]) => new Set(list);
const spots = (doc: MapDoc) => doc.features.map(({ x, z }) => [x, z]);
/** What the page makes of an edit that is not the Tiles tool's. */
const authorEdit = (doc: MapDoc, features: MapFeature[]) =>
  withAuthorsFeatures(doc, { ...doc, features });
/** A tile's feature as it is on the map. */
const from = (tile: string, tileFeature: number, feature: MapFeature) => ({
  ...feature,
  tile,
  tileFeature,
});
const order = (doc: MapDoc) => doc.tiles?.map((tile) => tile.id);

describe("where a tile goes", () => {
  it("snaps with its middle nearest the pointer", () => {
    expect(snapTile({ x: 500, z: 300 }, wood, world)).toEqual({
      x: 256,
      z: 128,
    });
    expect(snapTile({ x: 500, z: 300 }, vent, world)).toEqual({
      x: 384,
      z: 256,
    });
  });

  it("can hang over each edge, and never leaves the map", () => {
    expect(snapTile({ x: 0, z: 0 }, wood, world)).toEqual({ x: -256, z: -128 });
    expect(snapTile({ x: -9999, z: -9999 }, wood, world)).toEqual({
      x: -384,
      z: -128,
    });
    expect(snapTile({ x: 9999, z: 9999 }, wood, world)).toEqual({
      x: 896,
      z: 896,
    });
  });

  it("is on top, at the height of its base", () => {
    const doc = place(place(emptyMapDoc(), flat, 0, 0), vent, 128, 0);
    const both = { set: "demo", z: 0, height: 5 };
    expect(doc.tiles).toEqual([
      { ...both, id: "t1", tile: "flat", x: 0, sizeX: 256, sizeZ: 256 },
      { ...both, id: "t2", tile: "vent", x: 128, sizeX: 128, sizeZ: 128 },
    ]);
    expect(tileAt(doc.tiles ?? [], sizeOf, { x: 130, z: 5 })?.id).toBe("t2");
    expect(tileAt(doc.tiles ?? [], sizeOf, { x: 127, z: 5 })?.id).toBe("t1");
    expect(tileAt(doc.tiles ?? [], sizeOf, { x: 256, z: 5 })).toBeUndefined();
  });

  it("keeps a selection together at the edge of the map", () => {
    const doc = place(place(emptyMapDoc(), flat, 0, 0), flat, 768, 0);
    const held = clampTileMove(
      doc.tiles ?? [],
      ids("t1", "t2"),
      { x: 1024, z: -1024 },
      sizeOf,
      world,
    );
    expect(held).toEqual({ x: 128, z: -128 });
  });
});

describe("the order of tiles", () => {
  const three = [0, 256, 512].reduce(
    (doc, x) => place(doc, flat, x, 0),
    emptyMapDoc(),
  );

  it("changes with Bring to front and Send to back", () => {
    expect(order(restackTiles(three, ids("t1"), "front", world))).toEqual([
      "t2",
      "t3",
      "t1",
    ]);
    expect(order(restackTiles(three, ids("t2", "t3"), "back", world))).toEqual([
      "t2",
      "t3",
      "t1",
    ]);
    expect(restackTiles(three, ids("t3"), "front", world)).toBe(three);
  });

  it("has what Fill put down at the bottom, and only the last of it", () => {
    const once = fillMap(
      place(emptyMapDoc(), vent, 0, 0),
      {
        set: "demo",
        tile: flat,
      },
      world,
    );
    expect(once.tiles).toHaveLength(17);
    expect(once.tiles?.at(-1)?.tile).toBe("vent");
    expect(new Set(order(once)).size).toBe(17);
    // One of them moved is the author's, and stays.
    const moved = moveTiles(once, ids("t2"), { x: 128, z: 0 }, world);
    const again = fillMap(moved, { set: "demo", tile: wood }, world);
    expect(again.tiles).toHaveLength(8 + 2);
    expect(again.tiles?.slice(8).map((tile) => tile.id)).toEqual(["t2", "t1"]);
    // So does one that was put in front of the others, or behind them.
    for (const to of ["front", "back"] as const) {
      const lifted = restackTiles(once, ids("t5"), to, world);
      const next = fillMap(lifted, { set: "demo", tile: wood }, world);
      expect(order(next)?.slice(8).sort()).toEqual(["t1", "t5"]);
    }
  });
});

describe("the features that come with a tile", () => {
  const placed = place(emptyMapDoc(), wood, 128, 128);

  it("are placed, moved and deleted with it", () => {
    expect(placed.features).toEqual([
      from("t1", 0, tree(192, 192)),
      from("t1", 1, tree(576, 328)),
    ]);
    const moved = moveTiles(placed, ids("t1"), { x: 128, z: -128 }, world);
    expect(spots(moved)).toEqual([
      [320, 64],
      [704, 200],
    ]);
    expect(deleteTiles(moved, ids("t1"), world).features).toEqual([]);
  });

  it("go while another tile covers them or they are off the map", () => {
    const covered = place(placed, flat, 128, 128);
    expect(spots(covered)).toEqual([[576, 328]]);
    expect(spots(deleteTiles(covered, ids("t2"), world)).sort()).toEqual(
      spots(placed).sort(),
    );
    expect(
      spots(restackTiles(covered, ids("t1"), "front", world)),
    ).toHaveLength(2);
    const over = moveTiles(placed, ids("t1"), { x: -256, z: 0 }, world);
    expect(spots(over)).toEqual([[320, 328]]);
    expect(spots(moveTiles(over, ids("t1"), { x: 256, z: 0 }, world))).toEqual([
      [576, 328],
      [192, 192],
    ]);
  });

  it("stay where they are once the author has edited them", () => {
    const rule = {
      symmetry: "none" as const,
      worldWidth: 1024,
      worldHeight: 1024,
      on: false,
    };
    const edit = moveFeatures(placed.features, [0], { x: 8, z: 0 }, rule);
    const mine = authorEdit(placed, edit.features);
    expect(mine.features[0]).toEqual(tree(200, 192));
    const moved = moveTiles(mine, ids("t1"), { x: 128, z: 0 }, world);
    expect(spots(moved)).toEqual([
      [200, 192],
      [704, 328],
    ]);
    expect(spots(deleteTiles(moved, ids("t1"), world))).toEqual([[200, 192]]);
    // One the author deleted does not come back with a move.
    const { features } = deleteFeatures(placed.features, [1], rule);
    const fewer = moveTiles(
      authorEdit(placed, features),
      ids("t1"),
      { x: 128, z: 0 },
      world,
    );
    expect(spots(fewer)).toEqual([[320, 192]]);
  });

  it("do not come back once the author has taken them, when their tile is covered and shown", () => {
    const rule = {
      symmetry: "none" as const,
      worldWidth: 1024,
      worldHeight: 1024,
      on: false,
    };
    // The first is moved and the second deleted.
    const { features } = moveFeatures(
      deleteFeatures(placed.features, [1], rule).features,
      [0],
      { x: 8, z: 0 },
      rule,
    );
    const covered = place(authorEdit(placed, features), wood, 128, 128);
    const shown = deleteTiles(covered, ids("t2"), world);
    expect(shown.features).toEqual([tree(200, 192)]);
    // The file keeps it.
    const read = parseMapDoc(serializeMapDoc(shown));
    expect("doc" in read && read.doc.tiles?.[0].taken?.sort()).toEqual([0, 1]);
    const away = moveTiles(shown, ids("t1"), { x: -512, z: 0 }, world);
    const back = moveTiles(away, ids("t1"), { x: 512, z: 0 }, world);
    expect(back.features).toEqual([tree(200, 192)]);
    // Another of the same tile has its own.
    expect(place(shown, wood, 128, 512).features).toHaveLength(3);
  });

  it("come back from under a tile whose files were lost", () => {
    const covered = place(placed, flat, 128, 128);
    expect(spots(covered)).toEqual([[576, 328]]);
    const damaged: TileWorld = {
      ...world,
      find: (set, id) => (id === "flat" ? undefined : world.find(set, id)),
    };
    // It still covers what it covered.
    const moved = moveTiles(covered, ids("t1"), { x: 0, z: 0 }, damaged);
    const raised = setTileHeight(moved, "t1", 9, damaged);
    expect(spots(raised)).toEqual([[576, 328]]);
    const shown = deleteTiles(raised, ids("t2"), damaged);
    expect(spots(shown).sort()).toEqual(spots(placed).sort());
  });

  it("come onto a map that was made larger", () => {
    const small = { ...world, width: 512 };
    const over = placeTile(
      emptyMapDoc(),
      { set: "demo", tile: wood, at: { x: 128, z: 128 } },
      small,
    ).doc;
    expect(spots(over)).toEqual([[192, 192]]);
    const raised = setTileHeight(over, "t1", 9, world);
    expect(spots(raised)).toEqual(spots(placed));
  });

  it("are the author's once they are renamed", () => {
    const features = placed.features.map((feature, at) =>
      at === 0 ? { ...feature, name: "pine" } : feature,
    );
    const renamed = authorEdit(placed, features);
    const covered = place(renamed, wood, 128, 128);
    expect(covered.features.find((f) => f.name === "pine")).toEqual({
      ...tree(192, 192),
      name: "pine",
    });
    const shown = deleteTiles(covered, ids("t2"), world);
    expect(shown.features.map((f) => f.name).sort()).toEqual(["pine", "tree"]);
  });

  it("are the author's when an older coilbox moved them", () => {
    // It keeps the fields it does not know.
    const features = placed.features.map((feature, at) =>
      at === 0 ? { ...feature, x: 200 } : feature,
    );
    const covered = place({ ...placed, features }, wood, 128, 128);
    expect(covered.features).toContainEqual(tree(200, 192));
    const shown = deleteTiles(covered, ids("t2"), world);
    expect(spots(shown).sort()).toEqual([
      [200, 192],
      [576, 328],
    ]);
  });

  it("bring the pictures of their marks, whatever the sets call them", () => {
    const one = place(emptyMapDoc(), vent, 0, 0, "one");
    const two = place(place(one, vent, 256, 0, "two"), vent, 512, 0, "one");
    expect(two.markPictures).toEqual({
      vent: ".tiles/one/marks/1.png",
      "two-vent": ".tiles/two/marks/1.png",
    });
    expect(two.features.map((f) => f.marks?.[0].picture)).toEqual([
      "vent",
      "two-vent",
      "vent",
    ]);
  });

  it("are told apart where two stand on one spot", () => {
    const pair = info("pair", [256, 256], [tree(64, 64), tree(64, 64)]);
    const both: TileWorld = {
      ...world,
      find: () => ({ tile: pair, markPictures: {} }),
      sizeOf: () => pair,
    };
    const at = { x: 0, z: 0 };
    const two = placeTile(
      emptyMapDoc(),
      { set: "demo", tile: pair, at },
      both,
    ).doc;
    const one = authorEdit(two, [two.features[1]]);
    expect(one.tiles?.[0].taken).toEqual([0]);
    // A copy of one is the author's, and does not take the first.
    const copied = authorEdit(two, [
      ...two.features,
      { ...two.features[0], x: 200 },
    ]);
    expect(copied.features.at(-1)).toEqual(tree(200, 64));
    expect(copied.tiles?.[0].taken).toBeUndefined();
    const moved = moveTiles(one, ids("t1"), { x: 128, z: 0 }, both);
    expect(moved.features).toEqual([from("t1", 1, tree(192, 64))]);
  });

  it("are not touched when none of them changes", () => {
    const doc = { ...emptyMapDoc(), features: [tree(900, 900)] };
    expect(place(doc, flat, 0, 0).features).toBe(doc.features);
  });
});

describe("the height of tiles", () => {
  it("is set for one, and raised for all with the sea level", () => {
    const doc = place(place(emptyMapDoc(), flat, 0, 0), vent, 256, 0);
    const set = setTileHeight(doc, "t1", 12.5, world);
    expect(set.tiles?.map((tile) => tile.height)).toEqual([12.5, 5]);
    expect(raiseTiles(set, -20).tiles?.map((tile) => tile.height)).toEqual([
      -7.5, -15,
    ]);
    const none = emptyMapDoc();
    expect(raiseTiles(none, 5)).toBe(none);
  });
});

it("tells a tile with level edges", () => {
  const words = new Uint16Array(25).fill(7);
  expect(hasLevelEdges({ words, columns: 5 })).toBe(true);
  words[12] = 900;
  expect(hasLevelEdges({ words, columns: 5 })).toBe(true);
  words[14] = 900;
  expect(hasLevelEdges({ words, columns: 5 })).toBe(false);
});
