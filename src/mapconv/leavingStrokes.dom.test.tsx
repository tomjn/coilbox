// @vitest-environment happy-dom
/**
 * A stroke that is still being written when its page is left (issue #7434): the strokes and the
 * document together, over files in memory. Opening a project deletes the files that its
 * document does not name, as the app does.
 */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { useMemo } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Squares } from "./bindings";
import { parseMapDoc } from "./mapDoc";
import { strokesOnto } from "./materialEdits";
import type { StrokeMoves } from "./strokeHeights";

const m = vi.hoisted(() => ({
  /** The document of each folder, and its files of squares by "folder name". */
  docs: new Map<string, string>(),
  files: new Map<string, Int32Array>(),
  cache: new ArrayBuffer(0),
  /** What the next write of squares waits for. */
  hold: null as Promise<void> | null,
  writeDoc: vi.fn(),
  notify: vi.fn(),
  closing: new Set<() => unknown>(),
}));
vi.mock("@/notify/notify", () => ({ notify: m.notify }));
vi.mock("@/lib/beforeExit", () => ({
  onBeforeExit: (flush: () => unknown) => {
    m.closing.add(flush);
    return () => m.closing.delete(flush);
  },
}));
vi.mock("./folderGone", () => ({ isFolderGone: async () => false }));
vi.mock("./bindings", () => ({
  mcReadMapDoc: async ({ folder }: { folder: string }) => ({
    text: m.docs.get(folder) ?? null,
  }),
  mcWriteMapDoc: async (args: { folder: string; text: string }) => {
    m.writeDoc(args);
    m.docs.set(args.folder, args.text);
  },
  mcCleanStrokes: async ({ folder }: { folder: string }) => {
    const text = m.docs.get(folder) ?? "";
    for (const file of m.files.keys())
      if (file.startsWith(`${folder} `) && !text.includes(file.split(" ")[1]))
        m.files.delete(file);
    return { removed: [] };
  },
  mcWriteStrokes: async (asked: { folder: string; heights?: Squares }) => {
    await m.hold;
    const heights: Record<string, string> = {};
    for (const [key, text] of Object.entries(asked.heights ?? {})) {
      const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
      const values = new Int32Array(bytes.buffer);
      // The name of a file is 64 digits of the hash of what is in it.
      heights[key] = String(values[0]).padStart(64, "0");
      m.files.set(`${asked.folder} ${heights[key]}`, values);
    }
    return { heights, paint: {}, rulesOff: {} };
  },
  mcReadStrokes: async (asked: { folder: string; heights?: Squares }) => {
    const all = Object.entries(asked.heights ?? {});
    const read = all.map(([key, name]) => {
      const values = m.files.get(`${asked.folder} ${name}`);
      if (!values) throw new Error(`no ${name}`);
      return { of: "heights", key, bytes: values.byteLength, values };
    });
    const bytes = read.flatMap(({ values }) => [
      ...new Uint8Array(values.buffer),
    ]);
    m.cache = Uint8Array.from(bytes).buffer;
    return { file: "s.bin", squares: read, damaged: [] };
  },
}));

const { useMapDoc } = await import("./useMapDoc");
const { useStrokes } = await import("./useStrokes");

beforeEach(() => {
  m.docs.clear();
  m.files.clear();
  m.hold = null;
  m.writeDoc.mockReset();
  m.notify.mockReset();
  vi.stubGlobal("fetch", async () => ({ arrayBuffer: async () => m.cache }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const moves = (key: string, by: number): StrokeMoves => {
  const square = new Int32Array(4096);
  square[0] = by;
  return new Map([[key, square]]);
};
const holdWrites = () => {
  let go = () => {};
  m.hold = new Promise((resolve) => {
    go = resolve;
  });
  return () => {
    m.hold = null;
    go();
  };
};

interface Props {
  folder: string;
  sized: boolean;
  /** How many samples a side of the map has. */
  side?: number;
}

/** The page of a project, as far as the ground goes. */
async function open(folder: string) {
  const hook = renderHook(
    ({ folder, sized, side = 129 }: Props) => {
      const doc = useMapDoc(folder);
      const samples = useMemo(
        () => (sized ? { width: side, height: side } : null),
        [sized, side],
      );
      const ground = useStrokes({
        ...{ folder, ready: doc.ready, revision: "1", samples },
        strokes: doc.doc.strokes,
        change: (next) => void doc.change(strokesOnto(doc.doc, next)),
        leave: doc.leave,
      });
      return { doc, ground };
    },
    { initialProps: { folder, sized: true } as Props },
  );
  const now = () => hook.result.current;
  const isOpen = () =>
    waitFor(() => {
      expect(now().doc.ready).toBe(true);
      expect(now().ground.ready).toBe(true);
    });
  const add = (key: string, by: number) =>
    act(() => void now().ground.add(moves(key, by)));
  /** The first sample of the square 0,0. */
  const height = () => now().ground.changes?.[0] ?? 0;
  return { ...hook, now, isOpen, add, height };
}
/** What is in the first sample of each square that the document names. */
const inFile = (folder: string) => {
  const parsed = parseMapDoc(m.docs.get(folder) ?? null);
  if (!("doc" in parsed)) throw new Error(parsed.error);
  const all = Object.entries(parsed.doc.strokes?.heights ?? {});
  return Object.fromEntries(all.map(([key, name]) => [key, Number(name)]));
};

it("keeps a stroke that is being written when the page is left", async () => {
  const page = await open("/a");
  await page.isOpen();
  page.add("0,0", 5);
  const go = holdWrites();
  page.add("0,0", 2);
  page.add("1,0", 3);
  await act(async () => {});
  page.unmount();
  go();
  await waitFor(() => expect(inFile("/a")).toEqual({ "0,0": 7, "1,0": 3 }));
  expect(m.notify).not.toHaveBeenCalled();
});

it("is there for whoever opens the project during the write", async () => {
  const page = await open("/a");
  await page.isOpen();
  const go = holdWrites();
  page.add("0,0", 5);
  await act(async () => {});
  page.unmount();
  const again = await open("/a");
  await act(async () => {});
  expect(again.now().doc.ready).toBe(false);
  expect(again.now().doc.error).toBe(
    "The last change to this map is still being saved.",
  );
  go();
  await again.isOpen();
  expect(again.now().doc.error).toBeNull();
  await waitFor(() => expect(again.height()).toBe(5));
  again.add("0,0", 1);
  await waitFor(() => expect(again.now().ground.saving).toBe(false));
  again.unmount();
  await waitFor(() => expect(inFile("/a")).toEqual({ "0,0": 6 }));
});

it("is kept where the size of the map is not known as the page is left", async () => {
  const page = await open("/a");
  await page.isOpen();
  page.add("0,0", 1);
  await waitFor(() => expect(page.now().ground.saving).toBe(false));
  const go = holdWrites();
  page.add("0,0", 5);
  page.add("1,0", 3);
  await act(async () => {});
  page.rerender({ folder: "/a", sized: false });
  page.unmount();
  go();
  await waitFor(() => expect(inFile("/a")).toEqual({ "0,0": 6, "1,0": 3 }));
});

it.each([true, false])(
  "is dropped where the map has another size since, as the open page does (size known: %s)",
  async (sized) => {
    const page = await open("/a");
    await page.isOpen();
    const go = holdWrites();
    page.add("0,0", 5);
    await act(async () => {});
    page.rerender({ folder: "/a", sized: true, side: 257 });
    page.add("3,3", 3);
    await act(async () => {});
    page.rerender({ folder: "/a", sized, side: 257 });
    page.unmount();
    go();
    await waitFor(() => expect(inFile("/a")).toEqual({ "3,3": 3 }));
    expect(m.notify).not.toHaveBeenCalled();
  },
);

it("goes into its own project where the page opens another one", async () => {
  m.docs.set("/b", JSON.stringify({ symmetry: "eastWest" }));
  const page = await open("/a");
  await page.isOpen();
  const go = holdWrites();
  page.add("0,0", 5);
  await act(async () => {});
  page.rerender({ folder: "/b", sized: true });
  await waitFor(() => expect(page.now().doc.doc.symmetry).toBe("eastWest"));
  expect(page.height()).toBe(0);
  go();
  await waitFor(() => expect(inFile("/a")).toEqual({ "0,0": 5 }));
  page.add("0,0", 9);
  await waitFor(() => expect(page.now().ground.saving).toBe(false));
  page.unmount();
  await waitFor(() => expect(inFile("/b")).toEqual({ "0,0": 9 }));
  expect(inFile("/a")).toEqual({ "0,0": 5 });
});

it("keeps to an undo and a Clear that waited behind it", async () => {
  const page = await open("/a");
  await page.isOpen();
  page.add("0,0", 1);
  await waitFor(() => expect(page.now().ground.saving).toBe(false));
  const go = holdWrites();
  page.add("0,0", 5);
  page.add("1,0", 3);
  act(() => page.now().ground.inTurn("undo", page.now().doc.undo));
  await act(async () => {});
  page.unmount();
  go();
  await waitFor(() => expect(inFile("/a")).toEqual({ "0,0": 6 }));

  const next = await open("/a");
  await next.isOpen();
  const goOn = holdWrites();
  next.add("0,0", 5);
  act(() => next.now().ground.clear());
  await act(async () => {});
  next.unmount();
  goOn();
  await waitFor(() => expect(inFile("/a")).toEqual({}));
});

it("holds the app open until it is written", async () => {
  const page = await open("/a");
  await page.isOpen();
  const go = holdWrites();
  page.add("0,0", 5);
  await act(async () => {});
  page.unmount();
  const closed = vi.fn();
  void Promise.all([...m.closing].map((flush) => flush())).then(closed);
  await act(async () => {});
  expect(closed).not.toHaveBeenCalled();
  go();
  await waitFor(() => expect(closed).toHaveBeenCalled());
  expect(inFile("/a")).toEqual({ "0,0": 5 });
  expect(m.closing.size).toBe(0);
});

it("says so where it cannot be written, and the project still opens", async () => {
  const page = await open("/a");
  await page.isOpen();
  let fail = () => {};
  m.hold = new Promise((_, reject) => {
    fail = () => reject(new Error("the disk is full"));
  });
  page.add("0,0", 5);
  await act(async () => {});
  page.unmount();
  fail();
  await waitFor(() => expect(m.notify).toHaveBeenCalledTimes(1));
  expect(m.notify.mock.calls[0][0]).toMatchObject({
    level: "error",
    body: expect.stringContaining("the disk is full"),
  });
  const again = await open("/a");
  await again.isOpen();
  expect(again.height()).toBe(0);
});
