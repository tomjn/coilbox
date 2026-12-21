import { describe, expect, it } from "vitest";
import type { Operation, OperationGroup } from "./operations";
import { pictureOrder } from "./pictureQueue";

function run(id: string): Operation {
  return { kind: "warpath", key: `warpath:${id}`, id } as Operation;
}

const lost = { kind: "lost", key: "lost:x", id: "x" } as Operation;

function group(game: string, ...operations: Operation[]): OperationGroup {
  return { game, operations };
}

const keys = (ops: Operation[]) => ops.map((op) => op.key);

describe("pictureOrder", () => {
  const a1 = run("a1");
  const a2 = run("a2");
  const a3 = run("a3");
  const b1 = run("b1");
  const b2 = run("b2");

  it("puts the selected card first, then its game in shelf order", () => {
    const groups = [group("A", a1, a2, a3), group("B", b1, b2)];
    expect(keys(pictureOrder(groups, [], "warpath:a2"))).toEqual([
      "warpath:a2",
      "warpath:a1",
      "warpath:a3",
      "warpath:b1",
      "warpath:b2",
    ]);
  });

  it("takes the selected game before the other games, whichever is listed first", () => {
    const groups = [group("A", a1), group("B", b1, b2)];
    expect(keys(pictureOrder(groups, [], "warpath:b2"))).toEqual([
      "warpath:b2",
      "warpath:b1",
      "warpath:a1",
    ]);
  });

  it("follows the page's own order with nothing selected", () => {
    const groups = [group("A", a1, a2), group("B", b1)];
    expect(keys(pictureOrder(groups, [], undefined))).toEqual([
      "warpath:a1",
      "warpath:a2",
      "warpath:b1",
    ]);
  });

  it("ends with the operations a filter hides from the shelf", () => {
    const groups = [group("A", a1)];
    expect(keys(pictureOrder(groups, [b1, a1, b2], "warpath:a1"))).toEqual([
      "warpath:a1",
      "warpath:b1",
      "warpath:b2",
    ]);
  });

  it("leaves out a lost operation and names none twice", () => {
    const groups = [group("A", a1, lost)];
    expect(keys(pictureOrder(groups, [lost, a1, a2], "warpath:a1"))).toEqual([
      "warpath:a1",
      "warpath:a2",
    ]);
  });
});
