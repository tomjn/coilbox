// @vitest-environment happy-dom
/**
 * The one behaviour this exists to guarantee: a write from one mounted
 * consumer reaches every other one. `runlite/runs.ts` shipped without it
 * (issue #2440) and the hub's item page proved it reachable, mounting
 * `useRuns` twice at once through `useHubItemPresence` and `useHubRemoval`.
 */
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { createDocumentStore, DocumentNotLoadedError } from "./documentStore";

describe("createDocumentStore", () => {
  it("starts loading and serves the fetched value once it resolves", async () => {
    const fetch = vi.fn(async () => ["a"]);
    const store = createDocumentStore<string[]>(fetch, []);

    const { result } = renderHook(() => store.useStore());
    expect(result.current.loading).toBe(true);
    expect(result.current.data).toEqual([]);

    await act(async () => {});

    expect(result.current.loading).toBe(false);
    expect(result.current.data).toEqual(["a"]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("serves the warm cache on a second mount without fetching again", async () => {
    const fetch = vi.fn(async () => ["a"]);
    const store = createDocumentStore<string[]>(fetch, []);

    const first = renderHook(() => store.useStore());
    await act(async () => {});
    expect(first.result.current.data).toEqual(["a"]);

    const second = renderHook(() => store.useStore());
    expect(second.result.current.loading).toBe(false);
    expect(second.result.current.data).toEqual(["a"]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does not put a read that started earlier over a newer one", async () => {
    const reads: ((value: string[]) => void)[] = [];
    const store = createDocumentStore<string[]>(
      () => new Promise((resolve) => reads.push(resolve)),
      [],
    );
    const older = store.refresh();
    const newer = store.refresh();
    reads[1](["new"]);
    await newer;
    reads[0](["old"]);

    expect(await older).toEqual(["new"]);
    expect(store.getCached()).toEqual(["new"]);
  });

  it("pushes a refresh to every mounted consumer, not just the one that called it", async () => {
    let version = 1;
    const fetch = vi.fn(async () => [`v${version}`]);
    const store = createDocumentStore<string[]>(fetch, []);

    const a = renderHook(() => store.useStore());
    const b = renderHook(() => store.useStore());
    await act(async () => {});
    expect(a.result.current.data).toEqual(["v1"]);
    expect(b.result.current.data).toEqual(["v1"]);

    version = 2;
    await act(async () => {
      await a.result.current.refresh();
    });

    expect(a.result.current.data).toEqual(["v2"]);
    expect(b.result.current.data).toEqual(["v2"]);
  });

  it("pushes a publish to every mounted consumer, for an optimistic write", async () => {
    const fetch = vi.fn(async () => ({ id: "x" }));
    const store = createDocumentStore<{ id: string }>(fetch, { id: "" });

    const a = renderHook(() => store.useStore());
    const b = renderHook(() => store.useStore());
    await act(async () => {});

    act(() => {
      store.publish({ id: "y" });
    });

    expect(a.result.current.data).toEqual({ id: "y" });
    expect(b.result.current.data).toEqual({ id: "y" });
    expect(store.getCached()).toEqual({ id: "y" });
  });

  it("reports a rejected fetch as an error rather than throwing", async () => {
    const fetch = vi.fn(async () => {
      throw new Error("disk unreadable");
    });
    const store = createDocumentStore<string[]>(fetch, []);

    const { result } = renderHook(() => store.useStore());
    await act(async () => {});

    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBe("disk unreadable");
    expect(result.current.data).toEqual([]);
  });

  it("tells a subscriber outside React about every refresh and publish, until it stops", async () => {
    const store = createDocumentStore(async () => "loaded", "initial");
    const onChange = vi.fn();
    const stop = store.subscribe(onChange);
    await store.refresh();
    store.publish("written");
    expect(onChange).toHaveBeenCalledTimes(2);
    stop();
    store.publish("again");
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("getCached answers null before anything has loaded, then the last value", async () => {
    const fetch = vi.fn(async () => ["a"]);
    const store = createDocumentStore<string[]>(fetch, []);

    expect(store.getCached()).toBeNull();
    await act(async () => {
      await store.refresh();
    });
    expect(store.getCached()).toEqual(["a"]);
  });

  describe("getForWrite", () => {
    it("refuses while the first load is still running, and says so", async () => {
      const store = createDocumentStore<string[]>(
        () => new Promise(() => {}),
        [],
      );
      renderHook(() => store.useStore());
      expect(() => store.getForWrite()).toThrow(DocumentNotLoadedError);
      expect(() => store.getForWrite()).toThrow(/still loading/);
    });

    it("refuses after a failed load and gives the reason", async () => {
      const store = createDocumentStore<string[]>(async () => {
        throw new Error("disk unreadable");
      }, []);
      renderHook(() => store.useStore());
      await act(async () => {});
      expect(() => store.getForWrite()).toThrow(DocumentNotLoadedError);
      expect(() => store.getForWrite()).toThrow(/disk unreadable/);
    });

    it("refuses after a failed refresh with nothing loaded", async () => {
      const store = createDocumentStore<string[]>(async () => {
        throw new Error("bad json");
      }, []);
      await act(async () => {
        await store.refresh().catch(() => {});
      });
      expect(() => store.getForWrite()).toThrow(/bad json/);
    });

    it("answers the loaded document after a later load succeeds", async () => {
      let broken = true;
      const store = createDocumentStore<string[]>(async () => {
        if (broken) throw new Error("disk unreadable");
        return ["a"];
      }, []);
      renderHook(() => store.useStore());
      await act(async () => {});
      expect(() => store.getForWrite()).toThrow();

      broken = false;
      await act(async () => {
        await store.refresh();
      });
      expect(store.getForWrite()).toEqual(["a"]);
    });

    it("keeps answering the last good document when a later refresh fails", async () => {
      let broken = false;
      const store = createDocumentStore<string[]>(async () => {
        if (broken) throw new Error("disk unreadable");
        return ["a"];
      }, []);
      await act(async () => {
        await store.refresh();
      });
      broken = true;
      await act(async () => {
        await store.refresh().catch(() => {});
      });
      expect(store.getForWrite()).toEqual(["a"]);
    });
  });

  describe("save (issue #7041)", () => {
    /** A loaded store, and a write of each save that the test ends itself. */
    async function loaded() {
      const store = createDocumentStore<string>(async () => "read", "");
      await store.refresh();
      const ends: { ok: () => void; fail: () => void }[] = [];
      const save = (value: string) =>
        store.save(
          value,
          () =>
            new Promise<void>((resolve, reject) => {
              ends.push({ ok: resolve, fail: () => reject(new Error(value)) });
            }),
        );
      const end = async (n: number, how: "ok" | "fail") => {
        await vi.waitFor(() => expect(ends.length).toBeGreaterThan(n));
        ends[n][how]();
      };
      return { store, save, end, writes: () => ends.length };
    }

    it("shows the value before it is written", async () => {
      const { store, save, end } = await loaded();
      const saving = save("a");
      expect(store.getCached()).toBe("a");
      await end(0, "ok");
      await saving;
      expect(store.getCached()).toBe("a");
    });

    it("goes back to the last value written when a write fails", async () => {
      const { store, save, end } = await loaded();
      const first = save("a");
      await end(0, "ok");
      await first;
      const second = save("b");
      await Promise.all([expect(second).rejects.toThrow("b"), end(1, "fail")]);
      expect(store.getCached()).toBe("a");
    });

    it("keeps a later save when the one before it fails", async () => {
      const { store, save, end, writes } = await loaded();
      const first = save("a");
      const second = save("b");
      const third = save("c");
      await end(0, "ok");
      await first;
      expect(writes()).toBeLessThan(3);
      await Promise.all([expect(second).rejects.toThrow("b"), end(1, "fail")]);
      expect(store.getCached()).toBe("c");
      await end(2, "ok");
      await third;
      expect(store.getCached()).toBe("c");
    });

    it("goes back past every failed save, to what is on disk", async () => {
      const { store, save, end } = await loaded();
      const first = save("a");
      const second = save("b");
      await Promise.all([expect(first).rejects.toThrow("a"), end(0, "fail")]);
      await Promise.all([expect(second).rejects.toThrow("b"), end(1, "fail")]);
      expect(store.getCached()).toBe("read");
    });
  });
});
