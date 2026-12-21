// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Operation } from "./operations";

const hoisted = vi.hoisted(() => ({
  pictures: new Set<string>(),
  read: vi.fn(),
}));

vi.mock("../conquest/bindings", () => ({
  operationPictureRead: hoisted.read,
}));

function run(id: string): Operation {
  return { kind: "warpath", key: `warpath:${id}`, id } as Operation;
}

const a = run("a");
const b = run("b");
const c = run("c");

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  // The keys that failed live in the module, so each test starts with none.
  vi.resetModules();
  hoisted.pictures.clear();
  hoisted.read
    .mockReset()
    .mockImplementation(async ({ key }: { key: string }) => ({
      picture: hoisted.pictures.has(key) ? "data:image/jpeg;base64,x" : null,
    }));
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  warn.mockRestore();
});

async function mount(order: readonly Operation[]) {
  const { useMissingPictures } = await import("./useMissingPictures");
  return renderHook(({ order }) => useMissingPictures(order), {
    initialProps: { order },
  });
}

describe("useMissingPictures", () => {
  it("gives the operations with no picture one at a time, in order", async () => {
    const { result } = await mount([a, b, c]);
    await waitFor(() => expect(result.current.current).toBe(a));
    act(() => result.current.done(a.key, true));
    await waitFor(() => expect(result.current.current).toBe(b));
    act(() => result.current.done(b.key, true));
    await waitFor(() => expect(result.current.current).toBe(c));
    act(() => result.current.done(c.key, true));
    await waitFor(() => expect(hoisted.read).toHaveBeenCalledTimes(3));
    expect(result.current.current).toBeNull();
  });

  it("skips an operation that has a picture", async () => {
    hoisted.pictures.add(a.key);
    const { result } = await mount([a, b]);
    await waitFor(() => expect(result.current.current).toBe(b));
  });

  it("does not read a key again once it has been walked past", async () => {
    const { result } = await mount([a, b]);
    await waitFor(() => expect(result.current.current).toBe(a));
    act(() => result.current.done(a.key, true));
    await waitFor(() => expect(result.current.current).toBe(b));
    expect(
      hoisted.read.mock.calls.filter(([x]) => x.key === a.key),
    ).toHaveLength(1);
  });

  it("skips an operation that failed, for the rest of the session", async () => {
    const first = await mount([a, b]);
    await waitFor(() => expect(first.result.current.current).toBe(a));
    act(() => first.result.current.done(a.key, false));
    await waitFor(() => expect(first.result.current.current).toBe(b));
    first.unmount();

    // The page is opened again in the same session.
    const second = await mount([a, b]);
    await waitFor(() => expect(second.result.current.current).toBe(b));
    expect(
      hoisted.read.mock.calls.filter(([x]) => x.key === a.key),
    ).toHaveLength(1);
  });

  it("goes on to the next operation when one fails", async () => {
    const { result } = await mount([a, b]);
    await waitFor(() => expect(result.current.current).toBe(a));
    act(() => result.current.done(a.key, false));
    await waitFor(() => expect(result.current.current).toBe(b));
  });

  it("stops when the page closes and a new visit takes only what is missing", async () => {
    const first = await mount([a, b, c]);
    await waitFor(() => expect(first.result.current.current).toBe(a));
    // The first picture is saved, then the page closes.
    hoisted.pictures.add(a.key);
    act(() => first.result.current.done(a.key, true));
    await waitFor(() => expect(first.result.current.current).toBe(b));
    first.unmount();
    const reads = hoisted.read.mock.calls.length;
    // Nothing reads on after the unmount.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(hoisted.read.mock.calls.length).toBe(reads);

    const second = await mount([a, b, c]);
    await waitFor(() => expect(second.result.current.current).toBe(b));
  });

  it("does not interrupt the operation in hand when the order changes", async () => {
    const { result, rerender } = await mount([a, b]);
    await waitFor(() => expect(result.current.current).toBe(a));
    rerender({ order: [b, a] });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(result.current.current).toBe(a);
    act(() => result.current.done(a.key, true));
    await waitFor(() => expect(result.current.current).toBe(b));
  });

  it("lets go of an operation that has left the page", async () => {
    const { result, rerender } = await mount([a, b]);
    await waitFor(() => expect(result.current.current).toBe(a));
    rerender({ order: [b] });
    await waitFor(() => expect(result.current.current).toBe(b));
  });

  it("skips a key whose picture cannot be read", async () => {
    hoisted.read.mockImplementation(async ({ key }: { key: string }) => {
      if (key === a.key) throw new Error("refused");
      return { picture: null };
    });
    const { result } = await mount([a, b]);
    await waitFor(() => expect(result.current.current).toBe(b));
  });
});
