// @vitest-environment happy-dom

/**
 * Each room link followed opens the join form once (issue #6763). The link
 * stays in router state, so the page draws again with the same target, and
 * following the same link again is a new arrival with the same address.
 */

import { act, cleanup, render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { LinkedRoomJoin } from "./LinkedRoomJoin";

const drawer = vi.hoisted(() => ({ open: vi.fn(), close: vi.fn() }));
vi.mock("@picoframe/frame", async () => {
  const actual = await vi.importActual<object>("@picoframe/frame");
  return { ...actual, useDrawer: () => drawer };
});

afterEach(() => {
  cleanup();
  drawer.open.mockClear();
});

const link = { address: "192.168.1.45", port: 8200 };

/** The Battles page, which reads the link off the router. */
function Page() {
  const target = useLocation().state as typeof link | null;
  // A new `onJoin` each time, as a page drawing again hands down.
  return (
    <LinkedRoomJoin target={target} blocked={null} onJoin={async () => {}} />
  );
}

it("opens the join form each time the same link is followed", async () => {
  const router = createMemoryRouter([{ path: "/battles", element: <Page /> }], {
    initialEntries: ["/battles"],
  });
  const { rerender } = render(<RouterProvider router={router} />);
  const follow = () =>
    act(() => router.navigate("/battles", { state: { ...link } }));

  await follow();
  rerender(<RouterProvider router={router} />);
  expect(drawer.open).toHaveBeenCalledTimes(1);

  await follow();
  expect(drawer.open).toHaveBeenCalledTimes(2);
});
