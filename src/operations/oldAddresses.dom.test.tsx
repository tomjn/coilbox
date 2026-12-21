// @vitest-environment happy-dom
/**
 * The old addresses of the two maps (issue #6365). A bookmark, a link already
 * shared and a hub record made before the move still open the map, at its new
 * address and with its query string.
 */

import type { FrameRoute } from "@picoframe/plugin-sdk";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import conquestPlugin from "../conquest/index";
import runlitePlugin from "../runlite/index";

function where(path: string) {
  return [...conquestPlugin.routes, ...runlitePlugin.routes].find(
    (r) => r.path === path,
  ) as FrameRoute;
}

function Here() {
  const { pathname, search } = useLocation();
  return <p>{`${pathname}${search}`}</p>;
}

async function open(routePath: string, entry: string) {
  const loaded = await where(routePath).lazy?.();
  const Redirect = (loaded as { default: () => React.ReactNode }).default;
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path={`/${routePath}`} element={<Redirect />} />
        <Route path="*" element={<Here />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(cleanup);

describe("the old map addresses", () => {
  it("send /conquest/:id to /operations/conquest/:id, keeping the query", async () => {
    await open("conquest/:id", "/conquest/g%201?node=n1");
    await waitFor(() =>
      expect(
        screen.getByText("/operations/conquest/g%201?node=n1"),
      ).toBeTruthy(),
    );
  });

  it("send /warpath/:runId to /operations/warpath/:runId, keeping the query", async () => {
    await open("warpath/:runId", "/warpath/r1?node=x");
    await waitFor(() =>
      expect(screen.getByText("/operations/warpath/r1?node=x")).toBeTruthy(),
    );
  });

  it("send /conquest and /warpath to their filter on Operations, keeping the query", async () => {
    await open("conquest", "/conquest?import=abc");
    await waitFor(() =>
      expect(
        screen.getByText("/operations?import=abc&mode=conquest"),
      ).toBeTruthy(),
    );
    cleanup();
    await open("warpath", "/warpath?game=Foo");
    await waitFor(() =>
      expect(
        screen.getByText("/operations?game=Foo&mode=warpath"),
      ).toBeTruthy(),
    );
  });
});
