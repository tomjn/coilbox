// @vitest-environment happy-dom
/**
 * The exported page's runtime, run for real: the generated document is put in a
 * DOM, the script is executed, and clicks and typing drive it. The three pieces
 * the runtime copies from the app (focus layout, neighbour set, search ranking)
 * are checked against the originals here.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import type { Side, UnitDatasetEntry } from "../bindings";
import { buildEdgeMap, focusNeighbours } from "../buildTree";
import { searchUnits } from "../buildTreeSearch";
import { layoutFocusTree } from "../pages/components/buildTreeLayout";
import { buildExportInput } from "./buildInput";
import { buildExportArtifact } from "./index";
import { TREE_JS } from "./runtime";
import { NODE_H, NODE_W } from "./types";

const units: UnitDatasetEntry[] = [
  {
    name: "armcom",
    fullName: "Arm Commander",
    mobile: true,
    buildOptions: ["armsolar", "armlab", "armvp", "armsola"],
    stats: { health: 3000, metalCost: 2500, range: 300 },
  },
  { name: "armsolar", fullName: "Solar Collector", mobile: false },
  // Same label as armsolar and sorts before it by id, but is laid out after
  // it, so ranking has to fall back to the id.
  { name: "armsola", fullName: "Solar Collector", mobile: false },
  {
    name: "armlab",
    fullName: "Bot Lab",
    mobile: false,
    buildOptions: ["armpw", "armck"],
    stats: {
      health: 1500,
      metalCost: 650,
      weapons: [{ damage: 12, reload: 0.5, range: 180, projectile: "laser" }],
    },
  },
  {
    name: "armvp",
    fullName: "Vehicle Plant",
    mobile: false,
    buildOptions: ["armck", "armfav"],
  },
  { name: "armpw", fullName: "Peewee", mobile: true },
  { name: "armck", fullName: "Construction Bot", mobile: true },
  { name: "armfav", fullName: "Jeffy", mobile: true },
  {
    name: "corecom",
    fullName: "Core Commander",
    mobile: true,
    buildOptions: ["cormex"],
  },
  { name: "cormex", fullName: "Metal Extractor", mobile: false },
] as UnitDatasetEntry[];

const sides = [
  { name: "Arm", startUnit: "armcom" },
  { name: "Core", startUnit: "corecom" },
] as Side[];

/** Units in the Arm tree: the commander and everything it reaches. */
const TOTAL = 8;

// The script adds listeners to the document and window, which outlive the
// page's elements. Each is recorded so a test can take them off again.
const added: [EventTarget, string, EventListenerOrEventListenerObject][] = [];
for (const target of [document, window] as EventTarget[]) {
  const original = target.addEventListener.bind(target);
  target.addEventListener = (type, listener, options) => {
    if (listener) added.push([target, type, listener]);
    original(type, listener, options);
  };
}

/** Put the exported page in the DOM and run its script. */
function load(): void {
  loadWith(() => {});
}

/** The same, with a change to the page before its script runs. */
function loadWith(change: (body: HTMLElement) => void): void {
  const out = buildExportArtifact(
    buildExportInput({
      gameName: "Test Game",
      sides,
      units,
      pics: {},
      date: "2026-07-21",
    }),
    { scope: "all", wrapper: "neutral", format: "html" },
  );
  if (out.format !== "html") throw new Error("expected html");
  const body = /<body>([\s\S]*?)<script>/.exec(out.html)?.[1] ?? "";
  document.body.innerHTML = body;
  change(document.body);
  new Function(TREE_JS)();
}

function node(id: string): Element {
  const el = document.querySelector(`.faction.active .node[data-id="${id}"]`);
  if (!el) throw new Error(`no node ${id}`);
  return el;
}

function click(el: Element): void {
  el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

function visibleIds(): string[] {
  return [...document.querySelectorAll(".faction.active .node")]
    .filter((n) => !n.classList.contains("off"))
    .map((n) => n.getAttribute("data-id") ?? "")
    .sort();
}

function translateOf(el: Element): { x: number; y: number } {
  const m = /translate\(([^,]+),([^)]+)\)/.exec(
    el.getAttribute("transform") ?? "",
  );
  return { x: Number(m?.[1]), y: Number(m?.[2]) };
}

const detail = () =>
  document.querySelector(".faction.active .detail") as HTMLElement;

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
  for (const [target, type, listener] of added.splice(0))
    target.removeEventListener(type, listener);
});

describe("click to focus", () => {
  it("shows only the unit, what it builds and what builds it", () => {
    load();
    click(node("armlab"));
    const edges = buildEdgeMap(units);
    expect(visibleIds()).toEqual([...focusNeighbours("armlab", edges)].sort());
    // armvp also builds armck, but is not a neighbour of armlab.
    expect(visibleIds()).not.toContain("armvp");
    expect(visibleIds()).toContain("armck");
  });

  it("lays the focus out the way the app does", () => {
    load();
    click(node("armlab"));
    const edges = buildEdgeMap(units);
    const set = focusNeighbours("armlab", edges);
    const builds = (edges.get("armlab") ?? [])
      .filter((id) => set.has(id))
      .sort();
    const builtBy = [...set]
      .filter(
        (id) =>
          id !== "armlab" &&
          !builds.includes(id) &&
          (edges.get(id)?.includes("armlab") ?? false),
      )
      .sort();
    const expected = layoutFocusTree("armlab", builds, builtBy);
    for (const [id, pos] of expected) {
      expect(translateOf(node(id))).toEqual(pos);
    }
  });

  it("fills the panel with the unit's stats and weapons", () => {
    load();
    expect(detail().hidden).toBe(true);
    click(node("armlab"));
    expect(detail().hidden).toBe(false);
    const text = detail().textContent ?? "";
    expect(text).toContain("Bot Lab");
    expect(text).toContain("armlab");
    expect(text).toContain("Health");
    expect(text).toContain("1500");
    expect(text).toContain("Metal cost");
    expect(text).not.toContain("Energy cost");
    expect(detail().querySelectorAll(".detail-weapons tbody tr")).toHaveLength(
      1,
    );
    expect(text).toContain("laser");
  });

  it("says so when the game gives a unit no stats", () => {
    load();
    click(node("armpw"));
    expect(detail().textContent).toContain("Peewee");
    expect(detail().textContent).toContain("no stats");
  });

  it("replaces the focus when another unit is clicked", () => {
    load();
    click(node("armlab"));
    click(node("armck"));
    expect(detail().textContent).toContain("Construction Bot");
    // armck is built by both labs.
    expect(visibleIds()).toEqual(["armck", "armlab", "armvp"]);
  });

  it("leaves focus on a click in the empty scene, restoring every unit", () => {
    load();
    const before = translateOf(node("armlab"));
    click(node("armlab"));
    expect(translateOf(node("armlab"))).not.toEqual(before);
    click(document.querySelector(".faction.active svg.scene") as Element);
    expect(detail().hidden).toBe(true);
    expect(visibleIds()).toHaveLength(TOTAL);
    expect(translateOf(node("armlab"))).toEqual(before);
    const edge = document.querySelector(".faction.active .edge") as Element;
    expect(edge.getAttribute("d")).toBe(edge.getAttribute("data-d0"));
  });

  it("leaves focus on Escape and on the panel's close button", () => {
    load();
    click(node("armlab"));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(detail().hidden).toBe(true);
    click(node("armlab"));
    click(document.querySelector(".detail-close") as Element);
    expect(detail().hidden).toBe(true);
    expect(visibleIds()).toHaveLength(TOTAL);
  });

  it("focuses a unit from the keyboard", () => {
    load();
    node("armlab").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    expect(detail().textContent).toContain("Bot Lab");
  });

  it("takes units outside the focus out of the tab order", () => {
    load();
    click(node("armlab"));
    expect(node("armsolar").getAttribute("tabindex")).toBe("-1");
    expect(node("armpw").getAttribute("tabindex")).toBe("0");
    click(document.querySelector(".faction.active svg.scene") as Element);
    expect(node("armsolar").getAttribute("tabindex")).toBe("0");
  });

  it("drops the focus when the faction tab changes", () => {
    load();
    click(node("armlab"));
    click(document.querySelector('.tab[data-tab="Core"]') as Element);
    click(document.querySelector('.tab[data-tab="Arm"]') as Element);
    expect(detail().hidden).toBe(true);
    expect(visibleIds()).toHaveLength(TOTAL);
  });

  it("does not take the pointer on a press, so the click still reaches the unit", () => {
    load();
    const svg = document.querySelector(
      ".faction.active svg.scene",
    ) as SVGSVGElement;
    let captured = 0;
    svg.setPointerCapture = () => {
      captured++;
    };
    const lab = node("armlab");
    lab.dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true, clientX: 5, clientY: 5 }),
    );
    lab.dispatchEvent(
      new MouseEvent("pointermove", { bubbles: true, clientX: 6, clientY: 5 }),
    );
    lab.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    click(lab);
    expect(captured).toBe(0);
    expect(detail().textContent).toContain("Bot Lab");
  });

  it("ignores the click that ends a pan", () => {
    load();
    const svg = document.querySelector(
      ".faction.active svg.scene",
    ) as SVGSVGElement;
    svg.setPointerCapture = () => {};
    svg.releasePointerCapture = () => {};
    const lab = node("armlab");
    lab.dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true, clientX: 5, clientY: 5 }),
    );
    lab.dispatchEvent(
      new MouseEvent("pointermove", { bubbles: true, clientX: 40, clientY: 5 }),
    );
    lab.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    click(lab);
    expect(detail().hidden).toBe(true);
    // The next click is a real one.
    click(lab);
    expect(detail().hidden).toBe(false);
  });
});

describe("search", () => {
  const input = () =>
    document.getElementById("unit-search") as HTMLInputElement;
  const options = () => [
    ...document.querySelectorAll("#unit-search-results [role=option]"),
  ];

  function type(value: string): void {
    input().value = value;
    input().dispatchEvent(new Event("input", { bubbles: true }));
  }

  it("lists matching units of the faction on show", () => {
    load();
    type("bot");
    expect(options().map((o) => o.getAttribute("data-id"))).toEqual([
      "armlab",
      "armck",
    ]);
    expect(input().getAttribute("aria-expanded")).toBe("true");
    // Core's units are not in the Arm tree.
    type("metal");
    expect(options()).toHaveLength(0);
    expect(
      document.getElementById("unit-search-results")?.textContent,
    ).toContain("No units match");
  });

  it("ranks the way the app's search does", () => {
    load();
    const items = [...document.querySelectorAll(".faction.active .node")].map(
      (n) => ({
        id: n.getAttribute("data-id") ?? "",
        label: n.getAttribute("aria-label") ?? "",
      }),
    );
    for (const q of ["a", "bot", "arm", "e", "LAB", "co", "solar", "zzz"]) {
      type(q);
      expect(options().map((o) => o.getAttribute("data-id"))).toEqual(
        searchUnits(q, items).map((c) => c.id),
      );
    }
  });

  it("focuses the picked unit and clears the box", () => {
    load();
    type("peewee");
    options()[0].dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
    );
    expect(detail().textContent).toContain("Peewee");
    expect(input().value).toBe("");
    expect(options()).toHaveLength(0);
  });

  it("picks the highlighted result on Enter, and moves it with the arrows", () => {
    load();
    type("bot");
    input().dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    );
    expect(options()[1].getAttribute("aria-selected")).toBe("true");
    input().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    expect(detail().textContent).toContain("Construction Bot");
  });

  it("clears the box on the first Escape and leaves focus on the second", () => {
    load();
    click(node("armlab"));
    type("bot");
    input().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    expect(input().value).toBe("");
    expect(detail().hidden).toBe(false);
    input().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    expect(detail().hidden).toBe(true);
  });
});

describe("the pointer and the scene", () => {
  const scene = () =>
    document.querySelector(".faction.active svg.scene") as SVGSVGElement;
  const viewBox = () =>
    (scene().getAttribute("viewBox") ?? "").split(" ").map(Number);

  /** Load the page with the Arm scene resized to `w` by `h` and shown in a
   * `boxW` by `boxH` area. */
  function loadSized(w: number, h: number, boxW: number, boxH: number): void {
    loadWith((body) => {
      const svg = body.querySelector(".faction.active svg.scene") as Element;
      svg.setAttribute("data-w", String(w));
      svg.setAttribute("data-h", String(h));
    });
    scene().getBoundingClientRect = () => new DOMRect(0, 0, boxW, boxH);
    scene().setPointerCapture = () => {};
    scene().releasePointerCapture = () => {};
  }

  function dragBy(dx: number, dy: number): void {
    const at = (type: string, x: number, y: number) =>
      scene().dispatchEvent(
        new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }),
      );
    at("pointerdown", 300, 300);
    at("pointermove", 300 + dx, 300 + dy);
    at("pointerup", 300 + dx, 300 + dy);
  }

  /** The scene point drawn at a point of the page, by the browser's own rule:
   * one scale for both directions, with the drawing in the middle. */
  function sceneAt(x: number, y: number, boxW: number, boxH: number) {
    const [vx, vy, vw, vh] = viewBox();
    const scale = Math.min(boxW / vw, boxH / vh);
    return {
      x: vx + (x - (boxW - vw * scale) / 2) / scale,
      y: vy + (y - (boxH - vh * scale) / 2) / scale,
    };
  }

  it("keeps a wide tree under the pointer in both directions of a drag", () => {
    loadSized(6000, 1500, 1200, 700);
    dragBy(100, 100);
    // 1200 pixels show 6000 units, so 100 pixels are 500 units both ways.
    expect(viewBox()[0]).toBeCloseTo(-500);
    expect(viewBox()[1]).toBeCloseTo(-500);
  });

  it("keeps a tall tree under the pointer in both directions of a drag", () => {
    loadSized(1000, 3500, 1200, 700);
    dragBy(100, 100);
    expect(viewBox()[0]).toBeCloseTo(-500);
    expect(viewBox()[1]).toBeCloseTo(-500);
  });

  it.each([
    [6000, 1500],
    [1000, 3500],
  ])("zooms a %i by %i tree around the pointer", (w, h) => {
    loadSized(w, h, 1200, 700);
    const before = sceneAt(900, 200, 1200, 700);
    wheelAt(900, 200, -1);
    expect(viewBox()[2]).toBeCloseTo(w * 0.9);
    const after = sceneAt(900, 200, 1200, 700);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  function wheelAt(x: number, y: number, deltaY: number): void {
    // Passed on as a MouseEvent, because happy-dom's WheelEvent drops the point.
    const wheel = new MouseEvent("wheel", {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
    });
    Object.defineProperty(wheel, "deltaY", { value: deltaY });
    scene().dispatchEvent(wheel);
  }

  /** How large the page draws the scene, in pixels for each scene unit. */
  function scaleIn(boxW: number, boxH: number): number {
    const [, , vw, vh] = viewBox();
    return Math.min(boxW / vw, boxH / vh);
  }

  /** The room the units on show take, with the margin round them. */
  function focusSize(): { w: number; h: number } {
    const at = visibleIds().map((id) => translateOf(node(id)));
    const xs = at.map((p) => p.x);
    const ys = at.map((p) => p.y);
    return {
      w: Math.max(...xs) - Math.min(...xs) + NODE_W + 80,
      h: Math.max(...ys) - Math.min(...ys) + NODE_H + 80,
    };
  }

  it.each([
    [6000, 1000, 1200, 700],
    [6000, 1000, 1200, 300],
    [60000, 1000, 1200, 700],
    [100, 1500, 1200, 300],
    [1000, 6000, 200, 700],
  ])(
    "fills the area with a unit of a %i by %i tree and its neighbours, on %i by %i",
    (w, h, boxW, boxH) => {
      loadSized(w, h, boxW, boxH);
      click(node("armlab"));
      const size = focusSize();
      expect(scaleIn(boxW, boxH)).toBeCloseTo(
        Math.min(1, boxW / size.w, boxH / size.h),
      );
    },
  );

  it.each([
    [6000, 1000],
    [60000, 1000],
    [100, 1500],
  ])(
    "zooms on from a focused unit of a %i by %i tree without a jump",
    (w, h) => {
      for (const [deltaY, factor] of [
        [-1, 1 / 0.9],
        [1, 1 / 1.1],
      ]) {
        loadSized(w, h, 1200, 700);
        click(node("armlab"));
        const before = sceneAt(900, 200, 1200, 700);
        const scale = scaleIn(1200, 700);
        wheelAt(900, 200, deltaY);
        const zoomed = scaleIn(1200, 700) / scale;
        // One step, or no change at all at the end of the range.
        if (Math.abs(zoomed - 1) > 1e-6) expect(zoomed).toBeCloseTo(factor);
        const after = sceneAt(900, 200, 1200, 700);
        expect(after.x).toBeCloseTo(before.x);
        expect(after.y).toBeCloseTo(before.y);
      }
    },
  );

  it("centres on the unit clicked in the minimap of a very wide tree", () => {
    loadSized(6000, 1000, 1200, 700);
    const mini = document.querySelector(".faction.active .minimap") as Element;
    mini.getBoundingClientRect = () => new DOMRect(0, 0, 180, 60);
    // The drawing is 180 by 30, with 15 empty pixels above and below it.
    mini.dispatchEvent(
      new MouseEvent("click", { bubbles: true, clientX: 90, clientY: 15 }),
    );
    const [x, y, vw, vh] = viewBox();
    expect(x + vw / 2).toBeCloseTo(3000);
    expect(y + vh / 2).toBeCloseTo(0);
  });
});

describe("unit names", () => {
  /** Give the page a font whose characters are all 5 wide, so 17 fit a line. */
  function stubFont(): void {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      measureText: (text: string) => ({ width: [...text].length * 5 }),
    } as never);
  }

  function linesFor(label: string): string[] {
    stubFont();
    loadWith((body) => {
      const lab = body.querySelector('.node[data-id="armlab"]') as Element;
      lab.setAttribute("aria-label", label);
      (lab.querySelector(".label") as Element).textContent = label;
    });
    const text = node("armlab").querySelector(".label") as Element;
    const spans = [...text.querySelectorAll("tspan")];
    // Both lines hang from the middle of the box.
    for (const span of spans)
      expect(span.getAttribute("x")).toBe(text.getAttribute("x"));
    expect(node("armlab").getAttribute("aria-label")).toBe(label);
    return spans.length > 0
      ? spans.map((s) => s.textContent ?? "")
      : [text.textContent ?? ""];
  }

  it("leaves a name that fits on one line", () => {
    expect(linesFor("Construction Bot")).toEqual(["Construction Bot"]);
  });

  it("wraps a long name onto a second line", () => {
    expect(linesFor("Heavy Construction Bot")).toEqual([
      "Heavy",
      "Construction Bot",
    ]);
  });

  it("shortens a second line that does not fit either", () => {
    expect(linesFor("Advanced Construction Aircraft")).toEqual([
      "Advanced",
      "Construction Air\u2026",
    ]);
  });

  it("breaks a name that has no spaces", () => {
    expect(linesFor("armadvancedconstructor")).toEqual([
      "armadvancedconstr",
      "uctor",
    ]);
  });
});
