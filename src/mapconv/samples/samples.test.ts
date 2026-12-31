import { describe, expect, it } from "vitest";
import { pieceOfFeature } from "@/lego/indoorPieces";
import { layLandforms } from "../landforms";
import { parseMapDoc, serializeMapDoc } from "../mapDoc";
import { drawMetalImage } from "../metalImage";
import { findProblems, type ProblemInputs } from "../problems";
import { piecesOf } from "../roomGround";
import { START_HIGH } from "../startHeights";
import { loadSample, SAMPLE_IDS, SAMPLE_NAMES, sampleStarts } from ".";

/** The widest unit of Splinter Faction. */
const LARGEST = { name: "largest walker", side: "any side", width: 192 };

describe.each(SAMPLE_IDS)("the sample %s", (id) => {
  it("reads as this version writes it", async () => {
    const { doc } = await loadSample(id);
    expect(parseMapDoc(serializeMapDoc(doc))).toEqual({ doc });
  });

  it("has nothing in the list of problems", async () => {
    const map = await loadSample(id);
    const { doc, ground } = map;
    const [width, height] = [map.width * 512, map.height * 512];
    const grid = { width: width / 8 + 1, height: height / 8 + 1 };
    const range = { low: ground - START_HIGH, high: ground + START_HIGH };
    const words = new Uint16Array(grid.width * grid.height).fill(32768);
    layLandforms(words, grid, range, doc.landforms ?? []);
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
        ...{ minh: String(range.low), maxh: String(range.high) },
      },
      texture: { width, height },
      ...{ doc, unfitSpots: unfit, featuresInSmf: true },
      ...{ facts: null, missing: [], cutOff: [] },
      heights: {
        ...{ words, ...grid },
        ...{ minHeight: range.low, maxHeight: range.high },
      },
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
