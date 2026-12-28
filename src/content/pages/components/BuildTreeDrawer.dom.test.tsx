// @vitest-environment happy-dom
/**
 * The drawer's focus panel and search box (issue #384), driven with a real DOM.
 * React Flow is stood in for by one button per node that fires `onNodeClick`
 * and `onPaneClick`, and the panel's model viewport by nothing, so what is under
 * test is the drawer's own state: click or search focuses a unit, and the panel
 * then shows that unit's stats.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createElement, type ReactNode, useSyncExternalStore } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UnitDatasetEntry } from "../../bindings";

const motion = vi.hoisted(() => ({ reduce: false, fitView: vi.fn() }));
/** The size React Flow last measured for the tree view, set with `measure`. */
const view = vi.hoisted(() => ({
  size: { width: 900, height: 600 },
  changed: new Set<() => void>(),
}));
vi.mock("@/general/display", () => ({
  useReduceMotion: () => motion.reduce,
}));
vi.mock("@xyflow/react", () => ({
  ReactFlow: (props: {
    nodes: {
      id: string;
      data: { label: string };
      style?: { transition?: string };
    }[];
    children?: ReactNode;
    onNodeClick?: (e: unknown, node: { id: string }) => void;
    onPaneClick?: () => void;
    onPointerDownCapture?: () => void;
    onWheelCapture?: () => void;
    onClickCapture?: () => void;
  }) =>
    createElement(
      "div",
      {
        "data-testid": "flow",
        onPointerDownCapture: props.onPointerDownCapture,
        onWheelCapture: props.onWheelCapture,
        onClickCapture: props.onClickCapture,
      },
      createElement("button", {
        type: "button",
        "data-testid": "pane",
        onClick: () => props.onPaneClick?.(),
      }),
      props.nodes.map((n) =>
        createElement(
          "button",
          {
            key: n.id,
            type: "button",
            "data-node-id": n.id,
            "data-transition": n.style?.transition,
            onClick: () => props.onNodeClick?.({}, n),
          },
          n.data.label,
        ),
      ),
      props.children,
    ),
  Background: () => null,
  Controls: () => null,
  MiniMap: () => null,
  Handle: () => null,
  MarkerType: { ArrowClosed: "arrowclosed" },
  Position: { Top: "top", Bottom: "bottom" },
  useReactFlow: () => ({ fitView: motion.fitView }),
  useViewportStore: (select: (state: typeof view.size) => unknown) =>
    useSyncExternalStore(
      (changed) => {
        view.changed.add(changed);
        return () => view.changed.delete(changed);
      },
      () => select(view.size),
    ),
}));
vi.mock("@xyflow/react/dist/style.css", () => ({}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: async () => ({}),
}));
vi.mock("../../config", () => ({
  useUnitsyncUnitBuildpics: () => null,
  useUnitsyncUnitModel: () => ({
    model: null,
    loading: false,
    failed: false,
    error: null,
    retry: () => {},
  }),
}));
vi.mock("./BuildTreeExportButton", () => ({
  BuildTreeExportButton: () => null,
}));
vi.mock("./ModelViewport", () => ({
  ModelViewport: () => null,
  ModelNotes: () => null,
  Note: ({ children }: { children?: unknown }) =>
    createElement("p", {}, children as never),
}));
vi.mock("@/hub/assets/renderTop", () => ({
  RENDER_VERSION: 1,
  renderUnit: async () => ({}),
}));

const { BuildTreeDrawer } = await import("./BuildTreeDrawer");

function unit(
  name: string,
  fullName: string,
  buildOptions: string[] = [],
  stats?: Record<string, unknown>,
): UnitDatasetEntry {
  return { name, fullName, buildOptions, stats } as UnitDatasetEntry;
}

const units = [
  unit("armcom", "Arm Commander", ["armlab", "armsolar"]),
  unit("armlab", "Bot Lab", ["armpw"], {
    health: 1500,
    metalCost: 650,
    weapons: [{ damage: 12, reload: 0.5, range: 180, projectile: "laser" }],
  }),
  unit("armsolar", "Solar Collector"),
  unit("armpw", "Peewee", [], { health: 250, energyCost: 900 }),
];

function renderDrawer() {
  return render(
    createElement(BuildTreeDrawer, {
      enginePath: "",
      dataDir: "",
      gameArchive: "",
      sides: [{ name: "Arm", startUnit: "armcom" }] as never,
      units,
      initialSide: "Arm",
    }),
  );
}

const nodeButton = (id: string) =>
  document.querySelector(`[data-node-id="${id}"]`) as HTMLElement;
const measure = (width: number) =>
  act(() => {
    view.size = { width, height: 600 };
    for (const changed of view.changed) changed();
  });
/** Waits for the fit that follows a click, then forgets it. */
const fitted = async () => {
  await vi.waitFor(() => expect(motion.fitView).toHaveBeenCalled());
  motion.fitView.mockClear();
};
const panel = () => document.querySelector("aside");
const search = () => screen.getByRole("combobox");

afterEach(() => {
  cleanup();
  motion.reduce = false;
  motion.fitView.mockClear();
  view.size = { width: 900, height: 600 };
});

describe("framing the units when the panel changes the tree view's size", () => {
  async function clickLab() {
    renderDrawer();
    await fitted();
    fireEvent.click(nodeButton("armlab"));
    await fitted();
  }
  const framed = () =>
    motion.fitView.mock.lastCall?.[0].nodes?.map((n: { id: string }) => n.id);

  it("frames the clicked unit and its neighbours again once the panel has opened", async () => {
    await clickLab();
    measure(600);
    expect(motion.fitView).toHaveBeenCalledTimes(1);
    expect(framed().sort()).toEqual(["armcom", "armlab", "armpw"]);
  });

  it("frames the whole tree again once the panel has closed", async () => {
    await clickLab();
    measure(600);
    motion.fitView.mockClear();
    fireEvent.click(screen.getByTestId("pane"));
    await fitted();
    measure(900);
    expect(motion.fitView).toHaveBeenCalledTimes(1);
    expect(framed()).toBeUndefined();
  });

  it.each([
    ["dragged", (el: HTMLElement) => fireEvent.pointerDown(el)],
    ["scrolled", (el: HTMLElement) => fireEvent.wheel(el)],
    // A button of the tree view, pressed with the keyboard.
    ["zoomed", (el: HTMLElement) => fireEvent.click(el)],
  ])("leaves a view the player has %s where it is", async (_, move) => {
    await clickLab();
    move(screen.getByTestId("flow"));
    measure(600);
    expect(motion.fitView).not.toHaveBeenCalled();
  });

  it("leaves the view alone when only the window changes size", async () => {
    await clickLab();
    measure(600);
    motion.fitView.mockClear();
    measure(700);
    expect(motion.fitView).not.toHaveBeenCalled();
  });
});

describe("reduced motion", () => {
  const css = () => document.querySelector("body style")?.textContent ?? "";

  it("snaps to the focus when coilbox's setting asks for less motion", async () => {
    motion.reduce = true;
    renderDrawer();
    fireEvent.click(nodeButton("armlab"));
    expect(nodeButton("armlab").dataset.transition).toBe(
      "transform 0ms ease, opacity 0ms",
    );
    expect(css()).not.toContain("transition");
    await vi.waitFor(() => expect(motion.fitView).toHaveBeenCalled());
    expect(motion.fitView.mock.lastCall?.[0]).toMatchObject({ duration: 0 });
  });

  it("slides to the focus otherwise, whatever the system asks for", async () => {
    renderDrawer();
    fireEvent.click(nodeButton("armlab"));
    expect(nodeButton("armlab").dataset.transition).toBe(
      "transform 360ms ease, opacity 360ms",
    );
    // An inline transition replaces a rule for the same node, so there is none.
    expect(css()).not.toContain("react-flow__node");
    // The setting already takes the system's preference into account.
    expect(css()).not.toContain("prefers-reduced-motion");
    await vi.waitFor(() => expect(motion.fitView).toHaveBeenCalled());
    expect(motion.fitView.mock.lastCall?.[0]).toMatchObject({ duration: 400 });
  });
});

describe("the focus panel", () => {
  it("is closed until a unit is clicked", () => {
    renderDrawer();
    expect(panel()).toBeNull();
  });

  it("shows the clicked unit's stats and weapons beside the tree", () => {
    renderDrawer();
    fireEvent.click(nodeButton("armlab"));
    const text = panel()?.textContent ?? "";
    expect(text).toContain("Bot Lab");
    expect(text).toContain("Health");
    expect(text).toContain("1500");
    expect(text).toContain("Metal cost");
    expect(text).toContain("650");
    expect(text).toContain("laser");
    expect(text).not.toContain("Energy cost");
  });

  it("swaps to another unit's stats when that unit is clicked", () => {
    renderDrawer();
    fireEvent.click(nodeButton("armlab"));
    fireEvent.click(nodeButton("armpw"));
    const text = panel()?.textContent ?? "";
    expect(text).toContain("Peewee");
    expect(text).toContain("250");
    expect(text).toContain("Energy cost");
    expect(text).not.toContain("650");
  });

  it("still opens for a unit with no stats, without a stats block", () => {
    renderDrawer();
    fireEvent.click(nodeButton("armsolar"));
    expect(panel()?.textContent).toContain("Solar Collector");
    expect(panel()?.querySelector("dl")).toBeNull();
  });

  it("closes when the empty pane is clicked", () => {
    renderDrawer();
    fireEvent.click(nodeButton("armlab"));
    fireEvent.click(screen.getByTestId("pane"));
    expect(panel()).toBeNull();
  });
});

describe("the search box", () => {
  it("lists matching units by name or def key", () => {
    renderDrawer();
    fireEvent.change(search(), { target: { value: "lab" } });
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0].textContent).toContain("Bot Lab");
    expect(options[0].textContent).toContain("armlab");
    fireEvent.change(search(), { target: { value: "armp" } });
    expect(screen.getByRole("option").textContent).toContain("Peewee");
  });

  it("says so when nothing matches", () => {
    renderDrawer();
    fireEvent.change(search(), { target: { value: "zzz" } });
    expect(screen.queryByRole("option")).toBeNull();
    expect(screen.getByText("No units match.")).toBeTruthy();
  });

  it("focuses the picked unit, showing its stats, and clears the box", () => {
    renderDrawer();
    fireEvent.change(search(), { target: { value: "peewee" } });
    fireEvent.mouseDown(screen.getByRole("option"));
    expect(panel()?.textContent).toContain("Peewee");
    expect(panel()?.textContent).toContain("250");
    expect((search() as HTMLInputElement).value).toBe("");
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("picks the highlighted result on Enter and moves it with the arrows", () => {
    renderDrawer();
    // Every def key starts with "ar", so all four match, in label order.
    fireEvent.change(search(), { target: { value: "ar" } });
    const labels = screen.getAllByRole("option").map((o) => o.textContent);
    expect(labels).toHaveLength(4);
    expect(labels[1]).toContain("Bot Lab");
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1].getAttribute("aria-selected")).toBe(
      "true",
    );
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(panel()?.textContent).toContain("Bot Lab");
  });

  it("clears the box on the first Escape and leaves focus on the second", () => {
    renderDrawer();
    fireEvent.click(nodeButton("armlab"));
    fireEvent.change(search(), { target: { value: "bot" } });
    fireEvent.keyDown(search(), { key: "Escape" });
    expect((search() as HTMLInputElement).value).toBe("");
    expect(panel()).not.toBeNull();
    // The drawer's own Escape handler is on the window.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(panel()).toBeNull();
  });
});
