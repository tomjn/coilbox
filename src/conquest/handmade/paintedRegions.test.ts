import { describe, expect, it } from "vitest";
import { linkKind } from "../model";
import { readHandmadeMap } from "./read";
import type { ProvincePixels } from "./trace";

/**
 * The province image coilbox paints when it saves a map with `regions` set,
 * painted here by the same rules: each pixel, taken at its centre in map units,
 * has the colour of the nearest anchor, the first listed wins a tie, and a
 * pixel farther from it than `reach` is transparent. The Rust side is tested in
 * `maps.rs`. This test shows the reader accepts what that paints.
 */
function paintRegions(
  width: number,
  height: number,
  size: { width: number; height: number },
  seeds: { rgb: [number, number, number]; anchor: [number, number] }[],
  reach: number,
): ProvincePixels {
  const data = new Uint8Array(width * height * 4);
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const x = ((px + 0.5) * size.width) / width;
      const y = ((py + 0.5) * size.height) / height;
      let best = Number.POSITIVE_INFINITY;
      let rgb: [number, number, number] | undefined;
      for (const seed of seeds) {
        const d = (seed.anchor[0] - x) ** 2 + (seed.anchor[1] - y) ** 2;
        if (d < best) {
          best = d;
          rgb = seed.rgb;
        }
      }
      if (rgb && best <= reach * reach)
        data.set([...rgb, 255], (py * width + px) * 4);
    }
  }
  return { data, width, height };
}

describe("a map whose province image coilbox painted from the anchors", () => {
  const size = { width: 300, height: 100 };
  const reach = 40;
  const provinces = [
    { name: "Alpha", color: "#ff0000", anchor: [40, 50] },
    { name: "Beta", color: "#00ff00", anchor: [100, 50] },
    { name: "Gamma", color: "#0000ff", anchor: [260, 50] },
  ] as const;
  // 60 by 20 pixels, so a pixel is 5 map units across and down.
  const image = paintRegions(
    60,
    20,
    size,
    provinces.map((p) => ({
      rgb: [
        Number.parseInt(p.color.slice(1, 3), 16),
        Number.parseInt(p.color.slice(3, 5), 16),
        Number.parseInt(p.color.slice(5, 7), 16),
      ],
      anchor: [...p.anchor],
    })),
    reach,
  );
  const manifest = JSON.stringify({
    formatVersion: 1,
    id: "painted",
    title: "Painted",
    game: { shortname: "SF" },
    size,
    files: { picture: "picture.png", provinces: "regions-1.png" },
    regions: { mode: "auto", reach },
    factions: [{ id: "red", name: "Red", color: "#cc3333" }],
    provinces: provinces.map((p, i) => ({
      ...p,
      ...(i === 0 ? { owner: "red", capital: true } : {}),
    })),
    // Gamma is out of Beta's reach, so the map joins them by a crossing.
    crossings: [["beta", "gamma"]],
  });

  it("reads with no errors, joins the two that touch, and puts each marker at its anchor", () => {
    const result = readHandmadeMap({
      manifest,
      provinces: image,
      picture: { width: image.width, height: image.height },
      urlFor: (name) => `asset://map/${name}`,
    });
    if (!result.ok) {
      throw new Error(result.errors.map((e) => e.message).join("\n"));
    }
    const { doc } = result;
    expect(linkKind(doc, "alpha", "beta")).toBe("border");
    expect(linkKind(doc, "beta", "gamma")).toBe("crossing");
    expect(linkKind(doc, "alpha", "gamma")).toBeUndefined();
    for (const p of provinces) {
      const node = doc.nodes.find((n) => n.name === p.name);
      expect(node?.pos, p.name).toEqual([...p.anchor]);
    }
  });
});
