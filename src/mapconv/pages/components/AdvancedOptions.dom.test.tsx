// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  CompressionOptions,
  defaultAdvanced,
  HeightRangeOptions,
} from "./AdvancedOptions";

afterEach(cleanup);

it("has Smooth the heights with the heights, and not with the compression (#7534)", () => {
  const value = { ...defaultAdvanced, smooth: true };
  const change = vi.fn();
  render(<HeightRangeOptions value={value} onChange={change} />);
  const box = screen.getByRole("checkbox", { name: "Smooth the heights" });
  expect(box.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(box);
  expect(change).toHaveBeenCalledWith({ ...value, smooth: false });
  cleanup();
  render(
    <CompressionOptions
      value={value}
      onChange={change}
      keepsSquares={false}
      hasTones={false}
    />,
  );
  expect(screen.queryByRole("checkbox")).toBeNull();
});

it("does not let Smooth the heights change while Compile runs", () => {
  const change = vi.fn();
  render(
    <HeightRangeOptions value={defaultAdvanced} onChange={change} disabled />,
  );
  const box = screen.getByRole("checkbox", { name: "Smooth the heights" });
  fireEvent.click(box);
  expect((box as HTMLButtonElement).disabled).toBe(true);
  expect(change).not.toHaveBeenCalled();
});
