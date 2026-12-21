// @vitest-environment happy-dom
/**
 * A game's page has one button to start an operation, which opens New operation
 * on that game, and it shows unless the profile hides both modes (issue #6369).
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  hidden: new Set<string>(),
  missions: false,
}));

vi.mock("../../../profile/hidden", () => ({
  isProfileHidden: (id: string) => h.hidden.has(id),
}));
vi.mock("../../../general/features", () => ({
  useFeature: () => h.missions,
}));

import { StartModeActions } from "./StartModeActions";

function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{pathname + search}</output>;
}

function show() {
  return render(
    <MemoryRouter initialEntries={["/library/games/x"]}>
      <Address />
      <Routes>
        <Route
          path="/library/games/x"
          element={<StartModeActions gameName="Zero-K v1.14" />}
        />
        <Route path="*" element={null} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  h.hidden = new Set();
  h.missions = false;
});
afterEach(cleanup);

describe("StartModeActions", () => {
  it("is one Start an operation button, to New operation with the game", () => {
    show();
    expect(
      screen.queryByRole("button", { name: /Start a conquest/ }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Start a warpath run/ }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Start an operation/ }));
    expect(screen.getByTestId("address").textContent).toBe(
      "/operations/new?game=Zero-K%20v1.14",
    );
  });

  it("shows while either mode is on", () => {
    h.hidden = new Set(["conquest.list"]);
    show();
    expect(
      screen.getByRole("button", { name: /Start an operation/ }),
    ).toBeTruthy();
    cleanup();
    h.hidden = new Set(["runlite.list"]);
    show();
    expect(
      screen.getByRole("button", { name: /Start an operation/ }),
    ).toBeTruthy();
  });

  it("is gone when both modes are hidden", () => {
    h.hidden = new Set(["conquest.list", "runlite.list"]);
    show();
    expect(
      screen.queryByRole("button", { name: /Start an operation/ }),
    ).toBeNull();
  });
});
