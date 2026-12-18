import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

/**
 * The wrap rules in `src/index.css` hang on picoframe's own top bar markup
 * (#6305), and a rule that matches nothing looks like a rule that works.
 */
const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

const CSS = read("../index.css");
const TOPBAR = read(
  "../../node_modules/@picoframe/frame/dist/layout/TopBar.js",
);

it("wraps the right hand group and lets the bar grow", () => {
  expect(CSS).toMatch(
    /\[data-slot="topbar-center"\] \+ div \{[^}]*flex-wrap: wrap;/,
  );
  expect(CSS).toMatch(
    /header:has\(> \[data-slot="topbar-center"\]\) \{[^}]*height: auto;/,
  );
});

it("targets markup picoframe still ships", () => {
  expect(TOPBAR).toContain('"data-slot": "breadcrumbs"');
  // The group after the centre one holds the `topbar.right` slot.
  expect(TOPBAR).toMatch(
    /"data-slot": "topbar-center".*id: "topbar\.center" \}\) \}\), _jsx\("div", \{[^\n]*id: "topbar\.right"/,
  );
});
