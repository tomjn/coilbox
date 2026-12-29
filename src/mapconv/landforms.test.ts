import { describe, expect, it } from "vitest";
import { edgeNoise, layLandforms, pathPieces } from "./landforms";
import type { Landform, Path, Ramp } from "./mapDoc";

const RAMP: Ramp = {
  id: "a",
  kind: "ramp",
  from: { x: 100, z: 100, height: 10 },
  to: { x: 300, z: 100, height: 110 },
  width: 64,
  side: 32,
  runIn: 48,
  runOut: 0,
};
const PATH: Path = {
  ...{ id: "p", kind: "path", curved: false, mode: "change" },
  points: [
    { x: 0, z: 0, height: 0 },
    { x: 100, z: 0, height: 0 },
  ],
  ...{ amount: 0, height: 0, width: 48, side: 32 },
  rough: { strength: 0, size: 64, seed: 1 },
};
const [LOW, HIGH] = [-200, 200];

/** The height at a place, with the landforms moved so that it is on a sample. */
function heightAt(x: number, z: number, landforms: Landform[], ground = 50) {
  const grid = { width: 129, height: 129 };
  const by = { x: 512 - x, z: 512 - z };
  const move = <T extends { x: number; z: number }>(at: T): T => ({
    ...at,
    x: at.x + by.x,
    z: at.z + by.z,
  });
  const words = new Uint16Array(129 * 129).fill(
    Math.round(((ground - LOW) / (HIGH - LOW)) * 65535),
  );
  const moved = landforms.map((one) =>
    one.kind === "ramp"
      ? { ...one, from: move(one.from), to: move(one.to) }
      : { ...one, points: one.points.map(move) },
  );
  layLandforms(words, grid, { low: LOW, high: HIGH }, moved);
  return LOW + (words[64 * 129 + 64] / 65535) * (HIGH - LOW);
}

/** The cases of the rule, which `landforms.rs` keeps to as well. */
describe("the rule", () => {
  it.each([
    [200, 100, 60],
    [200, 132, 60],
    [200, 148, 55],
    [200, 170, 50],
    [76, 100, 30],
    [76, 148, 40],
    [300, 100, 110],
    [304, 100, 50],
  ])("has a ramp at %d, %d at %d", (x, z, height) => {
    expect(heightAt(x, z, [RAMP])).toBeCloseTo(height, 1);
  });

  it.each([
    [0, 0, 0.531179258],
    [100, 20, -0.152511546],
    [100, -20, 0.21426601],
    [-40.5, 8, 0.224760325],
  ])("has the noise at %d, %d", (s, a, noise) => {
    expect(edgeNoise(s, a, { size: 64, seed: 1 })).toBeCloseTo(noise, 9);
  });

  it("takes a curve through its points", () => {
    const at = (x: number, z: number) => ({ x, z, height: 0 });
    const points = [at(0, 0), at(256, 0), at(256, 256)];
    const { pieces } = pathPieces({ ...PATH, curved: true, points });
    expect(pieces).toHaveLength(32);
    expect(pieces[15].to).toEqual(points[1]);
    // Halfway in each part, 2.56 times the case of the contract.
    expect(pieces[7].to.x).toBeCloseTo(56.25 * 2.56, 9);
    expect(pieces[7].to.z).toBeCloseTo(-6.25 * 2.56, 9);
    expect(pieces[23].to.x).toBeCloseTo(106.25 * 2.56, 9);
    expect(pieces[23].to.z).toBeCloseTo(43.75 * 2.56, 9);
  });
});
