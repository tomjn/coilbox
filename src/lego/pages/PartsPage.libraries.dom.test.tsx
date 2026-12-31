// @vitest-environment happy-dom

/**
 * The Lego parts page with two parts libraries (#7490), with its real filters.
 * The grid is a list of names, because it draws with WebGL.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { twoLibraries } from "../fixtures/secondLibrary";
import type { InventoryView } from "../inventory";
import type { LegoLibraries } from "../pack";

const store = vi.hoisted(() => ({ values: new Map<string, unknown>() }));
vi.mock("@picoframe/frame", async (importOriginal) => {
  const { useState } = await import("react");
  return {
    ...(await importOriginal<typeof import("@picoframe/frame")>()),
    useSetting: (key: string, fallback: unknown) => {
      const [, bump] = useState(0);
      return [
        store.values.has(key) ? store.values.get(key) : fallback,
        (next: unknown) => {
          store.values.set(key, next);
          bump((n) => n + 1);
        },
      ];
    },
  };
});

let installed: LegoLibraries;
vi.mock("../pack", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../pack")>()),
  loadLibraries: () => Promise.resolve(installed),
}));
vi.mock("../projects", () => ({
  deleteCompound: vi.fn(),
  saveCompound: vi.fn(),
  documentBeingSaved: () => undefined,
  useLegoCompounds: () => ({ compounds: [], loading: false }),
  useModules: () => [],
}));
vi.mock("../useModuleShare", () => ({
  useShareModule: () => () => {},
  useSharedModuleImport: () => {},
}));
vi.mock("../colourwayColours", () => ({
  useColourwayColours: () => new Map(),
}));
vi.mock("./components/Inventory", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./components/Inventory")>()),
  InventoryGrids: ({ view }: { view: InventoryView }) => (
    <ul aria-label="grid">
      {view.parts.map((part) => (
        <li key={part.id}>{part.name}</li>
      ))}
    </ul>
  ),
}));

import PartsPage from "./PartsPage";

const show = () =>
  render(
    <MemoryRouter>
      <PartsPage />
    </MemoryRouter>,
  );
const listed = async () =>
  within(await screen.findByLabelText("grid"))
    .queryAllByRole("listitem")
    .map((item) => item.textContent);
const choose = async (name: string) => {
  fireEvent.click(screen.getByRole("combobox", { name: "Library" }));
  fireEvent.click(await screen.findByRole("option", { name }));
};

beforeEach(() => {
  installed = twoLibraries();
  store.values.clear();
});
afterEach(cleanup);

it("shows the first library, and the other's parts alone once chosen", async () => {
  show();
  const first = installed.all[0].parts.length;
  expect(await listed()).toHaveLength(first);

  await choose("Indoor");
  expect(await listed()).toEqual(["hull wall panel 64", "glow lens 8"]);
});

it("filters the chosen library, and drops the filter with the library", async () => {
  show();
  await listed();
  await choose("Indoor");
  fireEvent.click(screen.getByRole("combobox", { name: "Category" }));
  fireEvent.click(await screen.findByRole("option", { name: "Lamps" }));
  expect(await listed()).toEqual(["glow lens 8"]);

  await choose("Lego blocks");
  expect(await listed()).toHaveLength(installed.all[0].parts.length);
});

it("opens on the library chosen last", async () => {
  const page = show();
  await listed();
  await choose("Indoor");
  page.unmount();
  show();
  expect(await listed()).toHaveLength(2);
});
