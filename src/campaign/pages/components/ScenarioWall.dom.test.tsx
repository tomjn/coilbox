// @vitest-environment happy-dom
/**
 * The map wall (issue #6240): what each tile says and shows, where its picture
 * comes from, and moving along it by keyboard.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  thumbs: new Map<string, { url: string; width?: number; height?: number }>(),
  /** Holds back the read of the installed maps. */
  reading: null as Promise<void> | null,
  target: { enginePath: "/e", dataDir: "/d" } as object | null,
  asked: [] as string[],
  /** Hold back the hub's answers. */
  hubPicture: null as Promise<void> | null,
  hubFacts: null as Promise<void> | null,
  held: {} as Record<string, object>,
  facts: {} as Record<string, object>,
  /** Holds back the scan, and the maps it finds, else the thumbnails' maps. */
  scanning: null as Promise<void> | null,
  installed: null as string[] | null,
  /** Each map rendered on its own. */
  rendered: [] as string[],
}));
vi.mock("../../../content/config", () => ({
  THUMB_MINIMAP_MIP: 3,
  currentScan: async () => {
    await h.scanning;
    const names = h.installed ?? [...h.thumbs.keys()];
    return { maps: names.map((name) => ({ name })), games: [], errors: [] };
  },
  loadUnitsyncMinimap: async (
    _e: string,
    _d: string,
    map: string,
    mip: number,
  ) => {
    h.rendered.push(map);
    return {
      file: `own-${map}-${mip}.png`,
      widthElmos: 8192,
      heightElmos: 4096,
    };
  },
  primeThumbnails: async () => {
    await h.reading;
    return h.thumbs;
  },
  useUnitsyncThumbnails: () => ({ thumbs: h.thumbs }),
  useUnitsyncMinimap: (_e?: string, _d?: string, map?: string) => ({
    url: map ? `full-${map}.png` : null,
  }),
}));
vi.mock("../../../play/config", () => ({
  usePreferredTarget: () => ({ target: h.target, loading: false }),
}));
vi.mock("../../../general/display", () => ({ useReduceMotion: () => true }));
vi.mock("../../../hub/config", () => ({ useHubUrl: () => "https://hub" }));
vi.mock("../../../hub/assets/heldPictures", () => ({
  heldMapAsset: (picture: unknown) => picture,
  heldPicture: async (_: string, { map_name }: { map_name: string }) => {
    h.asked.push(map_name);
    await h.hubPicture;
    return h.held[map_name] ?? null;
  },
}));
vi.mock("../../../hub/maps/knownMaps", () => ({
  knownMap: async (_: string, name: string) => {
    await h.hubFacts;
    return h.facts[name] ?? null;
  },
}));

import { NOT_INSTALLED_PICTURE_CLASS } from "../../../hub/assets/NotInstalledStripes";
import { unitsyncThumbUrl } from "../../../lib/assetUrl";
import type { Scenario } from "../../../scenario/model";
import type { Release } from "../../../scenario/release";
import { ScenarioWall, type WallScenario } from "./ScenarioWall";

function entry(
  name: string,
  more: Partial<WallScenario> & { map?: string; release?: Release } = {},
): WallScenario {
  const { map = name, release, won = false, missing = false } = more;
  return {
    scenario: {
      id: name.toLowerCase(),
      name,
      release,
      setup: { mapName: map },
    } as Scenario,
    won,
    missing,
  };
}

const onEnter = vi.fn();
const onSelect = vi.fn();

function Wall({
  scenarios,
  placement = "beside",
  action,
  start = scenarios[0].scenario.id,
}: {
  scenarios: WallScenario[];
  placement?: "beside" | "under";
  action?: React.ReactNode;
  start?: string;
}) {
  const [selected, setSelected] = useState(start);
  const shown = scenarios.some((s) => s.scenario.id === selected);
  return (
    <ScenarioWall
      scenarios={scenarios}
      selectedId={shown ? selected : (scenarios[0]?.scenario.id ?? "")}
      placement={placement}
      onSelect={(id) => {
        onSelect(id);
        setSelected(id);
      }}
      onEnter={onEnter}
      action={action}
    />
  );
}

/** Renders, and lets the read of the installed maps finish. */
async function show(ui: React.ReactElement) {
  const view = render(ui);
  await act(async () => {});
  return view;
}

const tiles = () => screen.getAllByRole("button");
const tile = (name: string | RegExp) => screen.getByRole("button", { name });
const pictures = (name: string | RegExp) =>
  [...tile(name).querySelectorAll("img")].map((i) => i.getAttribute("src"));
const focused = () => document.activeElement?.getAttribute("aria-label");
const press = (key: string) =>
  fireEvent.keyDown(document.activeElement as Element, { key });

beforeEach(() => {
  h.thumbs = new Map(
    ["Alpha", "Beta", "Gamma", "Delta", "Echo"].map((name) => [
      name,
      { url: `${name}.png`, width: 64, height: 64 },
    ]),
  );
  h.reading = null;
  h.target = { enginePath: "/e", dataDir: "/d" };
  h.asked = [];
  h.hubPicture = null;
  h.hubFacts = null;
  h.held = {};
  h.facts = {};
  h.scanning = null;
  h.installed = null;
  h.rendered = [];
  onEnter.mockReset();
  onSelect.mockReset();
  // The scroller, with its 6px of padding and the pixel the wall keeps back,
  // has room for three 195px squares and two rows of them.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(713);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(413);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const five = () =>
  ["Alpha", "Beta", "Gamma", "Delta", "Echo"].map((n) => entry(n));

describe("a tile", () => {
  it("says every state it is in", async () => {
    await show(
      <Wall
        scenarios={[
          entry("Alpha", { won: true }),
          entry("Beta"),
          entry("Gamma", { missing: true, won: true }),
          entry("Delta", { release: { status: "draft", players: "locked" } }),
          entry("Echo", { release: { status: "soon", players: "hidden" } }),
        ]}
      />,
    );
    expect(tiles().map((b) => b.getAttribute("aria-label"))).toEqual([
      "Alpha, Selected, Won",
      "Beta",
      "Gamma, Won, Needs a download",
      "Delta, Draft",
      "Echo, Coming soon, Hidden",
    ]);
    expect(tile(/^Delta/).textContent).toContain("Draft");
    const dimmed = tiles().map((b) =>
      b
        .querySelector("[data-testid=tile-picture]")
        ?.className.includes("opacity"),
    );
    expect(dimmed).toEqual([false, false, true, false, false]);
  });

  it("has the height the layout gives it", async () => {
    await show(<Wall scenarios={five()} />);
    const items = screen.getAllByRole("listitem");
    expect(items.map((li) => li.style.height)).toEqual(Array(5).fill("195px"));
    expect(items.map((li) => li.style.width)).toEqual(Array(5).fill("195px"));
  });

  it("has the minimum height when the wall is under the text", async () => {
    await show(<Wall scenarios={five()} placement="under" />);
    for (const li of screen.getAllByRole("listitem"))
      expect(li.style.height).toBe("96px");
  });

  it("takes its shape from the map", async () => {
    h.thumbs.set("Alpha", { url: "a.png", width: 128, height: 64 });
    h.facts.Faraway = { width_elmos: 4096, height_elmos: 8192 };
    await show(
      <Wall
        scenarios={[entry("Alpha"), entry("Beta"), entry("Faraway")]}
        placement="under"
      />,
    );
    await waitFor(() =>
      expect(
        screen.getAllByRole("listitem").map((li) => li.style.width),
      ).toEqual(["192px", "96px", "92px"]),
    );
  });
});

describe("a tile's picture", () => {
  it("is an installed map's thumbnail with the full size one over it", async () => {
    await show(<Wall scenarios={[entry("Alpha")]} />);
    expect(pictures(/^Alpha/)).toEqual(["Alpha.png", "full-Alpha.png"]);
    expect(h.asked).toEqual([]);
  });

  it("is not striped for an installed map", async () => {
    await show(<Wall scenarios={[entry("Alpha")]} />);
    expect(tile(/^Alpha/).querySelector("[data-not-installed]")).toBeNull();
  });

  it("waits for the scan or the installed maps before asking the hub", async () => {
    let finish = () => {};
    h.reading = new Promise((resolve) => {
      finish = resolve;
    });
    h.scanning = new Promise(() => {});
    await show(<Wall scenarios={[entry("Faraway")]} />);
    expect(h.asked).toEqual([]);
    expect(tile(/^Faraway/).querySelector("svg")).toBeNull();

    await act(async () => finish());
    expect(h.asked).toEqual(["Faraway"]);
  });

  // The cause of issue #6255: with no thumbnails cached, reading them is a
  // render of every installed map, and the wall stayed blank until it finished.
  it("is an installed map's own render while the installed maps are read", async () => {
    h.reading = new Promise(() => {});
    h.thumbs = new Map();
    h.installed = ["Alpha"];
    await show(<Wall scenarios={[entry("Alpha")]} />);
    await waitFor(() =>
      expect(pictures(/^Alpha/)).toEqual([
        unitsyncThumbUrl("own-Alpha-3.png"),
        "full-Alpha.png",
      ]),
    );
    expect(h.rendered).toEqual(["Alpha"]);
    expect(h.asked).toEqual([]);
    expect(tile(/^Alpha/).querySelector("[data-not-installed]")).toBeNull();
  });

  it("asks the hub as soon as the scan says the map is not installed", async () => {
    h.reading = new Promise(() => {});
    h.installed = ["Alpha"];
    await show(<Wall scenarios={[entry("Faraway")]} />);
    await waitFor(() => expect(h.asked).toEqual(["Faraway"]));
    expect(h.rendered).toEqual([]);
    expect(screen.getByLabelText("No picture of Faraway")).toBeTruthy();
  });

  it("is the hub's for a map that is not installed, striped, then a drawing", async () => {
    h.held.Faraway = {
      tier: "bucket",
      path: "far.webp",
      url: "https://hub/far.webp",
      width: 100,
      height: 100,
    };
    await show(<Wall scenarios={[entry("Faraway", { missing: true })]} />);
    await waitFor(() => expect(pictures(/^Faraway/)).toHaveLength(1));
    expect(pictures(/^Faraway/)[0]).toContain("far.webp");
    const img = tile(/^Faraway/).querySelector("img") as HTMLElement;
    expect(img.className).toContain(NOT_INSTALLED_PICTURE_CLASS);
    expect(tile(/^Faraway/).querySelector("[data-not-installed]")).toBeTruthy();
    expect(
      tile(/^Faraway/).querySelectorAll("svg.lucide-download"),
    ).toHaveLength(1);

    fireEvent.error(img);
    expect(pictures(/^Faraway/)).toEqual([]);
    expect(screen.getByLabelText("No picture of Faraway")).toBeTruthy();
    expect(tile(/^Faraway/).querySelector("[data-not-installed]")).toBeNull();
  });

  it.each(["hubPicture", "hubFacts"] as const)(
    "is no drawing while the hub has not answered for its %s",
    async (held) => {
      let answer = () => {};
      h[held] = new Promise((resolve) => {
        answer = resolve;
      });
      await show(<Wall scenarios={[entry("Faraway")]} />);
      const loading = () =>
        tile(/^Faraway/).querySelector(".animate-pulse") !== null;
      expect(h.asked).toEqual(["Faraway"]);
      expect(tile(/^Faraway/).querySelector("svg")).toBeNull();
      expect(loading()).toBe(true);

      await act(async () => answer());
      expect(screen.getByLabelText("No picture of Faraway")).toBeTruthy();
      expect(loading()).toBe(false);
    },
  );

  it("is a drawing for a scenario with no map, which the hub is not asked about", async () => {
    await show(<Wall scenarios={[entry("Unmapped", { map: "" })]} />);
    const picture = tile(/^Unmapped/).querySelector(
      "[data-testid=tile-picture]",
    );
    expect(picture?.querySelector("svg")).toBeTruthy();
    expect(picture?.querySelector(".animate-pulse")).toBeNull();
    expect(h.asked).toEqual([]);
  });

  it("is looked for on the hub when no engine is installed", async () => {
    h.target = null;
    h.thumbs = new Map();
    await show(<Wall scenarios={[entry("Alpha")]} />);
    expect(h.asked).toEqual(["Alpha"]);
  });
});

describe("the keys", () => {
  it("has one tab stop, on the selected tile", async () => {
    await show(<Wall scenarios={five()} />);
    fireEvent.click(tile("Gamma"));
    expect(tiles().map((b) => b.tabIndex)).toEqual([-1, -1, 0, -1, -1]);
    expect(focused()).toBe("Gamma, Selected");
  });

  it("selects with the arrows, and Up and Down change row", async () => {
    await show(<Wall scenarios={five()} />);
    tile(/^Alpha/).focus();
    press("ArrowRight");
    expect(focused()).toBe("Beta, Selected");
    press("ArrowDown");
    expect(focused()).toBe("Echo, Selected");
    press("ArrowUp");
    press("ArrowLeft");
    expect(onSelect.mock.calls.flat()).toEqual([
      "beta",
      "echo",
      "beta",
      "alpha",
    ]);
  });

  it("keeps every arrow to itself, also at an edge", async () => {
    const onWindow = vi.fn((e: Event) => e.defaultPrevented);
    window.addEventListener("keydown", onWindow);
    await show(<Wall scenarios={five()} />);
    tile(/^Alpha/).focus();
    press("ArrowLeft");
    press("ArrowUp");
    window.removeEventListener("keydown", onWindow);
    expect(onWindow.mock.results.map((r) => r.value)).toEqual([true, true]);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("calls the page on Enter, and leaves browser shortcuts alone", async () => {
    await show(<Wall scenarios={five()} />);
    tile(/^Alpha/).focus();
    // False when the default, which presses the tile, was prevented.
    expect(press("Enter")).toBe(false);
    expect(onEnter).toHaveBeenCalledOnce();
    expect(onSelect).not.toHaveBeenCalled();

    const el = document.activeElement as Element;
    expect(fireEvent.keyDown(el, { key: "ArrowRight", metaKey: true })).toBe(
      true,
    );
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("moves focus to the selected tile when the focused one goes away", async () => {
    const view = await show(<Wall scenarios={five()} />);
    fireEvent.click(tile("Gamma"));
    view.rerender(
      <Wall scenarios={five().filter((s) => s.scenario.name !== "Gamma")} />,
    );
    expect(focused()).toBe("Alpha, Selected");
  });

  it("scrolls only as far as it takes to show the selected tile", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockReturnValue(900);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(96);
    await show(<Wall scenarios={five()} />);
    // The tile's foot and its ring, less the scroller's height.
    expect(screen.getByRole("list").scrollTop).toBe(900 + 96 + 6 - 413);
  });

  it("shows the selected tile again when the maps' shapes move it", async () => {
    let finish = () => {};
    h.reading = new Promise((resolve) => {
      finish = resolve;
    });
    const thumbs = h.thumbs;
    for (const thumb of thumbs.values()) thumb.width = 128;
    h.thumbs = new Map();
    // Where the row puts the fifth tile, from the widths of those before it.
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(
      function (this: HTMLElement) {
        const before = [...(this.parentElement?.children ?? [])].slice(
          0,
          [...(this.parentElement?.children ?? [])].indexOf(this),
        ) as HTMLElement[];
        return before.reduce(
          (x, li) => x + Number.parseInt(li.style.width, 10),
          0,
        );
      },
    );
    const view = render(
      <Wall scenarios={five()} placement="under" start="echo" />,
    );
    const row = screen.getByRole("list");
    expect(row.scrollLeft).toBe(0);

    h.thumbs = thumbs;
    await act(async () => finish());
    view.rerender(<Wall scenarios={five()} placement="under" start="echo" />);
    expect(row.scrollLeft).toBe(4 * 192 + 6 - 713);
  });

  it("does not take focus when the list changes and no tile has it", async () => {
    const view = await show(<Wall scenarios={five()} />);
    view.rerender(<Wall scenarios={five().slice(1)} />);
    expect(document.activeElement).toBe(document.body);
  });
});

it("draws the action in its heading's row", async () => {
  await show(
    <Wall scenarios={five()} action={<button type="button">Import</button>} />,
  );
  const heading = screen.getByRole("heading", {
    level: 3,
    name: "Standalone scenarios",
  });
  expect(heading.parentElement?.contains(tile("Import"))).toBe(true);
});
