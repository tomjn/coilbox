import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { pieceOfFeature } from "@/lego/indoorPieces";
import { fromBase64 } from "@/lib/base64";
import { layLandforms } from "../landforms";
import { box } from "../layoutRooms";
import { parseMapDoc, type Rooms, serializeMapDoc } from "../mapDoc";
import { drawMetalImage } from "../metalImage";
import {
  cutOffStarts,
  type Heights,
  heightsOf,
  moveClassSpecs,
} from "../playability";
import { findProblems, type ProblemInputs } from "../problems";
import { piecesOf, placedRooms } from "../roomGround";
import { START_HIGH } from "../startHeights";
import { asSymmetry, mirroredFeature, near } from "../symmetry";
import { roomHeightsRequest } from "../useRoomHeights";
import {
  loadSample,
  SAMPLE_IDS,
  SAMPLE_NAMES,
  type SampleMap,
  sampleStarts,
} from ".";

/** The widest unit of Splinter Faction. */
const LARGEST = { name: "largest walker", side: "any side", width: 192 };

const sizeOf = ({ width, height }: Pick<SampleMap, "width" | "height">) => ({
  width: width * 512,
  height: height * 512,
});

/** The ground of a sample before its rooms, as the page has it. */
function landOf(map: SampleMap): Heights {
  const { width, height } = sizeOf(map);
  const grid = { width: width / 8 + 1, height: height / 8 + 1 };
  const range = { low: map.ground - START_HIGH, high: map.ground + START_HIGH };
  const words = new Uint16Array(grid.width * grid.height).fill(32768);
  layLandforms(words, grid, range, map.doc.landforms ?? []);
  return heightsOf({ words, ...grid }, range.low, range.high);
}

/** What the page asks of Rust for each of these maps, and what Rust answers. The test
 *  `the_page_gets_the_heights_of_these_maps` of `room_ground` checks that the answers are its own.
 *  To write them again, set `COILBOX_WRITE_FIXTURES=1`, run this file, that test and this file. */
const FIXTURES = join(
  __dirname,
  "../../../crates/tauri-plugin-coilbox-mapconv/src/room_ground/tests/ground",
);

function withRooms(
  name: string,
  rooms: Rooms | undefined,
  land: Heights,
  size: { width: number; height: number },
): Heights {
  const placed = placedRooms(rooms, "/m", size);
  if (!placed) throw new Error("no rooms");
  const { heights, ...asked } = roomHeightsRequest(placed, land, size);
  const file = join(FIXTURES, `${name}-asked.zip`);
  if (process.env.COILBOX_WRITE_FIXTURES) {
    const files = {
      "asked.json": strToU8(JSON.stringify(asked)),
      "heights.bin": fromBase64(heights),
    };
    writeFileSync(file, zipSync(files, { level: 9, mtime: "2000-01-01" }));
  }
  const known = unzipSync(readFileSync(file));
  expect(asked).toEqual(JSON.parse(strFromU8(known["asked.json"])));
  const before = new Uint16Array(known["heights.bin"].slice().buffer);
  expect(before).toHaveLength(land.words.length);
  // Another computer may round the slope of a cliff to the next step.
  expect(before.every((w, n) => Math.abs(w - land.words[n]) <= 1)).toBe(true);
  const answer = unzipSync(readFileSync(join(FIXTURES, `${name}-made.zip`)));
  const [low, high] = JSON.parse(strFromU8(answer["range.json"]));
  const words = new Uint16Array(answer["heights.bin"].slice().buffer);
  const { width, height } = land;
  return heightsOf({ words, width, height }, low, high);
}

/** A tank and a walker with the slopes that those of Splinter Faction climb. */
const CLASSES = moveClassSpecs([
  { name: "tank", speedmodclass: 0, footprintx: 2, maxslope: 20 },
  { name: "walker", speedmodclass: 1, footprintx: 11, maxslope: 30 },
]);
const cutOff = (heights: Heights, starts: { x: number; z: number }[]) =>
  cutOffStarts({ heights, starts, classes: CLASSES }).cutOff;

describe("the starts on the ground of the rooms", () => {
  it.each(SAMPLE_IDS)("reach each other on %s", async (id) => {
    const map = await loadSample(id);
    const starts = sampleStarts(map).map(({ x, z }) => ({ x: +x, z: +z }));
    const land = landOf(map);
    const ground = withRooms(id, map.doc.rooms, land, sizeOf(map));
    expect(cutOff(ground, starts)).toEqual([]);
    // The canyon is a cliff until the bridges are laid.
    if (id === "canyon") expect(cutOff(land, starts)).not.toEqual([]);
  });

  it("are cut off where a wall parts flat land", () => {
    const size = { width: 1024, height: 1024 };
    const words = new Uint16Array(129 * 129).fill(32768);
    const land = heightsOf({ words, width: 129, height: 129 }, 0, 200);
    const starts = [200, 800].map((x) => ({ x, z: 512 }));
    const shapes = [box("wall", [7, 0, 9, 16], { is: "solid" })];
    const ground = withRooms("wall", { height: 100, shapes }, land, size);
    expect(cutOff(land, starts)).toEqual([]);
    expect(cutOff(ground, starts)).toEqual([
      { start: 1, classes: ["tank", "walker"] },
    ]);
  });
});

describe.each(SAMPLE_IDS)("the sample %s", (id) => {
  it("reads as this version writes it", async () => {
    const { doc } = await loadSample(id);
    expect(parseMapDoc(serializeMapDoc(doc))).toEqual({ doc });
  });

  it("has nothing in the list of problems", async () => {
    const map = await loadSample(id);
    const { doc } = map;
    const { width, height } = sizeOf(map);
    const land = landOf(map);
    const { unfit } = drawMetalImage(doc.metalSpots, {
      ...{ worldWidth: width, worldHeight: height },
      ...{ maxMetal: 1.4, extractorRadius: 500 },
    });
    const inputs: ProblemInputs = {
      form: {
        ...{ name: SAMPLE_NAMES[id], version: "1.0" },
        startRows: sampleStarts(map),
      },
      sources: {
        ...{ heightmap: "/heightmap.png", metalmap: "", typemap: "" },
        ...{ vegmap: "", shinemap: "", minimap: "" },
        ...{ minh: String(land.minHeight), maxh: String(land.maxHeight) },
      },
      texture: { width, height },
      ...{ doc, unfitSpots: unfit, featuresInSmf: true },
      ...{ facts: null, missing: [], cutOff: [] },
      heights: withRooms(id, doc.rooms, land, { width, height }),
      land,
      startUnit: LARGEST,
    };
    expect(findProblems(inputs)).toEqual([]);
  });

  it("has only pieces and vents that every game can have", async () => {
    const { doc } = await loadSample(id);
    const others = doc.features.filter(
      ({ name }) => !pieceOfFeature(name) && name !== "GeoVent",
    );
    expect(others).toEqual([]);
  });

  it("has a start for each of two sides, and as many spots on both", async () => {
    const map = await loadSample(id);
    const starts = sampleStarts(map).map(({ x, z }) => [+x, +z]);
    expect(starts).toHaveLength(2);
    const nearest = map.doc.metalSpots.map(({ x, z }) => {
      const [one, two] = starts.map(([a, b]) => Math.hypot(a - x, b - z));
      return Math.sign(Math.round(one - two));
    });
    expect(nearest.reduce((sum, side) => sum + side, 0)).toBe(0);
  });

  it("has a frame for every door", async () => {
    const { doc, width, height } = await loadSample(id);
    if (!doc.rooms) throw new Error("no rooms");
    const size = { width: width * 512, height: height * 512 };
    const { doors, missing } = piecesOf(doc.rooms, size);
    expect(doors.length).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });
});

it.each(SAMPLE_IDS)("has a right copy of each feature of %s", async (id) => {
  const map = await loadSample(id);
  const { width, height } = sizeOf(map);
  const { features } = map.doc;
  const symmetry = asSymmetry(map.doc.symmetry);
  const wrong = features.flatMap((own) =>
    mirroredFeature(own, symmetry, width, height).flatMap((copy) => {
      const wanted = { name: own.name, ...copy };
      const isThere = features.some(
        (one) =>
          one.name === wanted.name &&
          near(one, wanted) &&
          Math.round(one.rot - wanted.rot) % 360 === 0,
      );
      return isThere ? [] : [{ own, wanted }];
    }),
  );
  expect(wrong).toEqual([]);
});
