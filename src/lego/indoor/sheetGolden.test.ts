import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decodePng } from "../../lib/pngDecode";
import { hash } from "../../mapconv/ownTiles/measure";
import { groupPacks, type LegoPackManifest } from "../pack";
import { drawPanel, type Panel } from "./canvas";
import { type Field, PPE, sd } from "./field";
import layout from "./layout.json";
import {
  BLEED,
  emptySurface,
  halve,
  normalBytes,
  PANELS,
  PLACES,
  paintPanel,
  panelLine,
  tex2Bytes,
} from "./sheet";
import {
  MAT,
  packFolder,
  picturesOf,
  STYLE_NAMES,
  type StyleName,
  styleOf,
  stylePack,
} from "./styles";

/**
 * The texture sheet of the indoor LEGO library (issue #7492). `fixtures/hashes.txt` pins every
 * panel and the pictures that ship. `scripts/vitest-v8.sh` runs this file under V8 too, so the
 * sheet is the same on both engines. After an intended change, look at the pictures, then
 * store the new hashes with `bun run indoor:sheet --update --bundle`.
 */

const HASHES = readFileSync(join(__dirname, "fixtures/hashes.txt"), "utf8")
  .trim()
  .split(/\r?\n/);
const PACKS = join(__dirname, "../../../src-tauri/legoparts/packs");
/** The styles whose pictures in the repository are the finished ones. */
const SHIPPED: readonly StyleName[] = [];
const MILITARY = styleOf("military");

const drawn = new Map<string, Field>();
function relief(name: string): Field {
  let field = drawn.get(name);
  if (!field) {
    field = drawPanel(PANELS.get(name) as Panel);
    drawn.set(name, field);
  }
  return field;
}
const overlap = (
  [ax, ay, aw, ah]: readonly number[],
  [bx, by, bw, bh]: readonly number[],
  gap: number,
) =>
  ax < bx + bw + gap &&
  bx < ax + aw + gap &&
  ay < by + bh + gap &&
  by < ay + ah + gap;

describe("the places of the panels", () => {
  const places = Object.entries(PLACES);

  it("has never moved one of the first 140", () => {
    const first = places
      .slice(0, 140)
      .map(([name, place]) => `${name} ${place.join(" ")}\n`)
      .join("");
    // LEGO parts hold these places. Never change this hash: put a new panel at the end of the
    // file, in the free part of the sheet.
    expect(hash(new TextEncoder().encode(first))).toBe("913a9103");
  });

  it("has each panel at its own size", () => {
    expect(places.map(([name]) => name).sort()).toEqual(
      [...PANELS.keys()].sort(),
    );
    for (const [name, { w, h }] of PANELS)
      expect([name, ...PLACES[name].slice(2)]).toEqual([name, w, h]);
  });

  it("lines up with the pixels of the first three smaller pictures", () => {
    // The third has a pixel for each 2 elmos, so with the bleed none is half another panel.
    for (const [name, place] of places)
      expect(
        place.map((side) => side % 2),
        name,
      ).toEqual([0, 0, 0, 0]);
  });

  it("keeps panels apart, on the sheet and out of the free part", () => {
    places.forEach(([name, place], n) => {
      const [x, y, w, h] = place;
      expect(Math.min(x, y), name).toBeGreaterThanOrEqual(BLEED);
      expect(Math.max(x + w, y + h), name).toBeLessThanOrEqual(
        layout.elmos - BLEED,
      );
      for (const [other, there] of places.slice(n + 1))
        expect(overlap(place, there, 2 * BLEED), `${name}, ${other}`).toBe(
          false,
        );
      for (const free of layout.free)
        expect(overlap(place, free, BLEED), `${name}, free`).toBe(false);
    });
  });
});

describe("the panels", () => {
  it.each(
    HASHES.slice(0, PANELS.size).map((line) => [line.split(" ")[0], line]),
  )("%s is the stored one", (name, line) => {
    expect(panelLine(name, relief(name), MILITARY)).toBe(line);
  });

  it("have the team colour in two of them alone", () => {
    const teams = [...PANELS.keys()].filter((name) =>
      relief(name).M.includes(MAT.team),
    );
    expect(teams.sort()).toEqual(["strip-team", "team"]);
    const { colour } = paintPanel(
      relief("team"),
      PANELS.get("team") as Panel,
      MILITARY,
      PLACES.team,
    );
    expect(colour.filter((_, k) => k % 4 === 3).every((a) => a === 255)).toBe(
      true,
    );
  });

  it("match at both ends if they repeat", () => {
    const rough = (field: Field, a: number, b: number) => {
      let sum = 0;
      for (let j = 0; j < field.h; j++)
        sum +=
          Math.abs(field.H[j * field.w + a] - field.H[j * field.w + b]) +
          (field.M[j * field.w + a] === field.M[j * field.w + b] ? 0 : 1) +
          Math.abs(field.G[j * field.w + a] - field.G[j * field.w + b]) +
          Math.abs(field.T[j * field.w + a] - field.T[j * field.w + b]) +
          Math.abs(
            field.leanX[j * field.w + a] - field.leanX[j * field.w + b],
          ) +
          Math.abs(
            field.leanY[j * field.w + a] - field.leanY[j * field.w + b],
          ) +
          Math.abs(field.seam[j * field.w + a] - field.seam[j * field.w + b]);
      return sum / field.h;
    };
    const repeating = [...PANELS].filter(([, { repeats }]) => repeats);
    expect(repeating.length).toBe(21);
    for (const [name] of repeating) {
      const field = relief(name);
      expect(rough(field, field.w - 1, 0), name).toBeLessThan(0.2);
    }
  });
});

/**
 * Looks for a line that is drawn in the colour. A seam is relief, so with the relief switched
 * off it must not be darker than what is on both sides of it, whichever way one looks. Gives
 * the darkest place on a seam, seen the way that shows it most, as a share of the darker side,
 * where 1 is no line at all. Where a seam runs between two pieces of trim, the plate that shows
 * there is darker than both and no line, so the way that shows it least counts.
 */
function darkestSeam(name: string, style: StyleName, field = relief(name)) {
  const panel = PANELS.get(name) as Panel;
  const { colour, surface } = paintPanel(
    field,
    panel,
    styleOf(style),
    PLACES[name],
    false,
  );
  const light = (x: number, y: number) => {
    const k = ((y + BLEED * PPE) * surface.w + x + BLEED * PPE) * 4;
    return colour[k] + colour[k + 1] + colour[k + 2] + 1;
  };
  /** The first place that is off the seam, that way. */
  const beside = (x: number, y: number, dx: number, dy: number) => {
    for (let far = 1; far <= 2 * PPE; far++) {
      const [px, py] = [x + dx * far, y + dy * far];
      if (px < 0 || py < 0 || px >= field.w || py >= field.h) return null;
      const k = py * field.w + px;
      if (!field.seam[k])
        return { light: light(px, py), plate: field.M[k] === panel.mat };
    }
    return null;
  };
  let worst = 1;
  for (let y = 0; y < field.h; y++)
    for (let x = 0; x < field.w; x++) {
      if (!field.seam[y * field.w + x]) continue;
      let most = 0;
      for (const [dx, dy] of [
        [1, 0],
        [0, 1],
        [1, 1],
        [1, -1],
      ]) {
        const a = beside(x, y, dx, dy);
        const b = beside(x, y, -dx, -dy);
        if (a === null || b === null) continue;
        const share = light(x, y) / Math.min(a.light, b.light);
        most = Math.max(most, share);
        if (a.plate || b.plate) worst = Math.min(worst, share);
      }
      if (most > 0) worst = Math.min(worst, most);
    }
  return worst;
}

describe("seams", () => {
  const seamed = [...PANELS.keys()].filter((name) =>
    relief(name).seam.includes(1),
  );

  it.each(STYLE_NAMES)("have no line in the colour, in %s", (style) => {
    expect(seamed.length).toBeGreaterThan(20);
    // Two plates of the hull differ by up to 0.87 in tint, and a seam has that of one.
    for (const name of seamed)
      expect(darkestSeam(name, style), name).toBeGreaterThan(0.86);
  });

  it("are found out when one is drawn", () => {
    const field = drawPanel(PANELS.get("hull") as Panel);
    field.paint(sd.box(100, 100, 40, 0.5), { mat: MAT.black }, true);
    expect(darkestSeam("hull", "military", field)).toBeLessThan(0.5);
    // One that is too short to be seen from both ends of it.
    const short = drawPanel(PANELS.get("c-hull") as Panel);
    short.paint(sd.box(16, 16, 1, 0.25), { mat: MAT.black }, true);
    expect(darkestSeam("c-hull", "military", short)).toBeLessThan(0.5);
  });
});

describe("a smaller picture", () => {
  /** A square of 8 pixels with a roughness of a half, each pixel facing its own way. */
  const square = (way: (x: number, y: number) => number) => {
    const surface = emptySurface(8, 8);
    for (let k = 0; k < 64; k++) {
      const x = way(k % 8, k >> 3);
      const full = 1 / Math.sqrt(x * x + 1);
      surface.normal.set([x * full, 0, full], k * 3);
      surface.dull[k] = 0.5 ** 4;
    }
    return surface;
  };
  const roughness = (surface: ReturnType<typeof square>) =>
    tex2Bytes(surface)[2];

  it("is as rough as before where the surface is flat, or all of it leans", () => {
    for (const lean of [0, 0.5])
      expect(roughness(halve(square(() => lean)))).toBe(128);
  });

  it("is rough where bumps are lost, and stays so when it gets smaller still", () => {
    const bumpy = halve(square((x) => (x % 2 ? 0.5 : -0.5)));
    expect(roughness(bumpy)).toBeGreaterThan(170);
    expect([...normalBytes(bumpy).slice(0, 3)]).toEqual([128, 128, 255]);
    expect(roughness(halve(bumpy))).toBe(roughness(bumpy));
    // Bumps that only a later picture loses.
    const wide = halve(square((x) => (x % 4 < 2 ? 0.5 : -0.5)));
    expect(roughness(wide)).toBe(128);
    expect(roughness(halve(wide))).toBe(roughness(bumpy));
  });
});

/** The mean metal and roughness of a panel, from 0 to 1, and its mean colour. */
function look(name: string, style: StyleName) {
  const { colour, surface } = paintPanel(
    relief(name),
    PANELS.get(name) as Panel,
    styleOf(style),
    PLACES[name],
  );
  const small = tex2Bytes(halve(surface));
  const mean = (from: Uint8Array, channel: number) => {
    let sum = 0;
    for (let k = channel; k < from.length; k += 4) sum += from[k];
    return sum / (from.length / 4);
  };
  return {
    metal: mean(small, 1) / 255,
    rough: mean(small, 2) / 255,
    rgb: [0, 1, 2].map((channel) => mean(colour, channel)),
  };
}

describe("the styles", () => {
  it("are different materials and not only different colours", () => {
    // The plain face of a wall.
    const [flagship, military, research, dim] = (
      ["flagship", "military", "research", "dim"] as const
    ).map((style) => look("c-face", style));
    // Not more, because bare metal with a dark sky in it is nearly black in a game.
    expect(flagship.metal).toBeGreaterThan(0.5);
    expect(military.metal).toBeLessThan(0.3);
    expect(research.metal).toBeLessThan(0.3);
    // Glaze is a mirror. Paint is dull, and water on paint is between the two.
    expect(research.rough).toBeLessThan(0.2);
    expect(military.rough).toBeGreaterThan(0.6);
    expect(dim.rough).toBeLessThan(military.rough - 0.05);
  });

  it.each(STYLE_NAMES)("keep the lights apart, in %s", (style) => {
    /** Its place on the colour wheel in degrees, and how far it is from grey. */
    const hue = (light: keyof typeof MAT) => {
      const [r, g, b] = styleOf(style).materials[MAT[light]].rgb;
      const most = Math.max(r, g, b);
      const span = most - Math.min(r, g, b);
      // The three lights here are red, orange or yellow.
      return { angle: (60 * (g - b)) / span, strong: span / most };
    };
    // Red is locked and amber is caution, the same everywhere.
    expect(Math.abs(hue("red").angle - 4)).toBeLessThan(3);
    expect(Math.abs(hue("warn").angle - 34)).toBeLessThan(7);
    // An ordinary lamp may be warm, but never as strong a colour as those two.
    expect(hue("light").strong).toBeLessThan(hue("warn").strong - 0.2);
  });

  it.each(STYLE_NAMES)("leave raw metal a neutral grey, in %s", (style) => {
    const { rgb } = look("ore", style);
    expect(Math.max(...rgb) - Math.min(...rgb)).toBeLessThan(6);
  });

  it("have pack folders that the library takes", () => {
    const first = manifest("indoor") as LegoPackManifest;
    const { libraries, problems } = groupPacks(
      { ...first, id: "other", textures: { tex1: "other.png" } },
      [
        { place: { folder: "indoor", shipped: true }, raw: first },
        ...STYLE_NAMES.filter((name) => name !== "military").map((name) => ({
          place: { folder: packFolder(name), shipped: true as const },
          raw: stylePack(name),
        })),
      ],
    );
    expect(problems).toEqual([]);
    expect(libraries[1].atlases.map(({ tex1 }) => tex1).sort()).toEqual(
      STYLE_NAMES.map((name) => picturesOf(name)[0]).sort(),
    );
  });
});

function manifest(folder: string): unknown {
  return JSON.parse(readFileSync(join(PACKS, folder, "pack.json"), "utf8"));
}

describe("the pictures that ship", () => {
  const stored = new Map(
    HASHES.slice(PANELS.size).map(
      (line) => line.split(" ") as [string, string],
    ),
  );
  const read = (style: StyleName, name: string) =>
    readFileSync(join(PACKS, packFolder(style), name));

  it("are the ones the script makes", () => {
    expect([...stored.keys()].sort()).toEqual(
      ["indoor-normal.png", ...STYLE_NAMES.flatMap(picturesOf)].sort(),
    );
    expect(hash(read("military", "indoor-normal.png"))).toBe(
      stored.get("indoor-normal.png"),
    );
  });

  it.each(SHIPPED)("have the stored bytes, in %s", (style) => {
    for (const name of picturesOf(style))
      expect([name, hash(read(style, name))]).toEqual([name, stored.get(name)]);
    const folder = packFolder(style);
    expect(existsSync(join(PACKS, folder, "LICENCE.txt"))).toBe(true);
    expect(
      readdirSync(join(PACKS, folder)).filter((name) => name.endsWith(".png"))
        .length,
    ).toBe(style === "military" ? 4 : 3);
    if (style !== "military")
      expect(manifest(folder)).toEqual(stylePack(style));
  });

  // To draw a whole sheet takes seconds. These panels hold every material that a style has.
  it.each(SHIPPED)("are drawn by this code, in %s", (style) => {
    const picture = decodePng(
      new Uint8Array(read(style, picturesOf(style)[0])),
    );
    if (!picture) throw new Error("cannot be read");
    const plain = [...PANELS.keys()].filter((name) => /^(c|g)-/.test(name));
    for (const name of [...plain, "ore", "team", "bay-locker"]) {
      const { colour, surface } = paintPanel(
        relief(name),
        PANELS.get(name) as Panel,
        styleOf(style),
        PLACES[name],
      );
      const [left, top] = PLACES[name].map((at) => (at - BLEED) * PPE);
      const shipped = new Uint8Array(colour.length);
      for (let j = 0; j < surface.h; j++) {
        const from = ((top + j) * picture.width + left) * 4;
        shipped.set(
          picture.data.subarray(from, from + surface.w * 4),
          j * surface.w * 4,
        );
      }
      expect(hash(shipped), name).toBe(hash(colour));
    }
  });
});
