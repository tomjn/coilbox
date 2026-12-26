// @vitest-environment happy-dom

/**
 * Each room link followed opens the join form once (issue #6763). The link
 * stays in router state, so the page draws again with the same target object,
 * and following the same link again brings a new object with the same address.
 */

import { cleanup, render } from "@testing-library/react";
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

// A new `onJoin` each time, as a page drawing again hands down.
const page = (target: { address: string; port: number } | null) => (
  <LinkedRoomJoin target={target} blocked={null} onJoin={async () => {}} />
);

it("opens the join form each time the same link is followed", () => {
  const first = { address: "192.168.1.45", port: 8200 };
  const { rerender } = render(page(first));
  rerender(page(first));
  expect(drawer.open).toHaveBeenCalledTimes(1);

  rerender(page({ ...first }));
  expect(drawer.open).toHaveBeenCalledTimes(2);
});
