import { expect, it, vi } from "vitest";

import type { UnitRenderAsset } from "@/content/bindings";
import { rememberLocalRender } from "./localRenders";

const remember = vi.hoisted(() => vi.fn(async () => ({ remembered: true })));
vi.mock("@/content/bindings", () => ({
  unitsyncLocalRenders: vi.fn(),
  unitsyncRememberRender: remember,
}));

/** Without the footprint the next run cannot tell the record is of the picture it
 *  wants, and draws a wide unit again (issue #6769). */
it("writes down the footprint a render was framed on", async () => {
  await rememberLocalRender("bar", "wide", {
    variant: "render:top",
    footprintX: 3,
    footprintZ: 2,
  } as UnitRenderAsset);

  expect(remember).toHaveBeenCalledWith(
    expect.objectContaining({ unit: "wide", footprintX: 3, footprintZ: 2 }),
  );
});
