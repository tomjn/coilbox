// @vitest-environment happy-dom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { imageMoved } from "../../imageFiles";
import { AssetPreview } from "./AssetPreview";

const m = vi.hoisted(() => ({ side: 1024 }));
vi.mock("../../imageCache", () => ({
  getImageInfo: async () => ({ width: m.side, height: m.side, thumb: "a" }),
}));

afterEach(cleanup);

it("shows the new size once the file has changed", async () => {
  const onInfo = vi.fn();
  render(<AssetPreview path="/m/texture.png" onInfo={onInfo} />);
  await screen.findByText("1024 × 1024px");
  m.side = 1000;
  act(() => imageMoved("/m/texture.png"));
  await screen.findByText("1000 × 1000px");
  expect(onInfo).toHaveBeenLastCalledWith({ width: 1000, height: 1000 });
});
