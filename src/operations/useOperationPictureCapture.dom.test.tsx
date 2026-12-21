// @vitest-environment happy-dom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GalaxyCapture } from "../conquest/galaxy3d/GalaxyView";
import {
  PICTURE_DRAW_WAIT_MS,
  startOperationPicture,
} from "./useOperationPictureCapture";

const hoisted = vi.hoisted(() => ({
  files: new Map<string, string>(),
  save: vi.fn(),
  read: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("../conquest/bindings", () => ({
  operationPictureSave: hoisted.save,
  operationPictureRead: hoisted.read,
  operationPictureDelete: hoisted.remove,
}));

afterEach(cleanup);

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  hoisted.files.clear();
  hoisted.save
    .mockReset()
    .mockImplementation(async ({ key }: { key: string }) => {
      hoisted.files.set(key, `data:image/jpeg;base64,stored-${key}`);
      return {};
    });
  hoisted.read
    .mockReset()
    .mockImplementation(async ({ key }: { key: string }) => ({
      picture: hoisted.files.get(key) ?? null,
    }));
  hoisted.remove.mockReset().mockResolvedValue({});
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => warn.mockRestore());

/** A map view whose pictures are a few bytes, and that can be held back. */
function fakeCapture(): GalaxyCapture & { capture: ReturnType<typeof vi.fn> } {
  return {
    capture: vi.fn(async () => new Blob(["jpeg"], { type: "image/jpeg" })),
  };
}

/** A map view whose pictures are taken when `release` is called. */
function heldCapture() {
  const waiting: (() => void)[] = [];
  const capture = {
    capture: vi.fn(
      () =>
        new Promise<Blob>((resolve) => {
          waiting.push(() => resolve(new Blob(["jpeg"])));
        }),
    ),
  };
  return {
    capture,
    release: () => waiting.shift()?.(),
  };
}

type Props = {
  keyed: string | null;
  capture: GalaxyCapture | null;
  version: string;
};

async function mount(props: Props) {
  const { useOperationPictureCapture } = await import(
    "./useOperationPictureCapture"
  );
  return renderHook(
    ({ keyed, capture, version }: Props) =>
      useOperationPictureCapture(keyed, capture, version),
    { initialProps: props },
  );
}

describe("useOperationPictureCapture", () => {
  it("takes a picture on mount when there is none", async () => {
    const capture = fakeCapture();
    await mount({ keyed: "conquest:g1", capture, version: "a" });
    await waitFor(() => expect(hoisted.save).toHaveBeenCalledTimes(1));
    expect(capture.capture).toHaveBeenCalledTimes(1);
    expect(hoisted.save.mock.calls[0][0]).toMatchObject({
      key: "conquest:g1",
      image: expect.stringMatching(/^data:/),
    });
  });

  it("asks the map view for a picture the store accepts", async () => {
    const { PICTURE_WIDTH, PICTURE_HEIGHT } = await import(
      "./useOperationPictureCapture"
    );
    expect(PICTURE_WIDTH).toBeLessThanOrEqual(2560);
    expect(PICTURE_HEIGHT).toBeLessThanOrEqual(1440);
    const capture = fakeCapture();
    await mount({ keyed: "conquest:g1", capture, version: "a" });
    await waitFor(() => expect(hoisted.save).toHaveBeenCalledTimes(1));
    expect(capture.capture).toHaveBeenCalledWith(PICTURE_WIDTH, PICTURE_HEIGHT);
  });

  it("takes none on mount when the store has one", async () => {
    hoisted.files.set("conquest:g1", "data:image/jpeg;base64,old");
    const capture = fakeCapture();
    await mount({ keyed: "conquest:g1", capture, version: "a" });
    await waitFor(() => expect(hoisted.read).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(capture.capture).not.toHaveBeenCalled();
    expect(hoisted.save).not.toHaveBeenCalled();
  });

  it("takes none for the same version on a re-render", async () => {
    const capture = fakeCapture();
    const view = await mount({ keyed: "conquest:g1", capture, version: "a" });
    await waitFor(() => expect(hoisted.save).toHaveBeenCalledTimes(1));
    view.rerender({ keyed: "conquest:g1", capture, version: "a" });
    // A map view that was drawn again hands over a new handle.
    view.rerender({
      keyed: "conquest:g1",
      capture: fakeCapture(),
      version: "a",
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(capture.capture).toHaveBeenCalledTimes(1);
    expect(hoisted.save).toHaveBeenCalledTimes(1);
  });

  it("takes one for a new version, whatever the store has", async () => {
    const capture = fakeCapture();
    const view = await mount({ keyed: "conquest:g1", capture, version: "a" });
    await waitFor(() => expect(hoisted.save).toHaveBeenCalledTimes(1));
    expect(hoisted.files.has("conquest:g1")).toBe(true);
    view.rerender({ keyed: "conquest:g1", capture, version: "b" });
    await waitFor(() => expect(hoisted.save).toHaveBeenCalledTimes(2));
    expect(capture.capture).toHaveBeenCalledTimes(2);
  });

  it("does the first-open check when the map view arrives after mount", async () => {
    const capture = fakeCapture();
    const view = await mount({
      keyed: "conquest:g1",
      capture: null,
      version: "a",
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(hoisted.read).not.toHaveBeenCalled();
    view.rerender({ keyed: "conquest:g1", capture, version: "a" });
    await waitFor(() => expect(hoisted.save).toHaveBeenCalledTimes(1));
  });

  it("waits while there is no key", async () => {
    const capture = fakeCapture();
    const view = await mount({ keyed: null, capture, version: "a" });
    view.rerender({ keyed: null, capture, version: "b" });
    await new Promise((r) => setTimeout(r, 0));
    expect(capture.capture).not.toHaveBeenCalled();
    view.rerender({ keyed: "map:m1", capture, version: "b" });
    await waitFor(() => expect(hoisted.save).toHaveBeenCalledTimes(1));
    expect(hoisted.save.mock.calls[0][0]).toMatchObject({ key: "map:m1" });
  });

  it("takes one more, not two, when versions change during a capture", async () => {
    const held = heldCapture();
    const view = await mount({
      keyed: "conquest:g1",
      capture: held.capture,
      version: "a",
    });
    await waitFor(() => expect(held.capture.capture).toHaveBeenCalledTimes(1));
    view.rerender({
      keyed: "conquest:g1",
      capture: held.capture,
      version: "b",
    });
    view.rerender({
      keyed: "conquest:g1",
      capture: held.capture,
      version: "c",
    });
    // Still on the first picture.
    expect(held.capture.capture).toHaveBeenCalledTimes(1);
    held.release();
    await waitFor(() => expect(held.capture.capture).toHaveBeenCalledTimes(2));
    held.release();
    await waitFor(() => expect(hoisted.save).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 0));
    expect(held.capture.capture).toHaveBeenCalledTimes(2);
  });

  it("logs a capture that rejects, and takes the next version's picture", async () => {
    const capture = fakeCapture();
    capture.capture.mockRejectedValueOnce(new Error("the map was closed"));
    const view = await mount({ keyed: "conquest:g1", capture, version: "a" });
    await waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    expect(warn.mock.calls[0][0]).toBe(
      "operations: no picture for conquest:g1",
    );
    expect(hoisted.save).not.toHaveBeenCalled();
    view.rerender({ keyed: "conquest:g1", capture, version: "b" });
    await waitFor(() => expect(hoisted.save).toHaveBeenCalledTimes(1));
  });

  it("takes the same version's picture again from a new map view after the old one closed", async () => {
    const closed = fakeCapture();
    closed.capture.mockRejectedValueOnce(new Error("the map was closed"));
    const view = await mount({
      keyed: "conquest:g1",
      capture: closed,
      version: "a",
    });
    await waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    // Regenerate map: the view is replaced and the new one has the same version.
    view.rerender({ keyed: "conquest:g1", capture: null, version: "a" });
    const replaced = fakeCapture();
    view.rerender({ keyed: "conquest:g1", capture: replaced, version: "a" });
    await waitFor(() => expect(hoisted.save).toHaveBeenCalledTimes(1));
    expect(replaced.capture).toHaveBeenCalledTimes(1);
    // And a new handle after a good picture takes nothing.
    view.rerender({
      keyed: "conquest:g1",
      capture: fakeCapture(),
      version: "a",
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(hoisted.save).toHaveBeenCalledTimes(1);
  });

  it("logs a save that rejects, and takes the next version's picture", async () => {
    const capture = fakeCapture();
    hoisted.save.mockRejectedValueOnce(new Error("disk full"));
    const view = await mount({ keyed: "warpath:r1", capture, version: "a" });
    await waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    expect(warn.mock.calls[0][0]).toBe("operations: no picture for warpath:r1");
    view.rerender({ keyed: "warpath:r1", capture, version: "b" });
    await waitFor(() => expect(hoisted.save).toHaveBeenCalledTimes(2));
    expect(hoisted.files.has("warpath:r1")).toBe(true);
  });

  it("takes nothing more after the page is left", async () => {
    const held = heldCapture();
    const view = await mount({
      keyed: "conquest:g1",
      capture: held.capture,
      version: "a",
    });
    await waitFor(() => expect(held.capture.capture).toHaveBeenCalledTimes(1));
    view.rerender({
      keyed: "conquest:g1",
      capture: held.capture,
      version: "b",
    });
    view.unmount();
    held.release();
    await new Promise((r) => setTimeout(r, 0));
    expect(held.capture.capture).toHaveBeenCalledTimes(1);
  });
});

describe("an operation deleted while its picture is taken", () => {
  beforeEach(() => {
    hoisted.remove.mockImplementation(async ({ key }: { key: string }) => {
      hoisted.files.delete(key);
      return {};
    });
  });

  it("is not given the picture when the delete came before the save", async () => {
    const { discardOperationPictures } = await import("./pictures");
    const held = heldCapture();
    await mount({ keyed: "warpath:r9", capture: held.capture, version: "a" });
    await waitFor(() => expect(held.capture.capture).toHaveBeenCalledTimes(1));
    await discardOperationPictures("warpath:r9");
    held.release();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    const saved = hoisted.save.mock.calls.filter(
      ([call]) => call.key === "warpath:r9",
    );
    expect(saved).toHaveLength(0);
    expect(hoisted.files.has("warpath:r9")).toBe(false);
  });

  it("is not left with the picture when the delete came during the save", async () => {
    const { discardOperationPictures } = await import("./pictures");
    let finishSave: () => void = () => {};
    const stored = hoisted.save.getMockImplementation();
    hoisted.save.mockImplementation(async (call: { key: string }) => {
      if (call.key !== "warpath:r8") return stored?.(call);
      await new Promise<void>((resolve) => {
        finishSave = resolve;
      });
      hoisted.files.set(call.key, "data:image/jpeg;base64,late");
      return {};
    });
    await mount({
      keyed: "warpath:r8",
      capture: fakeCapture(),
      version: "a",
    });
    await waitFor(() =>
      expect(
        hoisted.save.mock.calls.some(([call]) => call.key === "warpath:r8"),
      ).toBe(true),
    );
    await discardOperationPictures("warpath:r8");
    finishSave();
    const removes = () =>
      hoisted.remove.mock.calls.filter(([call]) => call.key === "warpath:r8");
    await waitFor(() => expect(removes()).toHaveLength(2));
    expect(hoisted.files.has("warpath:r8")).toBe(false);
  });

  it("keeps a picture taken for an operation nobody deleted", async () => {
    const { discardOperationPictures } = await import("./pictures");
    await discardOperationPictures("warpath:other");
    await mount({ keyed: "warpath:r7", capture: fakeCapture(), version: "a" });
    await waitFor(() => expect(hoisted.files.has("warpath:r7")).toBe(true));
  });
});

describe("discardOperationPictures", () => {
  it("deletes each key, and a delete that fails does not reject", async () => {
    vi.resetModules();
    const { discardOperationPictures } = await import("./pictures");
    hoisted.remove.mockRejectedValueOnce(new Error("locked"));
    await expect(
      discardOperationPictures("conquest:g1", "map:g1"),
    ).resolves.toBeUndefined();
    expect(hoisted.remove).toHaveBeenCalledTimes(2);
    expect(hoisted.remove).toHaveBeenCalledWith({ key: "map:g1" });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("startOperationPicture", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("keeps the picture it drew under the key it is given", async () => {
    const keep = startOperationPicture(fakeCapture());
    const kept = keep("conquest:new");
    await vi.advanceTimersByTimeAsync(0);
    await kept;
    expect(hoisted.files.get("conquest:new")).toContain("stored-conquest:new");
  });

  it("waits for a save that is slow, because the save always settles", async () => {
    let finish: () => void = () => {};
    hoisted.save.mockImplementation(
      ({ key }: { key: string }) =>
        new Promise((resolve) => {
          finish = () => {
            hoisted.files.set(key, "data:image/jpeg;base64,late");
            resolve({});
          };
        }),
    );
    const keep = startOperationPicture(fakeCapture());
    let done = false;
    void keep("warpath:new").then(() => {
      done = true;
    });
    // The drawing is in hand and the save has begun, as it is in the app a
    // moment after Begin is pressed.
    await vi.waitFor(() => expect(hoisted.save).toHaveBeenCalledTimes(1), {
      interval: 1,
    });
    await vi.advanceTimersByTimeAsync(PICTURE_DRAW_WAIT_MS * 3);
    expect(done).toBe(false);
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
    expect(hoisted.files.get("warpath:new")).toBe(
      "data:image/jpeg;base64,late",
    );
  });

  it("stops waiting for a drawing that never comes, and saves nothing", async () => {
    const held = heldCapture();
    const keep = startOperationPicture(held.capture);
    let done = false;
    void keep("conquest:new").then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(PICTURE_DRAW_WAIT_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(done).toBe(true);
    expect(hoisted.save).not.toHaveBeenCalled();
  });

  it("logs a drawing that fails and saves nothing", async () => {
    const capture = {
      capture: vi.fn(async () => {
        throw new Error("the map was closed");
      }),
    };
    const kept = startOperationPicture(capture)("conquest:new");
    await vi.advanceTimersByTimeAsync(0);
    await kept;
    expect(hoisted.save).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });
});
