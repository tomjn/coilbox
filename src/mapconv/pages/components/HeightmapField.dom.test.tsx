// @vitest-environment happy-dom
/**
 * The heightmap field offers a filter only for a heightmap larger than the
 * texture needs, and says when the ground will show steps (issue #6093).
 */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useHeightSource } from "../../heightSource";
import { defaultAdvanced, HeightmapField } from "./AdvancedOptions";

const m = vi.hoisted(() => ({
  images: {} as Record<string, { side: number; eightBit?: boolean }>,
  convert: vi.fn(async (_args: unknown) => ({
    path: "/p/coilbox-height.png",
    stamp: "1",
  })),
  invalidate: vi.fn(),
}));

vi.mock("../../bindings", () => ({ mcConvertHeightmap: m.convert }));
vi.mock("../../imageCache", () => ({
  getImageInfo: async (path: string) => {
    const { side, eightBit } = m.images[path];
    return { width: side, height: side, thumb: "", eightBit };
  },
  invalidateImage: m.invalidate,
}));
vi.mock("./PathField", () => ({
  PathField: ({ previewPath }: { previewPath?: string | null }) => (
    <output data-testid="preview">{String(previewPath)}</output>
  ),
}));

/** A 1024 elmo map, which needs a 129 sample heightmap. */
const TEXTURE = { width: 1024, height: 1024 };

function Field({ path, version = 0 }: { path: string; version?: number }) {
  const source = useHeightSource(
    path,
    TEXTURE,
    "nearest",
    "/p",
    version,
    () => {},
  );
  return (
    <>
      <span data-testid="read">{source.path ?? ""}</span>
      <HeightmapField
        value={{ ...defaultAdvanced, heightmap: path }}
        onChange={() => {}}
        source={source}
      />
    </>
  );
}

const read = (path: string) =>
  waitFor(() => expect(screen.getByTestId("read").textContent).toBe(path));
const filter = () => screen.queryByRole("combobox", { name: "Shrink with" });

afterEach(() => {
  cleanup();
  m.convert.mockClear();
  m.invalidate.mockClear();
});

describe("the heightmap field", () => {
  it("drops the converted file from the cache only when it was written", async () => {
    m.images = { "/h/big.png": { side: 1024 } };
    const view = render(<Field path="/h/big.png" />);
    await read("/p/coilbox-height.png");
    expect(m.invalidate).toHaveBeenCalledTimes(1);

    view.rerender(<Field path="/h/big.png" version={1} />);
    await waitFor(() => expect(m.convert).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r));
    expect(m.invalidate).toHaveBeenCalledTimes(1);

    m.convert.mockResolvedValueOnce({
      path: "/p/coilbox-height.png",
      stamp: "2",
    });
    view.rerender(<Field path="/h/big.png" version={2} />);
    await waitFor(() => expect(m.invalidate).toHaveBeenCalledTimes(2));
  });

  it("offers a filter only for a heightmap larger than needed", async () => {
    m.images = { "/h/right.png": { side: 129 }, "/h/big.png": { side: 1024 } };
    const view = render(<Field path="/h/right.png" />);
    await read("/h/right.png");
    expect(filter()).toBeNull();
    expect(m.convert).not.toHaveBeenCalled();

    view.rerender(<Field path="/h/big.png" />);
    await read("/p/coilbox-height.png");
    expect(filter()).not.toBeNull();
    expect(m.convert).toHaveBeenCalledWith({
      source: "/h/big.png",
      width: 1024,
      height: 1024,
      filter: "nearest",
      folder: "/p",
    });
  });

  it("converts a raw file, offers no Filter and previews the result", async () => {
    render(<Field path="/h/ground.r16" />);
    await read("/p/coilbox-height.png");
    expect(filter()).toBeNull();
    expect(screen.getByTestId("preview").textContent).toBe(
      "/p/coilbox-height.png",
    );
  });

  it("says why a raw file was refused", async () => {
    m.convert.mockRejectedValueOnce(
      new Error("This raw heightmap is 3 bytes."),
    );
    render(<Field path="/h/short.raw" />);
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "This raw heightmap is 3 bytes.",
    );
  });

  it("warns that an 8-bit image shows steps", async () => {
    m.images = { "/h/eight.png": { side: 129, eightBit: true } };
    render(<Field path="/h/eight.png" />);
    await read("/h/eight.png");
    expect(screen.getByText(/ground will show steps/)).toBeTruthy();
  });
});
