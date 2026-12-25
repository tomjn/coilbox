import { describe, expect, it } from "vitest";
import type { TileInfo } from "./bindings";
import { deleteFeatures, moveFeatures } from "./featureEdits";
import { fillMap } from "./fillMap";
import {
  emptyMapDoc,
  type MapDoc,
  type MapFeature,
  type PlacedTile,
  parseMapDoc,
  serializeMapDoc,
} from "./mapDoc";
import {
  clampTileMove,
  deleteTiles,
  hasLevelEdges,
  moveTiles,
  placeTile,
  raiseSome,
  raiseTiles,
  restackTiles,
  setTileHeight,
  snapTile,
  type TileWorld,
  tileAt,
  turnTiles,
  withAuthorsFeatures,
} from "./tileEdits";
import {
  CLOCKWISE,
  combined,
  NORTH_TO_SOUTH,
  sides,
  type TileWay,
  UNTURNED,
  WEST_TO_EAST,
  wayOf,
} from "./tileTurn";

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
/** Its first feature is in the middle, and the second has a heading past 360. */
const grove = info(
  "grove",
  [512, 256],
  [
    { name: "tree", x: 256, z: 128, rot: 0 },
    { name: "pine", x: 40, z: 8, rot: 400 },
    {
      name: "GeoVent",
      x: 0,
      z: 200,
      rot: 90,
      marks: [{ picture: "vent", x: 10, z: 4 }],
    },
  ],
);
const all = [wood, flat, vent, grove];
const sizeOf = (placed: PlacedTile) =>
  sides(all.find((one) => one.id === placed.tile) ?? flat, wayOf(placed));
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
        tiles: [flat],
      },
      world,
    );
    expect(once.tiles).toHaveLength(17);
    expect(once.tiles?.at(-1)?.tile).toBe("vent");
    expect(new Set(order(once)).size).toBe(17);
    // One of them moved is the author's, and stays.
    const moved = moveTiles(once, ids("t2"), { x: 128, z: 0 }, world);
    const again = fillMap(moved, { set: "demo", tiles: [wood] }, world);
    expect(again.tiles).toHaveLength(8 + 2);
    expect(again.tiles?.slice(8).map((tile) => tile.id)).toEqual(["t2", "t1"]);
    // So does one that was put in front of the others, or behind them.
    for (const to of ["front", "back"] as const) {
      const lifted = restackTiles(once, ids("t5"), to, world);
      const next = fillMap(lifted, { set: "demo", tiles: [wood] }, world);
      expect(order(next)?.slice(8).sort()).toEqual(["t1", "t5"]);
    }
  });
});

it("fills to the edges of the map with a tile that does not divide it", () => {
  const long = info("long", [384, 128]);
  const filled = fillMap(emptyMapDoc(), { set: "demo", tiles: [long] }, world);
  const covered = new Set<string>();
  for (const tile of filled.tiles ?? [])
    for (let x = tile.x; x < tile.x + 384; x += 128)
      covered.add(`${x} ${tile.z}`);
  for (let x = 0; x < world.width; x += 128)
    for (let z = 0; z < world.height; z += 128)
      expect(covered.has(`${x} ${z}`)).toBe(true);
  expect(fillMap(filled, { set: "demo", tiles: [] }, world)).toBe(filled);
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
    const covered = place({ ...placed, features }, grove, 128, 128);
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

const HALF: TileWay = { turn: 2, mirror: false };
const WAYS: TileWay[] = [false, true].flatMap((mirror) =>
  [0, 1, 2, 3].map((turn) => ({ turn, mirror })),
);

describe("turning tiles", () => {
  const lies = (doc: MapDoc) =>
    doc.tiles?.map(({ tile, x, z, turn, mirror }) => [
      ...[tile, x, z],
      ...(turn ? [turn] : []),
      ...(mirror ? ["mirror"] : []),
    ]);

  it("turns one round its middle, and leaves the sides it is stored with", () => {
    const doc = place(emptyMapDoc(), flat, 0, 0);
    expect(lies(turnTiles(doc, ids("t1"), CLOCKWISE, world))).toEqual([
      ["flat", 0, 0, 1],
    ]);
    const oblong = turnTiles(
      place(emptyMapDoc(), wood, 256, 256),
      ids("t1"),
      CLOCKWISE,
      world,
    );
    expect(oblong.tiles).toEqual([
      {
        ...{ id: "t1", set: "demo", tile: "wood", x: 384, z: 128, height: 5 },
        ...{ sizeX: 512, sizeZ: 256, turn: 1 },
      },
    ]);
  });

  it("keeps tiles that fit beside each other, and four turns end where they began", () => {
    // Two in a row, and one under the first.
    const doc = place(
      place(place(emptyMapDoc(), wood, 256, 256), vent, 768, 256),
      vent,
      256,
      512,
    );
    const three = ids("t1", "t2", "t3");
    const turned = turnTiles(doc, three, CLOCKWISE, world);
    // The area of 640 by 384 is 384 by 640 now, moved by 128 east and north.
    expect(lies(turned)).toEqual([
      ["wood", 512, 128, 1],
      ["vent", 640, 640, 1],
      ["vent", 384, 128, 1],
    ]);
    let round = turned;
    for (let n = 0; n < 3; n++)
      round = turnTiles(round, three, CLOCKWISE, world);
    expect(round.tiles).toEqual(doc.tiles);
    for (const way of [WEST_TO_EAST, NORTH_TO_SOUTH]) {
      const over = turnTiles(doc, three, way, world);
      expect(over.tiles).not.toEqual(doc.tiles);
      expect(turnTiles(over, three, way, world).tiles).toEqual(doc.tiles);
    }
    expect(lies(turnTiles(doc, three, WEST_TO_EAST, world))).toEqual([
      ["wood", 384, 256, "mirror"],
      ["vent", 256, 256, "mirror"],
      ["vent", 768, 512, "mirror"],
    ]);
  });

  it("comes back to the start from any sides", () => {
    for (const across of [128, 256, 384, 512, 1024])
      for (const down of [128, 256, 384, 512, 1024]) {
        const tile = info("any", [across, down]);
        const wide: TileWorld = {
          width: 4096,
          height: 4096,
          find: () => ({ tile, markPictures: {} }),
          sizeOf: (placed) => sides(tile, wayOf(placed)),
        };
        const at = { x: 1536, z: 1536 };
        const made = placeTile(emptyMapDoc(), { set: "demo", tile, at }, wide);
        let { doc } = made;
        for (let n = 0; n < 4; n++)
          doc = turnTiles(doc, ids("t1"), CLOCKWISE, wide);
        expect(doc.tiles).toEqual(made.doc.tiles);
      }
  });

  it("moves them back together when one would leave the map", () => {
    // Four squares of the first hang over the west edge, and the second is on the map.
    const over = place(place(emptyMapDoc(), wood, -384, 0), vent, 128, 0);
    const turned = turnTiles(over, ids("t1", "t2"), WEST_TO_EAST, world);
    // Mirrored where it is the vent would be at -384. Both move by 384.
    expect(lies(turned)).toEqual([
      ["wood", 128, 0, "mirror"],
      ["vent", 0, 0, "mirror"],
    ]);
    // On a map 128 deep there is no room for both.
    const low = { ...world, height: 128 };
    const wide = place(place(emptyMapDoc(), vent, 0, 0), vent, 896, 0);
    expect(turnTiles(wide, ids("t1", "t2"), CLOCKWISE, low)).toBe(wide);
  });

  it("makes ground that Fill put down the author's, and leaves the rest", () => {
    const filled = fillMap(
      emptyMapDoc(),
      { set: "demo", tiles: [flat] },
      world,
    );
    const turned = turnTiles(filled, ids("t2"), CLOCKWISE, world);
    expect(turned.tiles?.filter((tile) => !tile.fill)).toEqual([
      expect.objectContaining({ id: "t2", turn: 1 }),
    ]);
    expect(turned.tiles?.[0]).toBe(filled.tiles?.[0]);
  });

  it("fills the map with a tile that lies as it was chosen", () => {
    const filled = fillMap(
      emptyMapDoc(),
      { set: "demo", tiles: [{ ...wood, paintedLight: true }], way: CLOCKWISE },
      world,
    );
    expect(filled.tiles).toHaveLength(8);
    expect(filled.tiles?.[1]).toMatchObject({ x: 256, z: 0, turn: 1 });
  });

  /** Where the features of the grove are and which way they face, with their marks. */
  const grown = (doc: MapDoc) =>
    Object.fromEntries(
      doc.features.map(({ name, x, z, rot, marks }) => [
        name,
        [x, z, rot, ...(marks ?? []).flatMap((mark) => [mark.x, mark.z])],
      ]),
    );
  // Worked out by hand for a tile of 512 by 256 at 256, 256.
  const ALL = [
    {
      tree: [512, 384, 0],
      pine: [296, 264, 400],
      GeoVent: [256, 456, 90, 10, 4],
    },
    {
      tree: [384, 512, 270],
      pine: [504, 296, 310],
      GeoVent: [312, 256, 0, -4, 10],
    },
    {
      tree: [512, 384, 180],
      pine: [728, 504, 220],
      GeoVent: [768, 312, 270, -10, -4],
    },
    {
      tree: [384, 512, 90],
      pine: [264, 728, 130],
      GeoVent: [456, 768, 180, 4, -10],
    },
    {
      tree: [512, 384, 0],
      pine: [728, 264, 320],
      GeoVent: [768, 456, 270, -10, 4],
    },
    {
      tree: [384, 512, 270],
      pine: [504, 728, 230],
      GeoVent: [312, 768, 180, -4, -10],
    },
    {
      tree: [512, 384, 180],
      pine: [296, 504, 140],
      GeoVent: [256, 312, 90, 10, -4],
    },
    {
      tree: [384, 512, 90],
      pine: [264, 296, 50],
      GeoVent: [456, 256, 0, 4, 10],
    },
  ];
  const at = { x: 256, z: 256 };
  const planted = (way: TileWay, on = emptyMapDoc()) =>
    placeTile(on, { set: "demo", tile: grove, at, way }, world).doc;

  it("takes a tile's features and their marks round with it", () => {
    WAYS.forEach((way, n) => {
      expect(grown(planted(way)), JSON.stringify(way)).toEqual(ALL[n]);
      // The same from any way it lay before.
      for (const from of WAYS) {
        const doc = planted(from);
        const back = from.mirror
          ? from
          : { ...from, turn: (4 - from.turn) % 4 };
        const turned = turnTiles(doc, ids("t1"), combined(back, way), world);
        const [{ x, z }] = turned.tiles ?? [];
        const moved = { x: at.x - x, z: at.z - z };
        const here = moveTiles(turned, ids("t1"), moved, world);
        expect(wayOf((here.tiles ?? [])[0])).toEqual(way);
        expect(grown(here)).toEqual(ALL[n]);
        expect(here.tiles?.[0].taken).toBeUndefined();
      }
    });
  });

  it("does not touch a feature of a tile that is not turned", () => {
    const doc = planted(UNTURNED);
    expect(place(doc, flat, 768, 768).features).toBe(doc.features);
    expect(parseMapDoc(serializeMapDoc(doc))).toEqual({ doc });
  });

  it("brings features back turned from under another tile, but for one deleted", () => {
    const turned = planted(CLOCKWISE);
    const fewer = authorEdit(
      turned,
      turned.features.filter(({ name }) => name !== "tree"),
    );
    const covered = place(place(fewer, wood, 256, 256), wood, 256, 512);
    expect(covered.features.filter(({ tile }) => tile === "t1")).toEqual([]);
    const over = turnTiles(covered, ids("t1"), HALF, world);
    const shown = deleteTiles(over, ids("t2", "t3"), world);
    const { tree: _, ...rest } = ALL[3];
    expect(grown(shown)).toEqual(rest);
  });

  it("keeps the names that the pictures of marks have in the map", () => {
    const one = place(emptyMapDoc(), vent, 0, 0, "one");
    const two = placeTile(one, { set: "two", tile: grove, at }, world).doc;
    const turned = turnTiles(two, ids("t2"), HALF, world);
    const mark = turned.features.find(
      ({ tile, marks }) => tile === "t2" && marks,
    );
    expect(mark?.marks).toEqual([{ picture: "two-vent", x: -10, z: -4 }]);
  });

  it("takes the features of a tile that cannot be read round by its size", () => {
    const unread: TileWorld = { ...world, find: () => undefined };
    const doc = planted(CLOCKWISE);
    let round = doc;
    for (let n = 0; n < 4; n++) {
      round = turnTiles(round, ids("t1"), CLOCKWISE, unread);
      if (n === 0) {
        const [{ x, z }] = round.tiles ?? [];
        const by = { x: at.x - x, z: at.z - z };
        const here = moveTiles(round, ids("t1"), by, unread);
        expect(grown(here)).toEqual(ALL[2]);
        // Once it can be read again they are still its own.
        const read = moveTiles(here, ids("t1"), { x: 128, z: 0 }, world);
        expect(read.features.every(({ tile }) => tile === "t1")).toBe(true);
      }
    }
    expect(round).toEqual(doc);
    const lost: TileWorld = {
      ...unread,
      sizeOf: () => ({ sizeX: 128, sizeZ: 128, guessed: true }),
    };
    expect(turnTiles(doc, ids("t1"), CLOCKWISE, lost)).toBe(doc);
  });

  it("raises each of some tiles", () => {
    const doc = place(
      place(place(emptyMapDoc(), flat, 0, 0), vent, 256, 0),
      flat,
      512,
      0,
    );
    const set = setTileHeight(doc, "t2", 12.1, world);
    const raised = raiseSome(set, ids("t1", "t2"), -20.2, world);
    expect(raised.tiles?.map((tile) => tile.height)).toEqual([-15.2, -8.1, 5]);
    expect(raiseSome(set, ids("t1"), 0, world)).toBe(set);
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
