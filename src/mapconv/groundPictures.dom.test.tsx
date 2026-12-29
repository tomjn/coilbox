// @vitest-environment happy-dom
/** Which old pictures of Map size may be deleted when a project is opened (issue #6656). */
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installSettingsStorage,
  memorySettingsStorage,
} from "@/lib/storedSetting";
import { noteWritten, useCleanGround } from "./groundPictures";

const clean = vi.hoisted(() => vi.fn());
vi.mock("./bindings", () => ({ mcCleanGround: clean }));

const WRITTEN = "mapconv.groundFiles";
const OLD = "/m/.ground/coilbox-ground-2048x1024.png";
const NEW = "/m/.ground/coilbox-ground-3072x1024.png";

let storage = memorySettingsStorage();
const written = () => JSON.parse(storage.get(WRITTEN) ?? "null");
const keepForm = (outDir: string, maintexture: string) =>
  storage.set(
    "mapconv.projectMapinfo",
    JSON.stringify({ [outDir]: { form: { maintexture } } }),
  );

/** Opens a project and answers once the cleanup is over. */
async function open(folder: string, form: unknown = {}) {
  const page = renderHook(() =>
    useCleanGround({ folder, home: folder, ready: true, form }),
  );
  await waitFor(() => expect(page.result.current).toBe(true));
  page.unmount();
}

beforeEach(() => {
  storage = memorySettingsStorage();
  installSettingsStorage(storage);
  clean.mockResolvedValue({ removed: [] });
});
afterEach(() => {
  cleanup();
  installSettingsStorage(null);
  vi.resetAllMocks();
});

describe("the pictures of a larger map", () => {
  it("are asked for by the paths that were written here, and forgotten once gone", async () => {
    noteWritten([OLD]);
    noteWritten([NEW, OLD]);
    expect(written()).toEqual([OLD, NEW]);
    keepForm("/m", NEW);
    clean.mockResolvedValue({ removed: [OLD] });
    await open("/m");
    expect(clean.mock.lastCall?.[0]).toMatchObject({
      folder: "/m",
      written: [OLD, NEW],
    });
    expect(written()).toEqual([NEW]);
  });

  it("are left in a project that was copied from another computer", async () => {
    // The first time it has no kept form. The page then fills one from texture.png.
    await open("/copy");
    expect(clean).not.toHaveBeenCalled();
    keepForm("/copy", "/copy/texture.png");
    await open("/copy");
    // Rust deletes only what is written here.
    expect(clean.mock.lastCall?.[0].written).toEqual([]);
  });

  it("are not those of a copy beside the original", async () => {
    noteWritten([OLD]);
    keepForm("/copy", "/copy/texture.png");
    await open("/copy");
    // Rust deletes only what is written, and the copy's are not.
    expect(clean.mock.lastCall?.[0].written).toEqual([OLD]);
  });

  it.each(['["half', '"text"', "[1]", "{}"])(
    "are all left where the list of them is %s",
    async (damaged) => {
      keepForm("/m", NEW);
      storage.set(WRITTEN, damaged);
      await open("/m");
      expect(clean.mock.lastCall?.[0].written).toEqual([]);
      noteWritten([NEW]);
      expect(written()).toEqual([NEW]);
    },
  );

  it("are deleted before the first change and not again while the project is open", async () => {
    noteWritten([OLD]);
    keepForm("/m", NEW);
    const page = renderHook(() =>
      useCleanGround({ folder: "/m", home: "/m", ready: true, form: {} }),
    );
    await waitFor(() => expect(page.result.current).toBe(true));
    page.rerender();
    expect(page.result.current).toBe(true);
    expect(clean).toHaveBeenCalledTimes(1);
  });
});
