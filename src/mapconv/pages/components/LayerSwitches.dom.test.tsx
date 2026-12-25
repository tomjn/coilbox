// @vitest-environment happy-dom
/**
 * The row of layers keeps to one line: it writes out what fits and leaves the
 * rest to the tooltips (issue #6652). happy-dom lays nothing out, so the widths
 * are worked out here from what the row draws.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Pickaxe, Sprout } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EndText,
  type LayerSwitch,
  LayerSwitches,
  type RowEnd,
} from "./LayerSwitches";

let room = 0;
let watchers: (() => void)[] = [];

/** Every letter that is written out is 10 px wide, and an icon is 20. A chip
 *  that is on has no border, which is 2. */
function widthOf(el: Element): number {
  if (el.closest(".sr-only")) return 0;
  const hidden = [...el.querySelectorAll(".sr-only")];
  const text = hidden.reduce(
    (n, h) => n - (h.textContent ?? "").length,
    (el.textContent ?? "").length,
  );
  const pressed = el.querySelectorAll("[aria-pressed=true]").length;
  return text * 10 + el.querySelectorAll("svg").length * 20 - pressed * 2;
}

beforeEach(() => {
  watchers = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(run: () => void) {
        watchers.push(run);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    () => room,
  );
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      return new DOMRect(0, 0, widthOf(this), 20);
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const resize = (to: number) =>
  act(() => {
    room = to;
    for (const run of watchers) run();
  });

const LAYERS: LayerSwitch[] = [
  { id: "metal", label: "Metal", icon: Pickaxe, count: 1234 },
  { id: "grass", label: "Grass", icon: Sprout, unavailable: "No grass map." },
];
const game = (name: string): RowEnd => ({
  key: name,
  draw: (hidden) => (
    <button type="button">
      <EndText hidden={hidden}>{name}</EndText>
    </button>
  ),
});
const row = (layers = LAYERS, end: RowEnd | undefined = game("Alpha")) => (
  <LayerSwitches layers={layers} on={new Set()} onToggle={toggled} end={end} />
);
const toggled = vi.fn();

const form = () => {
  const small = (text: string | RegExp) =>
    screen.getByText(text).classList.contains("sr-only");
  return [small(/^Metal/), small("Alpha")].join();
};
const FULL = "false,false";
const MIDDLE = "false,true";
const COMPACT = "true,true";

// "Metal 1234", "Grass" and "Alpha" are 200 px, and the two icons are 40.
describe("the row of layers", () => {
  it("hides the game's name first, then the layers', and gives them back", () => {
    room = 300;
    render(row());
    expect(form()).toBe(FULL);
    resize(241);
    expect(form()).toBe(FULL);
    resize(240);
    expect(form()).toBe(MIDDLE);
    resize(191);
    expect(form()).toBe(MIDDLE);
    resize(190);
    expect(form()).toBe(COMPACT);
    resize(191);
    expect(form()).toBe(MIDDLE);
    resize(300);
    expect(form()).toBe(FULL);
  });

  it("leaves out the middle form with no game to pick", () => {
    room = 190;
    render(<LayerSwitches layers={LAYERS} on={new Set()} onToggle={toggled} />);
    expect(screen.getByText("Grass").classList.contains("sr-only")).toBe(true);
    resize(191);
    expect(screen.getByText("Grass").classList.contains("sr-only")).toBe(false);
  });

  it("measures again for a count, a game and a menu that change", () => {
    room = 245;
    const { rerender } = render(row());
    expect(form()).toBe(FULL);
    const more = { ...LAYERS[0], count: 12345 };
    rerender(row([more, LAYERS[1]]));
    expect(form()).toBe(MIDDLE);
    rerender(row());
    expect(form()).toBe(FULL);
    rerender(row(LAYERS, game("A much longer name")));
    expect(
      screen.getByText("A much longer name").classList.contains("sr-only"),
    ).toBe(true);
    rerender(row());
    const menu = { label: "Kind", value: "a", options: ["a"], onChange() {} };
    rerender(row([{ ...LAYERS[0], menu }, LAYERS[1]]));
    expect(form()).toBe(MIDDLE);
  });

  it("measures again when a layer is turned off", () => {
    room = 240;
    const metal = (on: string[]) => (
      <LayerSwitches
        layers={LAYERS}
        on={new Set(on)}
        onToggle={toggled}
        end={game("Alpha")}
      />
    );
    const { rerender } = render(metal(["metal"]));
    expect(form()).toBe(FULL);
    rerender(metal([]));
    expect(form()).toBe(MIDDLE);
  });

  it("writes everything out until it has been measured", () => {
    room = 0;
    render(row());
    expect(form()).toBe(FULL);
  });
});

describe("a compact chip", () => {
  beforeEach(() => {
    room = 100;
    render(row());
  });

  it("shows a short count, and says the name and the exact one", async () => {
    const metal = screen.getByRole("button", { name: "Metal 1234" });
    expect(
      metal.querySelector("[aria-hidden=true]:not(svg)")?.textContent,
    ).toBe("1.2K");
    fireEvent.focus(metal);
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "Metal 1,234",
    );
  });

  it("can be focused while it is off, and says its name and why", async () => {
    const grass = screen.getByRole("button", {
      name: "Grass",
    }) as HTMLButtonElement;
    expect(grass.disabled).toBe(false);
    expect(grass.getAttribute("aria-disabled")).toBe("true");
    fireEvent.focus(grass);
    expect((await screen.findByRole("tooltip")).textContent).toBe(
      "GrassNo grass map.",
    );
    fireEvent.click(grass);
    expect(toggled).not.toHaveBeenCalled();
  });
});
