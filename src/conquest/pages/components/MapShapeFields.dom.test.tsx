// @vitest-environment happy-dom
/**
 * The map's style, planet, shape and size fields, which the Conquest wizard
 * draws and the campaign builder will (issue #5925).
 */
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MapShapeFields } from "./MapShapeFields";
import type { MapShapeValue } from "./mapShapeOptions";

// The registry select opens a popover, which is more than these tests need to
// drive. A native one takes the same props.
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

function draw(
  value: MapShapeValue,
  props: Partial<Parameters<typeof MapShapeFields>[0]> = {},
) {
  const onChange = vi.fn();
  const view = render(
    <MapShapeFields value={value} onChange={onChange} ceiling={0} {...props} />,
  );
  return { onChange, view };
}

const headings = () =>
  [...document.querySelectorAll("span.font-medium")].map((e) =>
    e.textContent?.trim(),
  );

/** The select under the heading `name`. */
function field(name: string): HTMLSelectElement {
  const heading = [...document.querySelectorAll("span.font-medium")].find(
    (e) => e.textContent?.trim() === name,
  );
  const select = heading?.parentElement?.querySelector("select");
  if (!select) throw new Error(`no field ${name}`);
  return select;
}

const values = (name: string) => [...field(name).options].map((o) => o.value);

const choose = (name: string, value: string) =>
  fireEvent.change(field(name), { target: { value } });

const PLAIN = [
  "random",
  "scatter",
  "spiral",
  "clusters",
  "ring",
  "loop",
  "line",
  "grid",
];
const LAND = [
  "random",
  "continent",
  "coast",
  "continents",
  "archipelago",
  "inlandsea",
  "landlocked",
];

describe("MapShapeFields: the shapes each style offers", () => {
  it("offers a galaxy its shapes and real stars", () => {
    draw(GALAXY);
    expect(values("Shape")).toEqual([...PLAIN, "realstars"]);
  });

  it("offers a theatre the same shapes without real stars", () => {
    draw({ style: "theatre", nodeCount: 18 });
    expect(values("Shape")).toEqual(PLAIN);
  });

  for (const style of ["cities", "territories"] as const) {
    it(`offers ${style} the land layouts`, () => {
      draw({ style, nodeCount: 18 });
      expect(values("Shape")).toEqual(LAND);
    });
  }

  it("shows a shape the style does not offer as Surprise me", () => {
    draw({ style: "theatre", nodeCount: 18, layout: "realstars" });
    expect(field("Shape").value).toBe("random");
    expect(headings()).toContain("Map size");
  });

  it("narrows the land layouts to what the planet offers", () => {
    draw({
      style: "cities",
      nodeCount: 18,
      planet: "volcanic",
      layout: "archipelago",
    });
    expect(values("Shape")).toEqual([
      "random",
      "continent",
      "coast",
      "inlandsea",
      "landlocked",
    ]);
    expect(field("Shape").value).toBe("random");
  });
});

describe("MapShapeFields: which fields are drawn", () => {
  for (const style of ["galaxy", "theatre"] as const) {
    it(`has no planet for ${style}`, () => {
      draw({ style, nodeCount: 18 });
      expect(headings()).toEqual(["Map style", "Shape", "Map size"]);
    });
  }

  for (const style of ["cities", "territories"] as const) {
    it(`has a planet for ${style}, Surprise me when none is named`, () => {
      draw({ style, nodeCount: 18 });
      expect(headings()).toEqual([
        "Map style",
        "Planet",
        "World",
        "Shape",
        "Map size",
      ]);
      expect(field("Planet").value).toBe("random");
      expect(field("World").value).toBe("flat");
    });

    it(`has no world for ${style} when it is hidden`, () => {
      draw({ style, nodeCount: 18 }, { hideWorld: true });
      expect(headings()).toEqual(["Map style", "Planet", "Shape", "Map size"]);
    });
  }

  it("replaces the size with the radius for real stars", () => {
    draw({ ...GALAXY, layout: "realstars" }, { realStarsHint: "About Sol." });
    expect(headings()).toEqual(["Map style", "Shape", "Radius from Sol"]);
    expect(field("Radius from Sol").value).toBe("12");
    expect(document.body.textContent).toContain("About Sol.");
  });

  it("keeps the real star hint off other shapes", () => {
    draw(GALAXY, { realStarsHint: "About Sol." });
    expect(document.body.textContent).not.toContain("About Sol.");
  });

  it("draws what it is given in place of the style field", () => {
    draw(GALAXY, { styleStatus: <p>Checking</p> });
    expect(headings()).toEqual(["Map style", "Shape", "Map size"]);
    expect(document.querySelectorAll("select")).toHaveLength(2);
    expect(document.body.textContent).toContain("Checking");
  });
});

describe("MapShapeFields: sizes", () => {
  it("shows a locked size as the default", () => {
    draw({ style: "galaxy", nodeCount: 120 });
    expect(field("Map size").value).toBe("18");
  });

  it("shows an unlocked large size", () => {
    draw({ style: "galaxy", nodeCount: 120 }, { ceiling: 3 });
    expect(field("Map size").value).toBe("120");
  });
});

describe("MapShapeFields: changes", () => {
  it("passes back only the field that was changed", () => {
    const { onChange } = draw({ style: "cities", nodeCount: 18 });
    choose("Map style", "territories");
    choose("Planet", "moon");
    choose("Shape", "coast");
    choose("Map size", "28");
    expect(onChange.mock.calls).toEqual([
      [{ style: "territories" }],
      [{ planet: "moon" }],
      [{ layout: "coast" }],
      [{ nodeCount: 28 }],
    ]);
  });

  it("passes back the world that was picked", () => {
    const { onChange } = draw({ style: "cities", nodeCount: 18 });
    choose("World", "globe");
    expect(onChange.mock.calls).toEqual([[{ world: "globe" }]]);
  });

  it("passes back a radius as a number", () => {
    const { onChange } = draw({ ...GALAXY, layout: "realstars" });
    choose("Radius from Sol", "16");
    expect(onChange.mock.calls).toEqual([[{ radiusLy: 16 }]]);
  });

  it("passes back no planet for Surprise me", () => {
    const { onChange } = draw({
      style: "cities",
      nodeCount: 18,
      planet: "moon",
    });
    choose("Planet", "random");
    expect(onChange.mock.calls[0][0]).toStrictEqual({ planet: undefined });
  });

  it("follows its values, holding none of its own", () => {
    const { view } = draw(GALAXY);
    choose("Map style", "cities");
    expect(field("Map style").value).toBe("galaxy");
    view.rerender(
      <MapShapeFields
        value={{ style: "cities", nodeCount: 18 }}
        onChange={() => {}}
        ceiling={0}
      />,
    );
    expect(field("Map style").value).toBe("cities");
  });
});
