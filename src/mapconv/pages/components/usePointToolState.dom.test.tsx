// @vitest-environment happy-dom
/** The Points tool's own state (issue #7240), with no view. */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { emptyMapDoc, type MapDoc } from "../../mapDoc";
import { usePointToolState } from "./usePointToolState";

const m = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("../../bindings", () => ({ mcReadOverlays: m.read }));

const overlay = (key: string) => ({
  key,
  color: "#000000",
  kinds: [],
  points: [{ x: 10, z: 10, rot: 0 }],
});
const docOf = (...keys: string[]): MapDoc => ({
  ...emptyMapDoc(),
  overlays: keys.map(overlay),
});

interface Props {
  doc: MapDoc;
  outDir?: string;
  filesVersion?: number;
}

function tool(doc: MapDoc) {
  m.read.mockResolvedValue({ files: [] });
  const rule = {
    symmetry: "none" as const,
    worldWidth: 1024,
    worldHeight: 1024,
    on: true,
  };
  const change = vi.fn();
  return renderHook(
    (props: Props) =>
      usePointToolState({
        ready: true,
        active: true,
        shown: true,
        handle: null,
        groundAt: null,
        change,
        rule,
        outDir: "/m",
        filesVersion: 0,
        focusOn: () => {},
        onNeedKey: () => {},
        ...props,
      }),
    { initialProps: { doc } as Props },
  );
}

afterEach(() => {
  cleanup();
  m.read.mockReset();
});

describe("the value of the next point", () => {
  it("goes when the tool is reset, as for another project", async () => {
    const hook = tool(docOf("oil"));
    await act(async () => hook.result.current.setNextValue(150));
    expect(hook.result.current.nextValue).toBe(150);
    act(() => hook.result.current.reset());
    expect(hook.result.current.nextValue).toBeUndefined();
  });

  it("goes with its overlay through a rename", async () => {
    const hook = tool(docOf("oil"));
    await act(async () => hook.result.current.setNextValue(150));
    act(() => hook.result.current.carryOver("oil", "tar"));
    hook.rerender({ doc: docOf("tar") });
    expect(hook.result.current.nextValue).toBe(150);
  });

  it("is not there for a new overlay with a key that had one", async () => {
    const hook = tool(docOf("oil"));
    await act(async () => hook.result.current.setNextValue(150));
    act(() => hook.result.current.carryOver(undefined, "oil"));
    expect(hook.result.current.nextValue).toBeUndefined();
  });
});

describe("the read of the map's folder", () => {
  const files = [{ key: "gas", own: false, overlay: null, error: null }];

  it("keeps the last answer while the same folder is read again", async () => {
    const hook = tool(docOf("oil"));
    m.read.mockResolvedValue({ files });
    await act(async () => hook.rerender({ doc: docOf(), filesVersion: 1 }));
    m.read.mockReturnValue(new Promise(() => {}));
    await act(async () => hook.rerender({ doc: docOf(), filesVersion: 2 }));
    expect(hook.result.current.files).toEqual(files);
    // Another folder has no answer yet.
    await act(async () => hook.rerender({ doc: docOf(), outDir: "/n" }));
    expect(hook.result.current.files).toBeNull();
  });
});
