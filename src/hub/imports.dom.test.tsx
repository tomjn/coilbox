// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { HubItem } from "./api";
import type { HubImportRecord } from "./importRecord";

const records: HubImportRecord[] = [
  {
    id: "hub-module",
    refs: ["saved-module"],
    route: "/lego/parts",
    at: "2026-11-01T00:00:00.000Z",
  },
];

vi.mock("@picoframe/frame", () => ({
  useSetting: () => [records, () => {}],
}));
vi.mock("@/play/presets", () => ({
  presetRoute: (id: string) => `/play/presets/${id}`,
  useSkirmishPresets: () => ({ presets: [{ id: "saved-module" }] }),
}));
vi.mock("@/conquest/conquests", () => ({
  useGalaxies: () => ({ galaxies: [], loading: false }),
}));
vi.mock("@/runlite/runs", () => ({
  useRuns: () => ({ runs: {}, loading: false }),
}));
vi.mock("@/scenario/scenarios", () => ({
  scenarioRoute: (id: string) => `/campaign?scenario=${id}`,
  useScenarios: () => ({ scenarios: [], loading: false }),
}));
vi.mock("@/blueprint/store", () => ({
  blueprintRoute: (id: string) => `/blueprints/${id}`,
  useBlueprintLibrary: () => ({ records: [], loading: false }),
}));
let modules: { id: string }[] = [];
vi.mock("@/lego/projects", () => ({
  useLegoCompounds: () => ({ compounds: modules, loading: false }),
}));
vi.mock("@/play/config", () => ({
  usePreferredTarget: () => ({ target: null }),
}));
vi.mock("@/content/config", () => ({
  useUnitsyncScan: () => ({ data: null }),
}));
vi.mock("./importCount", () => ({ useReportHubImport: () => () => {} }));

const { useHubItemPresence } = await import("./imports");

const moduleItem: HubItem = {
  id: "hub-module",
  kind: "module",
  mode: null,
  title: "Turret",
  description: "",
  game_name: null,
  game_key: null,
  map_name: null,
  tags: [],
  author_name: "Someone",
  created_at: "2026-11-01T00:00:00.000Z",
};

it("finds an imported module among the saved modules and opens the parts page", () => {
  modules = [{ id: "saved-module" }];
  const { result } = renderHook(() => useHubItemPresence());
  expect(result.current(moduleItem)).toEqual({
    state: "here",
    route: "/lego/parts",
  });
});

it("says a module is gone once it is deleted, even when a preset has its id", () => {
  modules = [];
  const { result } = renderHook(() => useHubItemPresence());
  expect(result.current(moduleItem)).toEqual({ state: "gone" });
});
