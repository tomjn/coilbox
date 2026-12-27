import { describe, expect, it } from "vitest";
import type { Unrest } from "../unrest";
import { fireEmitters } from "./fires";

const nodes = [
  { id: "a", pos: [10, 20] as [number, number] },
  { id: "b", pos: [30, 40] as [number, number] },
  { id: "c", pos: [50, 60] as [number, number] },
];

const unrest = (entries: Record<string, Unrest>) =>
  new Map(Object.entries(entries));

describe("fireEmitters", () => {
  it("draws nothing on a quiet map", () => {
    expect(fireEmitters(nodes, undefined, undefined)).toEqual([]);
    expect(fireEmitters(nodes, new Map(), undefined)).toEqual([]);
  });

  it("puts smoke and then flame over a burning location", () => {
    const drawn = fireEmitters(nodes, unrest({ b: "burning" }), undefined);
    expect(drawn.map((e) => [e.pos, e.sprite, e.blend])).toEqual([
      [[30, 40], "puff", "alpha"],
      [[30, 40], "soft", "add"],
    ]);
  });

  it("puts one thinner wisp and no flame over a smouldering location", () => {
    const [wisp, ...rest] = fireEmitters(
      nodes,
      unrest({ c: "smouldering" }),
      undefined,
    );
    const [smoke] = fireEmitters(nodes, unrest({ c: "burning" }), undefined);
    expect(rest).toEqual([]);
    expect(wisp.pos).toEqual([50, 60]);
    expect(wisp.blend).toBe("alpha");
    expect(wisp.count).toBeLessThan(smoke.count);
    expect(wisp.size[1]).toBeLessThan(smoke.size[1]);
  });

  it("draws nothing over a location in the fog", () => {
    const fought = unrest({ a: "burning", b: "burning", c: "smouldering" });
    const drawn = fireEmitters(nodes, fought, new Set(["b"]));
    expect(new Set(drawn.map((e) => e.pos.join()))).toEqual(new Set(["30,40"]));
    expect(fireEmitters(nodes, fought, new Set())).toEqual([]);
  });

  it("passes over a location that has left the map", () => {
    expect(fireEmitters(nodes, unrest({ gone: "burning" }), undefined)).toEqual(
      [],
    );
  });
});
