// @vitest-environment happy-dom

/**
 * The parts drawer's header in each of its layouts (#7522): which controls it
 * shows, what the icon buttons are called, and the mark on Filters. Which
 * layout a width gives is in `useRowLayout.dom.test.tsx`.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useInventoryView } from "../../inventory";
import type { LoadedPack } from "../../pack";
import type { RowLayout } from "./useRowLayout";

const state = vi.hoisted(() => ({
  layout: "wide" as RowLayout,
  measuring: false,
  settings: new Map<string, unknown>(),
}));

vi.mock("./useRowLayout", () => ({
  SLACK: {},
  useRowLayout: () => ({ layout: state.layout, measuring: state.measuring }),
}));
vi.mock("@picoframe/frame", async (importOriginal) => {
  const { useState } = await import("react");
  return {
    ...(await importOriginal<typeof import("@picoframe/frame")>()),
    useSetting: (key: string, fallback: unknown) => {
      const [, bump] = useState(0);
      return [
        state.settings.has(key) ? state.settings.get(key) : fallback,
        (next: unknown) => {
          state.settings.set(key, next);
          bump((n) => n + 1);
        },
      ];
    },
  };
});

import { StripHeader, type StripTab } from "./StripHeader";

const packWith = (packs: string[]) =>
  ({
    manifest: {
      categories: [{ id: "grey", label: "Grey" }],
      swatches: [{ id: "grey" }],
    },
    library: {
      packs: packs.map((id) => ({ id })),
      atlases: [],
      dir: "",
      problems: [],
    },
    parts: [],
    byId: new Map(),
  }) as unknown as LoadedPack;
const onePack = packWith(["lego"]);
const twoPacks = packWith(["lego", "indoor"]);

const loadFile = vi.fn();

function Header({
  pack = onePack,
  hasInventory = true,
  timelineOff = false,
  startOpen = true,
}: {
  pack?: LoadedPack;
  hasInventory?: boolean;
  timelineOff?: boolean;
  startOpen?: boolean;
}) {
  const view = useInventoryView(pack, []);
  const [tab, setTab] = useState<StripTab>(
    hasInventory ? "inventory" : "script",
  );
  const [open, setOpen] = useState(startOpen);
  const [full, setFull] = useState(false);
  return (
    <StripHeader
      tab={tab}
      onTab={(next) => {
        setTab(next);
        setOpen(true);
      }}
      hasInventory={hasInventory}
      timelineOff={timelineOff}
      open={open}
      onToggleOpen={() => setOpen(!open)}
      full={full}
      onToggleFull={() => setFull(!full)}
      view={view}
      pack={pack}
      compounds={[]}
      onLoadModuleFile={loadFile}
    />
  );
}

/** Every control by role and name, in the order the row has them. */
function controls(root: HTMLElement) {
  return [
    ...root.querySelectorAll<HTMLElement>(
      "button, input, [role=tab], [role=combobox]",
    ),
  ].map((node) => {
    const role =
      node.getAttribute("role") ??
      (node.tagName === "INPUT" ? "box" : "button");
    return `${role} ${node.getAttribute("aria-label") ?? node.textContent?.trim()}`;
  });
}

function show(layout: RowLayout, props: Parameters<typeof Header>[0] = {}) {
  state.layout = layout;
  return render(<Header {...props} />);
}

/** Radix opens a menu on pointer down or a key, and a popover on click. */
function openFilters() {
  fireEvent.click(screen.getByRole("button", { name: /^Filters/ }));
  return within(screen.getByRole("dialog", { name: "Filters" }));
}
function pick(menu: HTMLElement, option: string) {
  fireEvent.click(menu);
  fireEvent.click(screen.getByRole("option", { name: option }));
}

beforeEach(() => {
  state.settings.clear();
  state.measuring = false;
  loadFile.mockReset();
});
afterEach(cleanup);

describe("the controls in each layout", () => {
  it("are words on Wide", () => {
    const { container } = show("wide", { pack: twoPacks });
    expect(controls(container)).toEqual([
      "button Hide the parts",
      "button Inventory",
      "button Script",
      "button Timeline",
      "tab All",
      "tab Parts",
      "tab Compound parts",
      "tab Game units",
      "box Search the inventory",
      "combobox Category",
      "combobox Parts pack",
      "radio Recent",
      "radio Favourites",
      "button Load from file",
      "button Fill the window with this panel",
    ]);
    expect(screen.getByRole("button", { name: "Script" }).textContent).toBe(
      "Script",
    );
    expect(screen.getByRole("radio", { name: "Recent" }).textContent).toBe(
      "Recent",
    );
  });

  it("are icons and menus on Medium, each with its name", () => {
    const { container } = show("medium", { pack: twoPacks });
    expect(controls(container)).toEqual([
      "button Hide the parts",
      "button Inventory",
      "button Script",
      "button Timeline",
      "combobox Kind",
      "box Search the inventory",
      "combobox Category",
      "combobox Parts pack",
      "radio Recent",
      "radio Favourites",
      "button Load from file",
      "button Fill the window with this panel",
    ]);
    for (const name of ["Inventory", "Script", "Timeline"]) {
      expect(screen.getByRole("button", { name }).textContent).toBe("");
    }
    for (const name of ["Recent", "Favourites"]) {
      expect(screen.getByRole("radio", { name }).textContent).toBe("");
    }
  });

  it("are a tab menu, the search box and Filters on Narrow", () => {
    const { container } = show("narrow", { pack: twoPacks });
    expect(controls(container)).toEqual([
      "button Hide the parts",
      "button Inventory",
      "box Search the inventory",
      "button Filters",
      "button Fill the window with this panel",
    ]);
  });

  it("puts everything else in Filters on Narrow", () => {
    show("narrow", { pack: twoPacks });
    openFilters();
    expect(controls(screen.getByRole("dialog", { name: "Filters" }))).toEqual([
      "combobox Kind",
      "combobox Category",
      "combobox Parts pack",
      "radio Recent",
      "radio Favourites",
      "button Load from file",
    ]);
  });

  it("leave out the pack menu with one pack", () => {
    show("medium");
    expect(screen.queryByRole("combobox", { name: "Parts pack" })).toBeNull();
    cleanup();
    show("narrow");
    openFilters();
    expect(screen.queryByRole("combobox", { name: "Parts pack" })).toBeNull();
  });

  it("have no filters while the drawer is closed or on another tab", () => {
    show("medium", { startOpen: false });
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Inventory" }));
    expect(screen.getByRole("textbox")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Script" }));
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("are all there while it measures, even with the drawer closed", () => {
    state.measuring = true;
    show("wide", { startOpen: false });
    expect(screen.getByRole("textbox")).toBeTruthy();
  });
});

describe("the state of the controls", () => {
  it("says which icon button is on", () => {
    show("medium");
    const pressed = (name: string) =>
      screen.getByRole("button", { name }).getAttribute("aria-pressed");
    expect(pressed("Inventory")).toBe("true");
    expect(pressed("Script")).toBe("false");
    const recent = screen.getByRole("radio", { name: "Recent" });
    expect(recent.getAttribute("data-state")).toBe("off");
    fireEvent.click(recent);
    expect(recent.getAttribute("data-state")).toBe("on");
    expect(recent.getAttribute("aria-checked")).toBe("true");
  });

  it("keeps the search and the filters when the layout changes", () => {
    show("medium");
    const again = screen.getByRole("textbox") as HTMLInputElement;
    fireEvent.change(again, { target: { value: "beam" } });
    again.focus();
    pick(screen.getByRole("combobox", { name: "Kind" }), "Parts");
    again.focus();
    state.layout = "wide";
    fireEvent.click(screen.getByRole("radio", { name: "Recent" }));
    expect(screen.getByRole("textbox")).toBe(again);
    expect(document.activeElement).toBe(again);
    expect(again.value).toBe("beam");
    expect(
      screen.getByRole("tab", { name: "Parts" }).getAttribute("aria-selected"),
    ).toBe("true");
    expect(
      screen.getByRole("radio", { name: "Recent" }).getAttribute("data-state"),
    ).toBe("on");
  });

  it("opens another tab from the Narrow menu", () => {
    show("narrow");
    fireEvent.keyDown(screen.getByRole("button", { name: "Inventory" }), {
      key: "Enter",
    });
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Timeline" }));
    expect(screen.getByRole("button", { name: "Timeline" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Hide the timeline" }),
    ).toBeTruthy();
  });

  it("switches Timeline off with its reason, and has no Inventory, for an imported unit", () => {
    show("narrow", { hasInventory: false, timelineOff: true });
    fireEvent.keyDown(screen.getByRole("button", { name: "Script" }), {
      key: "Enter",
    });
    const items = screen.getAllByRole("menuitemradio");
    expect(items).toHaveLength(2);
    expect(items[1].textContent).toContain("This unit runs its own script");
    expect(items[1].getAttribute("aria-disabled")).toBe("true");
  });
});

describe("the mark on Filters", () => {
  const mark = () => document.querySelector("[data-slot=filters-on]");

  it("is off until a filter is on, and then names it", () => {
    show("narrow", { pack: twoPacks });
    expect(mark()).toBeNull();
    const popover = openFilters();
    pick(popover.getByRole("combobox", { name: "Kind" }), "Parts");
    expect(mark()).toBeTruthy();
    pick(popover.getByRole("combobox", { name: "Category" }), "Grey");
    pick(popover.getByRole("combobox", { name: "Parts pack" }), "indoor");
    fireEvent.click(popover.getByRole("radio", { name: "Recent" }));
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
    expect(
      screen.getByRole("button", {
        name: "Filters: Parts, Grey, indoor, Recent",
      }),
    ).toBeTruthy();
  });

  it("is not there for a search, which is on screen", () => {
    show("narrow");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "x" } });
    expect(mark()).toBeNull();
  });

  it("closes the popover to load a file", () => {
    show("narrow");
    const popover = openFilters();
    fireEvent.click(popover.getByRole("button", { name: "Load from file" }));
    expect(loadFile).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
