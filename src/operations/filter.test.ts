import { describe, expect, it } from "vitest";
import { filterOperations } from "./filter";
import type { Operation } from "./operations";

const galaxy = (id: string): Operation =>
  ({ kind: "conquest", key: `conquest:${id}` }) as unknown as Operation;
const warpath = (id: string): Operation =>
  ({ kind: "warpath", key: `warpath:${id}` }) as unknown as Operation;
const lost = (id: string): Operation =>
  ({ kind: "lost", key: `lost:${id}` }) as unknown as Operation;
const map = (
  id: string,
  change: { source?: string; warpath?: boolean; conquest?: boolean } = {},
): Operation =>
  ({
    kind: "map",
    key: `map:${id}`,
    map: { source: change.source ?? "imported", warpath: !!change.warpath },
    ...(change.conquest && { state: {} }),
  }) as unknown as Operation;

const keys = (ops: readonly Operation[]) => ops.map((o) => o.key);

const all = [
  galaxy("g"),
  warpath("w"),
  lost("l"),
  map("plain"),
  map("played", { conquest: true }),
  map("crossable", { warpath: true }),
  map("bundled", { source: "bundled", conquest: true }),
];

describe("filterOperations", () => {
  it("keeps every card with no filter", () => {
    expect(keys(filterOperations(all, undefined))).toEqual(keys(all));
  });

  it("keeps conquests, lost conquests and maps with a conquest", () => {
    expect(keys(filterOperations(all, "conquest"))).toEqual([
      "conquest:g",
      "lost:l",
      "map:played",
      "map:bundled",
    ]);
  });

  it("keeps runs and maps a run can cross", () => {
    expect(keys(filterOperations(all, "warpath"))).toEqual([
      "warpath:w",
      "map:crossable",
    ]);
  });

  it("keeps imported maps, whatever is on them", () => {
    expect(keys(filterOperations(all, "maps"))).toEqual([
      "map:plain",
      "map:played",
      "map:crossable",
    ]);
  });
});
