import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { clampPanel, MIN_COLUMN, NARROW, PANEL_WIDTH } from "./previewLayout";

const read = (path: string) =>
  readFileSync(resolve(process.cwd(), path), "utf8");

/** picoframe does not export the width its sidebar starts at. */
const sidebar = Number(
  read("node_modules/@picoframe/frame/dist/layout/Sidebar.js").match(
    /SIDEBAR_DEFAULT_WIDTH = (\d+)/,
  )?.[1],
);
const { width } = JSON.parse(read("src-tauri/tauri.conf.json")).app.windows[0];

it("keeps the settings beside the map in the window coilbox opens with", () => {
  expect(sidebar).toBe(192);
  expect(width - sidebar).toBeGreaterThanOrEqual(NARROW);
  // With the sidebar dragged to 240 as well.
  expect(NARROW).toBe(width - 240);
  expect(clampPanel(PANEL_WIDTH, NARROW)).toBe(MIN_COLUMN);
});
