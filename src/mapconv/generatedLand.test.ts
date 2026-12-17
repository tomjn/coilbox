import { describe, expect, it } from "vitest";
import { buildLand, middleStrip, scaleHeights } from "./generatedLand";

const scale = { width: 8, height: 8, highest: 400, deepest: 100 };
/** The elmos a 16-bit sample stands for on `scale`. */
const elmos = (word: number) => (word / 65535) * 500 - 100;

/** Sea on the left half, falling away, and a straight slope on the right. */
function slope() {
  const n = 8;
  const land = new Uint8Array(n * n);
  const relief = new Float32Array(n * n);
  const seaDepth = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (x >= 4) {
        land[y * n + x] = 1;
        relief[y * n + x] = x - 3;
      } else seaDepth[y * n + x] = 3 - x;
    }
  }
  return { width: n, land, relief, seaDepth };
}

describe("scaleHeights", () => {
  const words = scaleHeights(slope(), scale, 29, 29);
  const row = Array.from(words.slice(0, 29), elmos);

  it("puts the shoreline at height 0", () => {
    // Sample 12 lands on source pixel 3, the last of the sea at depth 0.
    expect(row[12]).toBeCloseTo(0, 2);
  });

  it("reaches Highest ground and Deepest sea", () => {
    expect(Math.max(...row)).toBeCloseTo(400, 2);
    expect(Math.min(...row)).toBeCloseTo(-100, 2);
  });

  it("gives no two neighbours on a slope the same value", () => {
    for (let i = 1; i < 29; i++) expect(words[i]).toBeGreaterThan(words[i - 1]);
  });
});

describe("middleStrip", () => {
  it("takes the middle of the longer side", () => {
    expect(middleStrip(16, 8)).toEqual({ x: 0, y: 0.25, w: 1, h: 0.5 });
    expect(middleStrip(4, 16)).toEqual({ x: 0.375, y: 0, w: 0.25, h: 1 });
  });
});

describe("buildLand", () => {
  const request = {
    choices: {
      seed: 7,
      planet: "temperate" as const,
      shape: "continent" as const,
    },
    scale,
    columns: 129,
    rows: 129,
  };

  it("gives the same heightmap for the same choices", () => {
    const first = buildLand(request);
    // Another seed in between, so the second is generated again.
    buildLand({ ...request, choices: { ...request.choices, seed: 8 } });
    expect(buildLand(request).heights).toEqual(first.heights);
    expect(Math.min(...first.heights)).toBe(0);
    expect(Math.max(...first.heights)).toBe(65535);
  });
});
