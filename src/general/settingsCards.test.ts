import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

/**
 * The rules in `src/index.css` that keep the settings cards inside the window
 * hang on picoframe's own markup (#7199), and a rule that matches nothing looks
 * like a rule that works.
 */
const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

const CSS = read("../index.css");
const SETTINGS = read(
  "../../node_modules/@picoframe/frame/dist/pages/Settings.js",
);

it("lets the card list shrink and its text wrap", () => {
  expect(CSS).toMatch(
    /ul:has\(> li > a\.group\[href\^="#\/settings\/"\]\) \{[^}]*grid-template-columns: minmax\(0, 1fr\);/,
  );
  expect(CSS).toMatch(
    /li > a\.group\[href\^="#\/settings\/"\] \.truncate \{[^}]*white-space: normal;/,
  );
});

it("targets markup picoframe still ships", () => {
  expect(SETTINGS).toContain('_jsx("ul", { className: "grid gap-2"');
  // The card, and the title and description inside it.
  expect(SETTINGS).toMatch(
    /_jsx\("li", \{ children: _jsxs\(NavLink, \{ to: `\/settings\/\$\{node\.id\}`, className: "group [^\n]*"block truncate text-sm font-medium"[^\n]*"block truncate text-xs text-muted-foreground"/,
  );
});
