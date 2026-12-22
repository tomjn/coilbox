// @vitest-environment happy-dom
/**
 * The map's style, planet, world, shape and size, chosen by picture (issue
 * #6370). Each control offers what its dropdown offers, in `MapShapeFields`,
 * and passes back the same patch, so choosing by picture makes the map that
 * choosing from the list made.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  chosenLabelOf,
  chosenValueOf,
  headingsOf,
  labelsOf,
  valuesOf,
} from "@/components/pictureChoiceTestkit";
import type { MapSkin } from "../../model";
import { PLANETS } from "../../planets";
import { RADIUS_CHOICES } from "../../realstars";
import { MapShapeFields } from "./MapShapeFields";
import { MapShapePictureFields } from "./MapShapePictureFields";
import type { MapShapeValue } from "./mapShapeOptions";

// The registry select opens a popover, which is more than the comparison with
// the dropdowns needs. A native one takes the same props.
vi.mock("@/components/OptionSelect", () => ({
  OptionSelect: ({
    value,
    onValueChange,
    options,
  }: {
    value: string;
    onValueChange: (v: string) => void;
    options: { value: string; label: string; disabled?: boolean }[];
  }) => (
    <select value={value} onChange={(e) => onValueChange(e.target.value)}>
      {options.map((o) => (
        <option key={o.value} value={o.value} disabled={o.disabled}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));

afterEach(cleanup);

const GALAXY: MapShapeValue = { style: "galaxy", nodeCount: 18 };
const STYLES: MapSkin[] = ["galaxy", "theatre", "cities", "territories"];

type Props = Partial<Parameters<typeof MapShapePictureFields>[0]>;

function draw(value: MapShapeValue, props: Props = {}) {
  const onChange = vi.fn();
  const view = render(
    <MapShapePictureFields
      value={value}
      onChange={onChange}
      ceiling={0}
      {...props}
    />,
  );
  return { onChange, view };
}

const group = (name: string) => screen.getByRole("radiogroup", { name });
const radios = (name: string) => within(group(name)).getAllByRole("radio");
const values = (name: string) =>
  radios(name).map((r) => r.getAttribute("value"));
const press = (name: string, value: string) => {
  const radio = radios(name).find((r) => r.getAttribute("value") === value);
  if (!radio) throw new Error(`no ${value} under ${name}`);
  fireEvent.click(radio);
};

describe("MapShapePictureFields: the controls drawn", () => {
  it("draws a style, a shape and a size for a galaxy", () => {
    draw(GALAXY);
    expect(headingsOf()).toEqual(["Map style", "Shape", "Map size"]);
  });

  it("draws a planet and a world as well for a land style", () => {
    draw({ style: "cities", nodeCount: 18 });
    expect(headingsOf()).toEqual([
      "Map style",
      "Planet",
      "World",
      "Shape",
      "Map size",
    ]);
  });

  it("leaves out the world when the caller does not keep it", () => {
    draw({ style: "territories", nodeCount: 18 }, { hideWorld: true });
    expect(headingsOf()).toEqual(["Map style", "Planet", "Shape", "Map size"]);
  });

  it("replaces the size with the radius for real stars, and says the hint", () => {
    draw({ ...GALAXY, layout: "realstars" }, { realStarsHint: "About Sol." });
    expect(headingsOf()).toEqual(["Map style", "Shape", "Radius from Sol"]);
    expect(document.body.textContent).toContain("About Sol.");
  });

  it("keeps the real star hint off other shapes", () => {
    draw(GALAXY, { realStarsHint: "About Sol." });
    expect(document.body.textContent).not.toContain("About Sol.");
  });

  it("draws what it is given in place of the style, under the same heading", () => {
    draw(GALAXY, { styleStatus: <p>Checking</p> });
    expect(headingsOf()).toEqual(["Map style", "Shape", "Map size"]);
    expect(screen.queryByRole("radiogroup", { name: "Map style" })).toBeNull();
    expect(document.body.textContent).toContain("Checking");
  });
});

describe("MapShapePictureFields: what each control offers", () => {
  it("offers the four styles, and no hand-made map", () => {
    draw(GALAXY);
    expect(values("Map style")).toEqual(STYLES);
    expect(labelsOf(group("Map style"))).toEqual([
      "Galaxy",
      "Theatre",
      "Cities",
      "Territories",
    ]);
  });

  it("offers Surprise me and the seven planets, and names the chosen one", () => {
    draw({ style: "cities", nodeCount: 18, planet: "moon" });
    expect(values("Planet")).toEqual(["random", ...PLANETS]);
    expect(chosenValueOf(group("Planet"))).toBe("moon");
    expect(screen.getByText("Moon", { selector: "span.text-xs" })).toBeTruthy();
  });

  it("shows Surprise me for a planet that is not named", () => {
    draw({ style: "cities", nodeCount: 18 });
    expect(chosenValueOf(group("Planet"))).toBe("random");
    expect(
      screen.getByText("Surprise me", { selector: "span.text-xs" }),
    ).toBeTruthy();
  });

  it("offers a flat map and a globe, flat unless the value says globe", () => {
    draw({ style: "territories", nodeCount: 18 });
    expect(values("World")).toEqual(["flat", "globe"]);
    expect(labelsOf(group("World"))).toEqual(["Flat map", "Globe"]);
    expect(chosenValueOf(group("World"))).toBe("flat");
  });

  it("offers a galaxy its shapes and real stars", () => {
    draw(GALAXY);
    expect(values("Shape")).toEqual([
      "random",
      "scatter",
      "spiral",
      "clusters",
      "ring",
      "loop",
      "line",
      "grid",
      "realstars",
    ]);
  });

  it("narrows the land shapes to what Volcanic offers, and Acid too", () => {
    for (const planet of ["volcanic", "acid"] as const) {
      draw({ style: "cities", nodeCount: 18, planet, layout: "archipelago" });
      expect(values("Shape")).toEqual([
        "random",
        "continent",
        "coast",
        "inlandsea",
        "landlocked",
      ]);
      // A shape the planet does not offer is shown as Surprise me.
      expect(chosenValueOf(group("Shape"))).toBe("random");
      cleanup();
    }
  });

  it("offers a locked size as a locked step, with what unlocks it", () => {
    draw(GALAXY);
    const locked = radios("Map size").find((r) => r.hasAttribute("disabled"));
    expect(locked?.getAttribute("value")).toBe("120");
    expect(locked?.getAttribute("aria-describedby")).toBeTruthy();
    const note = document.getElementById(
      locked?.getAttribute("aria-describedby") ?? "",
    );
    expect(note?.textContent).toContain("Locked. Win a conquest");
    // Only the one locked step is shown, and the sizes above it are not.
    expect(values("Map size")).toEqual([
      "12",
      "18",
      "28",
      "40",
      "56",
      "80",
      "120",
    ]);
  });

  it("opens a size when the level has been unlocked", () => {
    draw(GALAXY, { ceiling: 3 });
    expect(radios("Map size").some((r) => r.hasAttribute("disabled"))).toBe(
      false,
    );
    expect(values("Map size").slice(-2)).toEqual(["120", "160"]);
  });

  it("names each size and says how many locations it has", () => {
    draw({ style: "territories", nodeCount: 28 });
    expect(
      screen.getByRole("radio", { name: /Large 28 provinces/ }),
    ).toBeTruthy();
    expect(
      screen.getByText("28 provinces", { selector: "span.text-xs" }),
    ).toBeTruthy();
  });

  it("offers the radius steps, with the systems inside the chosen one", () => {
    draw({ ...GALAXY, layout: "realstars", radiusLy: 12 });
    expect(values("Radius from Sol")).toEqual(RADIUS_CHOICES.map(String));
    expect(chosenValueOf(group("Radius from Sol"))).toBe("12");
    expect(
      screen.getByRole("radio", { name: /12 light years \(\d+ systems?\)/ }),
    ).toBeTruthy();
  });

  it("shows a size that is locked as the default, as the dropdown does", () => {
    draw({ style: "galaxy", nodeCount: 120 });
    expect(chosenValueOf(group("Map size"))).toBe("18");
    cleanup();
    draw({ style: "galaxy", nodeCount: 120 }, { ceiling: 3 });
    expect(chosenValueOf(group("Map size"))).toBe("120");
  });
});

describe("MapShapePictureFields: the same values as the dropdowns", () => {
  /** What each control offers, top to bottom, and what it shows as chosen. */
  const offeredBy = (
    Fields: typeof MapShapePictureFields | typeof MapShapeFields,
    value: MapShapeValue,
    ceiling: number,
  ) => {
    render(<Fields value={value} onChange={() => {}} ceiling={ceiling} />);
    const controls = [
      ...document.querySelectorAll<HTMLElement>("[role=radiogroup], select"),
    ];
    const read = controls.map((c) => ({
      values: valuesOf(c),
      chosen: chosenValueOf(c),
    }));
    cleanup();
    return read;
  };

  const planets: (MapShapeValue["planet"] | undefined)[] = [
    undefined,
    ...PLANETS,
  ];

  for (const style of STYLES) {
    for (const planet of planets) {
      for (const ceiling of [0, 3]) {
        it(`${style} on ${planet ?? "Surprise me"}, level ${ceiling}`, () => {
          const value: MapShapeValue = { style, nodeCount: 28, planet };
          expect(offeredBy(MapShapePictureFields, value, ceiling)).toEqual(
            offeredBy(MapShapeFields, value, ceiling),
          );
        });
      }
    }
  }

  it("real stars, with the radius", () => {
    const value: MapShapeValue = {
      style: "galaxy",
      nodeCount: 18,
      layout: "realstars",
      radiusLy: 14,
    };
    expect(offeredBy(MapShapePictureFields, value, 0)).toEqual(
      offeredBy(MapShapeFields, value, 0),
    );
  });

  it("a size and a shape that are not offered, shown as the default", () => {
    const value: MapShapeValue = {
      style: "theatre",
      nodeCount: 120,
      layout: "realstars",
    };
    expect(offeredBy(MapShapePictureFields, value, 0)).toEqual(
      offeredBy(MapShapeFields, value, 0),
    );
  });
});

describe("MapShapePictureFields: choosing", () => {
  it("passes back the same patch a dropdown does, one field at a time", () => {
    const { onChange } = draw({ style: "cities", nodeCount: 18 });
    press("Map style", "territories");
    press("Planet", "moon");
    press("World", "globe");
    press("Shape", "coast");
    press("Map size", "28");
    expect(onChange.mock.calls).toEqual([
      [{ style: "territories" }],
      [{ planet: "moon" }],
      [{ world: "globe" }],
      [{ layout: "coast" }],
      [{ nodeCount: 28 }],
    ]);
  });

  it("passes back no planet for Surprise me", () => {
    const { onChange } = draw({
      style: "cities",
      nodeCount: 18,
      planet: "moon",
    });
    press("Planet", "random");
    expect(onChange.mock.calls[0][0]).toStrictEqual({ planet: undefined });
  });

  it("passes back a radius as a number", () => {
    const { onChange } = draw({ ...GALAXY, layout: "realstars" });
    press("Radius from Sol", "16");
    expect(onChange.mock.calls).toEqual([[{ radiusLy: 16 }]]);
  });

  it("does not pass back a locked size", () => {
    const { onChange } = draw(GALAXY);
    press("Map size", "120");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("follows its values, holding none of its own", () => {
    const { view } = draw(GALAXY);
    press("Map style", "cities");
    expect(chosenValueOf(group("Map style"))).toBe("galaxy");
    view.rerender(
      <MapShapePictureFields
        value={{ style: "cities", nodeCount: 18 }}
        onChange={() => {}}
        ceiling={0}
      />,
    );
    expect(chosenValueOf(group("Map style"))).toBe("cities");
  });
});

describe("MapShapePictureFields: the keyboard and a screen reader", () => {
  it("names every control for a screen reader by its visible heading", () => {
    draw({ style: "cities", nodeCount: 18 });
    for (const name of ["Map style", "Planet", "World", "Shape", "Map size"]) {
      expect(group(name)).toBeTruthy();
    }
  });

  it("gives every choice a name", () => {
    draw({ style: "cities", nodeCount: 18 });
    for (const radio of screen.getAllByRole("radio")) {
      const name = radioName(radio);
      expect(name).not.toBe("");
      expect(screen.getAllByRole("radio", { name }).length).toBeGreaterThan(0);
    }
  });

  it("marks the chosen one with a check as well as a border", () => {
    draw({ style: "cities", nodeCount: 18 });
    for (const name of ["Map style", "Planet", "World", "Shape", "Map size"]) {
      const chosen = radios(name).filter(
        (r) => r.getAttribute("aria-checked") === "true",
      );
      expect(chosen).toHaveLength(1);
      // The check is drawn in the chosen tile and shown by its state.
      const tile = document.querySelector(`label[for="${chosen[0].id}"]`);
      expect(tile?.querySelector("svg.lucide-check")).toBeTruthy();
    }
  });

  it("makes every tile at least 24 by 24 CSS pixels", () => {
    draw({ style: "cities", nodeCount: 18 });
    // 2rem is 32 CSS pixels at the default size, and a tile grows from there.
    for (const tile of document.querySelectorAll("label[for]")) {
      expect(tile.className).toContain("min-h-8");
      expect(tile.className).toContain("min-w-8");
    }
  });

  it("moves between choices with the arrow keys", () => {
    const { onChange } = draw({ style: "cities", nodeCount: 18 });
    const planets = radios("Planet");
    planets[0].focus();
    fireEvent.keyDown(planets[0], { key: "ArrowRight" });
    planets[1].focus();
    expect(onChange).toHaveBeenCalledWith({ planet: "temperate" });
  });

  it("puts focus on the chosen choice when the keyboard enters a group", () => {
    draw({ style: "cities", nodeCount: 18, planet: "ice" });
    fireEvent.focus(group("Planet"));
    expect(document.activeElement?.getAttribute("value")).toBe("ice");
  });
});

/** The name a screen reader reads: the label that holds the radio. */
function radioName(radio: HTMLElement) {
  const label = document.querySelector(`label[for="${radio.id}"]`);
  const clone = label?.cloneNode(true) as HTMLElement | undefined;
  for (const hidden of clone?.querySelectorAll("[aria-hidden]") ?? []) {
    hidden.remove();
  }
  return (clone?.textContent ?? "").replace(/\s+/g, " ").trim();
}

describe("MapShapePictureFields: the testkit reads what it drew", () => {
  it("reads a chosen label", () => {
    draw({ style: "cities", nodeCount: 18, planet: "red" });
    expect(chosenLabelOf(group("Planet"))).toBe("Red");
  });
});
