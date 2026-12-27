// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TurningPoint } from "./TurningPoint";

afterEach(cleanup);

function show(moving: boolean) {
  const onChange = vi.fn();
  render(
    <TurningPoint
      menu={{ value: "custom", choices: [] }}
      pivot={[1, 2, 3]}
      moving={moving}
      onMovingChange={() => {}}
      onChange={onChange}
    />,
  );
  return onChange;
}

describe("TurningPoint", () => {
  it("hands back the whole point when one number is typed", () => {
    const onChange = show(false);
    const field = screen.getByLabelText("Turning point Y");
    fireEvent.change(field, { target: { value: "7" } });
    fireEvent.blur(field);
    expect(onChange).toHaveBeenCalledWith([1, 7, 3]);
  });

  it.each([true, false])("shows the button pressed as %s", (moving) => {
    show(moving);
    const button = screen.getByRole("button", {
      name: "Move the turning point",
    });
    expect(button.getAttribute("aria-pressed")).toBe(String(moving));
  });
});
