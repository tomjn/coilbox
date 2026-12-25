import { describe, expect, it } from "vitest";

import { doctestLines } from "./doctests.mjs";

/** A documented function whose doc comment holds `lines`. */
const documented = (...lines) =>
  [...lines.map((line) => `/// ${line}`.trimEnd()), "fn a() {}"].join("\n");

describe("doctestLines", () => {
  it.each([
    "```",
    "```rust",
    "```rust,no_run",
    "```should_panic",
    "```ignore",
    "```compile_fail,E0277",
    "```edition2021",
    "~~~",
  ])("finds a block opened with %s", (fence) => {
    expect(
      doctestLines(documented("Text.", "", fence, "a();", fence.slice(0, 3))),
    ).toEqual([3]);
  });

  it.each(["```text", "```json", "```sh", "```lua"])(
    "passes over a block opened with %s, and its closing fence",
    (fence) => {
      expect(doctestLines(documented(fence, "    a", "```"))).toEqual([]);
    },
  );

  it("finds a Rust block after one in another language", () => {
    expect(
      doctestLines(documented("```text", "a", "```", "", "```", "a();", "```")),
    ).toEqual([5]);
  });

  it("finds an indented block", () => {
    expect(doctestLines(documented("Text.", "", "    a();"))).toEqual([3]);
  });

  it("passes over a list item's own second paragraph", () => {
    expect(doctestLines(documented("- One.", "", "    More of one."))).toEqual(
      [],
    );
  });

  it("finds a doc attribute, whose text it cannot read", () => {
    expect(
      doctestLines('#![doc = include_str!("../README.md")]\nfn a() {}'),
    ).toEqual([1]);
  });

  it("reads inner doc comments", () => {
    expect(doctestLines("//! ```\n//! a();\n//! ```")).toEqual([1]);
  });

  it("passes over code and ordinary comments", () => {
    expect(doctestLines("// ```\n//     a();\nfn a() {}\n")).toEqual([]);
  });
});
