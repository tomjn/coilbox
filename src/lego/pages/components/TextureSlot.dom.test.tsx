// @vitest-environment happy-dom

/**
 * The small picture of a texture on the Texture tab. A browser image cannot be
 * made from a `.dds`, so one is read through the PNG Rust decodes it to (#7337).
 */

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const called: { command: string; args: unknown }[] = [];
let unreadable = false;
vi.mock("@picoframe/plugin-sdk", () => ({
  defineCommand:
    (_plugin: string, command: string) => async (args: unknown) => {
      called.push({ command, args });
      if (unreadable) throw new Error("coilbox cannot decode this .dds");
      return { dataUrl: "data:image/png;base64,AAAA" };
    },
}));

const read: string[] = [];
vi.mock("@/lib/texturePixels", () => ({
  readTexturePixels: async (url: string) => {
    read.push(url);
    if (/\.dds$/i.test(url)) throw new Error("not a browser image");
    return { width: 1, height: 1, data: new Uint8ClampedArray(4) };
  },
}));

import { legoTextureUrl } from "@/lib/assetUrl";
import { TextureSlot } from "./TexturePicker";

function preview(key: string) {
  render(
    <TextureSlot
      texture={{ key, name: key }}
      missing={undefined}
      busy={false}
      previewTeamColour
      onChoose={vi.fn()}
      onRefresh={vi.fn()}
    />,
  );
}

const picture = () => screen.queryByRole("img", { name: /^Preview of/ });
const refusal = () => screen.queryByText(/cannot draw a preview/);

beforeEach(() => {
  called.length = 0;
  read.length = 0;
  unreadable = false;
  vi.stubGlobal(
    "ImageData",
    class {
      constructor(readonly data: Uint8ClampedArray) {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    putImageData: vi.fn(),
    drawImage: vi.fn(),
  } as never);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the texture preview", () => {
  it("draws a .dds from the PNG it is decoded to", async () => {
    preview("abc.DDS");
    await waitFor(() =>
      expect(picture()?.getAttribute("aria-busy")).toBe("false"),
    );
    expect(called).toEqual([
      { command: "lego_texture_png", args: { key: "abc.DDS" } },
    ]);
    expect(read).toEqual(["data:image/png;base64,AAAA"]);
  });

  it("reads anything else straight from the store", async () => {
    preview("abc.png");
    await waitFor(() =>
      expect(picture()?.getAttribute("aria-busy")).toBe("false"),
    );
    expect(called).toEqual([]);
    expect(read).toEqual([legoTextureUrl("abc.png")]);
  });

  it("says so for a .dds that cannot be decoded", async () => {
    unreadable = true;
    preview("abc.dds");
    await waitFor(() => expect(refusal()).not.toBeNull());
  });
});
