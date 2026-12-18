// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import GameUpdateBadge from "./GameUpdateBadge";

vi.mock("./GameUpdatesProvider", () => ({
  useGameUpdates: () => ({
    updateCount: 3,
    updateNames: ["Zero-K", "Game 2", "Engine 1"],
    updateTo: "/settings/game-updates",
  }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const drawAt = (width: number) => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width);
  render(
    <MemoryRouter>
      <header>
        <GameUpdateBadge />
      </header>
    </MemoryRouter>,
  );
  return screen.getByRole("link");
};

it("shows the label in a wide topbar", () => {
  drawAt(900);
  expect(screen.getByText("Update Zero-K +2").className).not.toContain(
    "sr-only",
  );
  expect(screen.queryByText("3")).toBeNull();
});

it("shows only the count in a narrow topbar, and keeps the names", () => {
  const link = drawAt(414);
  expect(screen.getByText("3")).toBeTruthy();
  expect(screen.getByText("Update Zero-K +2").className).toContain("sr-only");
  expect(link.getAttribute("title")).toBe("Zero-K\nGame 2\nEngine 1");
});
