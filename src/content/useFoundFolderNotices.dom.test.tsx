// @vitest-environment happy-dom

/** Telling the player about a BAR or Zero-K folder coilbox added (issue #4778). */

import { act, cleanup, renderHook } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContentRoot } from "./bindings";

const h = vi.hoisted(() => ({
  notify: vi.fn(),
  saved: [] as string[],
}));

vi.mock("@picoframe/frame", () => ({
  useSetting: () => {
    const [value, set] = useState(h.saved);
    const save = useState(() => (next: string[]) => {
      h.saved = next;
      set(next);
    })[0];
    return [value, save];
  },
}));
vi.mock("@/notify/notify", () => ({ notify: h.notify }));
vi.mock("./bindings", () => ({ contentStateLoad: vi.fn() }));

const { resetContentState, setContentState } = await import("./contentState");
const { newlyFoundFolders, useFoundFolderNotices } = await import(
  "./useFoundFolderNotices"
);

function root(
  path: string,
  origins: string[],
  over: Partial<ContentRoot> = {},
): ContentRoot {
  return {
    id: path,
    path,
    source: "auto",
    kind: "data",
    origins,
    exists: true,
    valid: true,
    portable: false,
    readOnly: true,
    counts: { engines: 0, maps: 0, games: 0, packages: 0 },
    engines: [],
    ...over,
  };
}

const state = (...roots: ContentRoot[]) => ({ schemaVersion: 1, roots });

beforeEach(() => {
  resetContentState();
  h.notify.mockClear();
  h.saved = [];
});

afterEach(cleanup);

describe("newlyFoundFolders", () => {
  it("picks the BAR and Zero-K folders coilbox found", () => {
    const roots = [
      root("/bar", ["bar"]),
      root("/assets", ["bar-assets"]),
      root("/zk", ["zerok"]),
      root("/spring", ["prd-default"]),
      root("/mine", ["bar", "manual"], { source: "manual" }),
      root("/gone", ["bar"], { exists: false, valid: false }),
    ];
    expect(newlyFoundFolders(roots, ["/assets"]).map((r) => r.path)).toEqual([
      "/bar",
      "/zk",
    ]);
  });
});

describe("useFoundFolderNotices", () => {
  it("names a found folder once, however often it is seen", () => {
    renderHook(() => useFoundFolderNotices());
    act(() => setContentState(state(root("/bar", ["bar"]))));
    act(() => setContentState(state()));
    act(() => setContentState(state(root("/bar", ["bar"]))));

    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(h.notify.mock.calls[0][0].body).toContain("/bar");
    expect(h.saved).toEqual(["/bar"]);
  });

  it("says nothing about a folder told of in an earlier run", () => {
    h.saved = ["/bar"];
    setContentState(state(root("/bar", ["bar"])));
    renderHook(() => useFoundFolderNotices());

    expect(h.notify).not.toHaveBeenCalled();
  });

  it("tells of a folder already held when it mounts", () => {
    setContentState(state(root("/zk", ["zerok"], { readOnly: false })));
    renderHook(() => useFoundFolderNotices());

    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(h.notify.mock.calls[0][0].body).toBe("/zk");
  });
});
