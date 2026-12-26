// @vitest-environment happy-dom
/**
 * The top down render of the unit panel, when the panel moves between two units
 * that share a model file. The model then stays loaded, so nothing but the unit
 * itself says that the picture belongs to somebody else.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderFrame } from "@/hub/assets/vocabulary";
import type { UnitDatasetEntry } from "../../bindings";

const model = {
  path: "objects3d/shared.s3o",
  format: "s3o",
  root: { name: "base", children: [] },
  textures: [],
  errors: [],
};
vi.mock("../../config", () => ({
  useUnitsyncUnitModel: () => ({
    model,
    loading: false,
    failed: false,
    error: null,
    retry: () => {},
  }),
}));
vi.mock("../../unitModel", () => ({
  countPieces: () => 1,
  countTriangles: () => 1,
  modelFormatLabel: () => "S3O",
}));
vi.mock("./ModelViewport", () => ({
  ModelViewport: () => null,
  ModelNotes: () => null,
  Note: ({ children }: { children?: unknown }) =>
    createElement("p", {}, children as never),
}));
vi.mock("@/hub/assets/renderTop", async () => {
  const { renderFrame } = await import("@/hub/assets/vocabulary");
  return {
    RENDER_VERSION: 1,
    renderUnit: async (
      _angle: string,
      _model: unknown,
      x: number,
      z: number,
    ) => ({
      frame: renderFrame(x, z),
      rgba: new Uint8Array(),
      width: 1,
      height: 1,
    }),
  };
});
vi.mock("../../bindings", () => ({
  unitsyncUnitRender: async () => ({
    dataUrl: "data:image/png;base64,QQ==",
    errors: [],
  }),
}));

const { UnitModelPanel } = await import("./UnitModelPanel");

function panel(unitId: string, footprint: number) {
  return createElement(UnitModelPanel, {
    enginePath: "",
    dataDir: "",
    gameArchive: "game.sdz",
    unitId,
    unit: {
      name: unitId,
      objectName: "shared.s3o",
      footprintX: footprint,
      footprintZ: footprint,
    } as UnitDatasetEntry,
    onClose: () => {},
  });
}

const pixels = (footprint: number) => {
  const { widthPx, heightPx } = renderFrame(footprint, footprint);
  return `${widthPx} by ${heightPx} pixels`;
};

afterEach(cleanup);

describe("the top down render", () => {
  it("frames the next unit by its own footprint", () => {
    const { rerender, container } = render(panel("small", 2));
    expect(container.textContent).toContain(pixels(2));
    rerender(panel("large", 4));
    expect(container.textContent).toContain(pixels(4));
  });

  it("drops the last unit's picture", async () => {
    const { rerender } = render(panel("first", 2));
    fireEvent.click(screen.getByRole("button", { name: "Render" }));
    await waitFor(() => expect(screen.getByRole("img")).toBeTruthy());
    rerender(panel("second", 2));
    expect(screen.queryByRole("img")).toBeNull();
  });
});
