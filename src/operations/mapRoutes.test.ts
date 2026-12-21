import type { FramePlugin } from "@picoframe/plugin-sdk";
import { describe, expect, it } from "vitest";
// The frame does not export its breadcrumb builder, so reach it by path, the
// way `recordsNav.test.ts` does.
import {
  buildCrumbResolvers,
  buildCrumbTrail,
} from "../../node_modules/@picoframe/frame/dist/routing/crumbs.js";

// Reaching the plugin list means importing every plugin, and a few register
// listeners on `window` as they load (same shim as `recordsNav.test.ts`).
Object.assign(globalThis, {
  window: { addEventListener() {}, removeEventListener() {} },
});

const { plugins } = await import("../app.plugins");

/**
 * The two maps and the map editor (issues #6365 and #6395). Their trails start
 * at Operations, the page the player opened them from, and not at Conquest or
 * Warpath, which are filters on that page now.
 */
describe("the breadcrumb of a map page", () => {
  const resolvers = buildCrumbResolvers(plugins as FramePlugin[]);
  const trail = (path: string) =>
    buildCrumbTrail(resolvers, path).crumbs as {
      label: string;
      to?: string;
    }[];
  const labels = (path: string) => trail(path).map((c) => c.label);

  it("starts a conquest's map with Operations, then the map", () => {
    expect(labels("/operations/conquest/g1")).toEqual(["Operations", "Galaxy"]);
  });

  it("starts a warpath run's map with Operations, then the run", () => {
    expect(labels("/operations/warpath/r1")).toEqual(["Operations", "Warpath"]);
  });

  it("starts the map editor with Operations, then the map", () => {
    expect(labels("/map-editor/m1")).toEqual(["Operations", "Map editor"]);
  });

  it("links the Operations crumb of a conquest and of a warpath run", () => {
    expect(trail("/operations/conquest/g1")[0].to).toBe("/operations");
    expect(trail("/operations/warpath/r1")[0].to).toBe("/operations");
  });
});
