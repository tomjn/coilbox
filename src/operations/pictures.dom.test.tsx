// @vitest-environment happy-dom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

beforeEach(() => {
  hoisted.files.clear();
  // The plugin stores a JPEG, so what reads back is not what was saved.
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
  hoisted.remove
    .mockReset()
    .mockImplementation(async ({ key }: { key: string }) => {
      hoisted.files.delete(key);
      return {};
    });
});

type Mod = typeof import("./pictures");

function Probe({
  mod,
  id,
  onPicture,
}: {
  mod: Mod;
  id: string;
  onPicture: (picture: string | null) => void;
}) {
  onPicture(mod.useOperationPicture(id));
  return null;
}

async function load() {
  vi.resetModules();
  return import("./pictures");
}

describe("useOperationPicture", () => {
  it("shows nothing, then the saved picture, then nothing after a delete", async () => {
    const mod = await load();
    const shown: (string | null)[] = [];
    render(
      <Probe mod={mod} id="conquest:g1" onPicture={(p) => shown.push(p)} />,
    );
    await waitFor(() => expect(hoisted.read).toHaveBeenCalledTimes(1));
    expect(shown.at(-1)).toBeNull();

    await act(() =>
      mod.saveOperationPicture("conquest:g1", "data:image/png;base64,AAAA"),
    );
    expect(hoisted.save).toHaveBeenCalledWith({
      key: "conquest:g1",
      image: "data:image/png;base64,AAAA",
    });
    expect(shown.at(-1)).toBe("data:image/jpeg;base64,stored-conquest:g1");

    await act(() => mod.deleteOperationPicture("conquest:g1"));
    expect(shown.at(-1)).toBeNull();
  });

  it("shows a picture already saved, and leaves other keys alone", async () => {
    hoisted.files.set("map:m1", "data:image/jpeg;base64,old");
    const mod = await load();
    const shown: Record<string, string | null> = {};
    render(
      <>
        <Probe mod={mod} id="map:m1" onPicture={(p) => (shown["map:m1"] = p)} />
        <Probe
          mod={mod}
          id="warpath:r1"
          onPicture={(p) => (shown["warpath:r1"] = p)}
        />
      </>,
    );
    await waitFor(() =>
      expect(shown["map:m1"]).toBe("data:image/jpeg;base64,old"),
    );
    await act(() =>
      mod.saveOperationPicture("warpath:r1", "data:image/png;base64,AAAA"),
    );
    expect(shown["warpath:r1"]).toBe(
      "data:image/jpeg;base64,stored-warpath:r1",
    );
    expect(shown["map:m1"]).toBe("data:image/jpeg;base64,old");
  });

  it("counts a key the plugin refuses as no picture", async () => {
    hoisted.read.mockRejectedValue(new Error("Not an operation key: lost:x"));
    const mod = await load();
    const shown: (string | null)[] = [];
    render(<Probe mod={mod} id="lost:x" onPicture={(p) => shown.push(p)} />);
    await waitFor(() => expect(hoisted.read).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(shown.at(-1)).toBeNull();
  });
});
