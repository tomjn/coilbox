// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HandmadeMapError } from "../handmade/errors";
import { ProblemsButton } from "./ProblemsButton";

const problem = (id: string): HandmadeMapError => ({
  code: "unreachable",
  id,
  name: id,
  message: `The star ${id} cannot be reached.`,
});

afterEach(cleanup);

describe("ProblemsButton", () => {
  it("follows the problems while the drawer is open", () => {
    const locations = new Set(["a", "b"]);
    const { rerender } = render(
      <ProblemsButton
        problems={[problem("a")]}
        locations={locations}
        onSelect={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Problems: 1" }));
    expect(screen.getByText("The star a cannot be reached.")).toBeTruthy();
    rerender(
      <ProblemsButton
        problems={[problem("a"), problem("b")]}
        locations={locations}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText("The star b cannot be reached.")).toBeTruthy();
    rerender(
      <ProblemsButton problems={[]} locations={locations} onSelect={vi.fn()} />,
    );
    expect(screen.queryByText("The star a cannot be reached.")).toBeNull();
    expect(screen.getByText("No problems.")).toBeTruthy();
  });

  it("hands the location to the page and closes", async () => {
    const onSelect = vi.fn();
    render(
      <ProblemsButton
        problems={[problem("a")]}
        locations={new Set(["a"])}
        onSelect={onSelect}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Problems: 1" }));
    fireEvent.click(
      screen.getByRole("button", { name: "The star a cannot be reached." }),
    );
    expect(onSelect).toHaveBeenCalledWith("a");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows a problem that names no location as text", () => {
    render(
      <ProblemsButton
        problems={[problem("gone")]}
        locations={new Set(["a"])}
        onSelect={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Problems: 1" }));
    expect(
      screen.queryByRole("button", {
        name: "The star gone cannot be reached.",
      }),
    ).toBeNull();
    expect(screen.getByText("The star gone cannot be reached.")).toBeTruthy();
  });
});
