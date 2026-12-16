// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { emptyTerrainRow } from "../../mapinfoForm";
import { LayerSwitches } from "./LayerSwitches";
import { useGroundMapSwitches } from "./useGroundMapSwitches";

vi.mock("../../metalGrid", () => ({
  useImageMetalGrid: (path?: string) => ({
    grid: path ? { bytes: Uint8Array.from([0, 5]), width: 2, height: 1 } : null,
    error: null,
  }),
}));

function Chips({ typemap = "", vegmap = "" }) {
  const layers = useGroundMapSwitches({
    handle: null,
    texture: { width: 1024, height: 1024 },
    typemap,
    vegmap,
    terrainRows: [{ ...emptyTerrainRow, index: "5", name: "Road" }],
    on: new Set(),
  });
  return <LayerSwitches layers={layers} on={new Set()} onToggle={() => {}} />;
}

const chip = (name: string) => screen.getByRole("button", { name });

afterEach(cleanup);

describe("the Type map and Grass chips", () => {
  it("are off with no file", () => {
    render(<Chips />);
    expect(chip("Type map").getAttribute("aria-disabled")).toBe("true");
    expect(chip("Grass").getAttribute("aria-disabled")).toBe("true");
  });

  it("list each type by its name, or its number without a row", async () => {
    render(<Chips typemap="/m/type.png" vegmap="/m/grass.png" />);
    expect(chip("Grass").getAttribute("aria-disabled")).toBeNull();
    fireEvent.focus(chip("Type map"));
    const tip = await screen.findByRole("tooltip");
    expect(tip.textContent).toContain("Road");
    expect(tip.textContent).toContain("0");
  });
});
