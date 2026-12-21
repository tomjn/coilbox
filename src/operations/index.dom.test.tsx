// @vitest-environment happy-dom
/**
 * Hiding the two modes (issue #6364). Either one alone leaves the Operations
 * page and its sidebar item. Both hidden take them away, and the route sends the
 * player home.
 */

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ hide: [] as string[] }));
vi.mock("../profile/profile", () => ({
  getProfile: () => ({ hide: h.hide }),
}));
vi.mock("./pages/OperationsPage", () => ({
  default: () => <p>the page</p>,
}));
vi.mock("../play/navBadges", () => ({ NeedsGameNavBadge: () => null }));

import operationsPlugin from "./index";

const route = operationsPlugin.routes?.[0];
const item = operationsPlugin.nav?.[0].items[0];

async function openRoute() {
  const loaded = await route?.lazy?.();
  const Page = (loaded as { default: () => React.ReactNode }).default;
  render(
    <MemoryRouter initialEntries={["/operations"]}>
      <Routes>
        <Route path="/operations" element={<Page />} />
        <Route path="/" element={<p>home</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  h.hide = [];
});
afterEach(cleanup);

describe("the Operations item and route", () => {
  it("are there with nothing hidden", async () => {
    expect(item?.useVisible?.()).toBe(true);
    await openRoute();
    expect(await screen.findByText("the page")).toBeTruthy();
  });

  it.each(["conquest.list", "runlite.list"])(
    "stay with only %s hidden",
    async (id) => {
      h.hide = [id];
      expect(item?.useVisible?.()).toBe(true);
      await openRoute();
      expect(await screen.findByText("the page")).toBeTruthy();
    },
  );

  it("are gone with both hidden, and the route goes home", async () => {
    h.hide = ["conquest.list", "runlite.list"];
    expect(item?.useVisible?.()).toBe(false);
    await openRoute();
    await waitFor(() => expect(screen.getByText("home")).toBeTruthy());
    expect(screen.queryByText("the page")).toBeNull();
  });
});
