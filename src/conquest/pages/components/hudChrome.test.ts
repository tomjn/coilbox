import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  contrast,
  contrastOfLuminances,
  hsl,
  luminance,
  type Rgb,
} from "../../../lib/contrast.testhelper";
import runlitePlugin from "../../../runlite";
import conquestPlugin from "../../index";
import {
  bracketColor,
  HUD_ACCENT_INK,
  HUD_CARD_CLASS,
  HUD_DIM_INK_CLASS,
  HUD_INK_CLASS,
  HUD_PRIMARY_INK_CLASS,
  MAP_BAND_CLASS,
  MAP_DIM_INK_CLASS,
  MAP_INK_CLASS,
} from "./hudChrome";

/**
 * The legibility guarantee for a label sitting on the galaxy canvas (#1052).
 *
 * The conquest map and the warpath map both draw HTML over a live 3D starfield.
 * Most of that HTML is inside a `BracketFrame`, which paints a card under it. A
 * couple of labels were not, and theme ink straight on a starfield is not a
 * colour pair at all: `--muted-foreground` is a 41% dark grey in the light
 * scheme, and the pan/zoom hint measured 3.60:1 against the empty backdrop in
 * the running app, worse over any star it happened to cross. Nothing could
 * measure it, which is what the issue was really about.
 *
 * The band fixes that by deciding the backdrop instead of guessing it. What this
 * file proves is that once 78% of the page's own background is between the text
 * and the canvas, both inks clear WCAG AA (4.5:1) whatever the canvas was
 * painting, on every base preset picoframe ships.
 *
 * Every sweep here is over the dark ramp alone. Both maps hold that ramp whoever
 * is looking at them (#1810), because a starfield has no light version, and
 * nothing outside those two routes uses this chrome. `no importer outside the
 * two dark routes` at the foot of this file is what keeps that true, and a light
 * measurement without it would be measuring a screen nobody sees.
 *
 * The alphas are read out of the shipped class strings, so weakening the band
 * re-runs the measurement rather than leaving a stale number here.
 *
 * The scan below is over the whole sRGB cube rather than over the starfield's
 * own palette. That is deliberate: the palette varies per galaxy (see
 * `galaxyPalette`), a distribution can theme it, and the camera can put a
 * corona, a nebula or a lane under any pixel. Bounding the backdrop by black and
 * white covers all of it at once and leaves nothing for a new galaxy theme to
 * have to check.
 *
 * The colour maths is transcribed from WCAG 2.2, copied rather than imported for
 * the reason `src/theme/mutedForeground.test.ts` gives.
 */

/** Straight-alpha composite of `layer` over `base`. */
function over(base: Rgb, layer: Rgb, alpha: number): Rgb {
  return base.map((c, i) => c * (1 - alpha) + layer[i] * alpha) as Rgb;
}

/** The alpha in a `hsl(var(--token)/N)` arbitrary value, or 1 if it has none. */
function tokenAlpha(className: string, token: string): number {
  const found = new RegExp(`hsl\\(var\\(--${token}\\)(?:/([0-9.]+))?\\)`).exec(
    className,
  );
  if (!found) throw new Error(`no --${token} in ${className}`);
  return found[1] ? Number(found[1]) : 1;
}

const BASE_HUES = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];

/**
 * The saturation knob a base preset moves surfaces by, `--base-sat`.
 *
 * A preset moves foregrounds too, with `--base-sat-text`, and that one does not
 * appear below: the dark ramp's inks are literal near-whites the base leaves
 * alone. The light ramp's are the tinted ones, and the light ramp is not on
 * screen here.
 */
const BASE_SATS = [0, 1, 2.6, 6, 11];

/** The dark ramp's page surface, transcribed from `@picoframe/frame/src/theme.css`. */
const DARK_BAND = {
  /** `.dark --background`, retinted by the base. */
  surface: (hue: number, sat: number) => hsl(hue, (sat * 6) / 100, 0.07),
  /** `.dark --foreground`, a literal near-white the base does not move. */
  ink: hsl(0, 0, 0.95),
};

const bandAlpha = tokenAlpha(MAP_BAND_CLASS, "background");
const inkAlpha = tokenAlpha(MAP_INK_CLASS, "foreground");
const dimAlpha = tokenAlpha(MAP_DIM_INK_CLASS, "foreground");

/** The band and its two inks over `canvas`, in one base. */
function bandOver(canvas: Rgb, hue: number, sat: number) {
  const band = over(canvas, DARK_BAND.surface(hue, sat), bandAlpha);
  const ink = DARK_BAND.ink;
  return {
    body: contrast(over(band, ink, inkAlpha), band),
    dim: contrast(over(band, ink, dimAlpha), band),
  };
}

describe("the band under a label on the galaxy canvas", () => {
  it("lets some of the canvas through, so it is a band and not a panel", () => {
    expect(bandAlpha).toBeGreaterThan(0);
    expect(bandAlpha).toBeLessThan(1);
  });

  it("keeps the quiet ink quieter than the body ink", () => {
    // Losing the step would make the hint shout as loudly as the recap it sits
    // under, which is the hierarchy the old muted token was carrying.
    expect(dimAlpha).toBeLessThan(inkAlpha);
  });
});

describe("both inks clear AA over anything the canvas can paint", () => {
  const STEPS = [0, 0.25, 0.5, 0.75, 1];

  it("holds over every colour a starfield can be", () => {
    let body = { ratio: Number.POSITIVE_INFINITY, at: "" };
    let dim = { ratio: Number.POSITIVE_INFINITY, at: "" };
    for (const r of STEPS)
      for (const g of STEPS)
        for (const b of STEPS)
          for (const hue of BASE_HUES)
            for (const sat of BASE_SATS) {
              const m = bandOver([r, g, b], hue, sat);
              const at = `rgb(${r} ${g} ${b}) on base ${hue}/${sat}`;
              if (m.body < body.ratio) body = { ratio: m.body, at };
              if (m.dim < dim.ratio) dim = { ratio: m.dim, at };
            }
    expect(body.ratio, body.at).toBeGreaterThanOrEqual(4.5);
    expect(dim.ratio, dim.at).toBeGreaterThanOrEqual(4.5);
  });
});

/**
 * The trap the raw tokens exist to dodge. A Tailwind colour utility resolves its
 * token at `:root`, and its alpha syntax composites in oklab rather than in the
 * straight sRGB the measurement above assumes, so the band that got measured
 * would not be the band that got painted.
 */
describe("the band reads raw tokens, not Tailwind's utilities", () => {
  const strings = {
    "the band": MAP_BAND_CLASS,
    "the body ink": MAP_INK_CLASS,
    "the quiet ink": MAP_DIM_INK_CLASS,
  };

  for (const [name, value] of Object.entries(strings)) {
    it(`keeps ${name} off the root-resolved colour utilities`, () => {
      expect(value).not.toMatch(
        /(?:^|[\s:])(?:bg|text|from|to)-(?:background|foreground|accent|muted|card|popover)(?:\/|\s|$)/,
      );
    });
  }
});

describe("the labels that sit straight on the canvas", () => {
  // The pan/zoom hint and the "Last turn" recap are the two overlays on
  // GalaxyPage with no BracketFrame under them. Everything else on either map
  // is inside a card. If a third one appears it needs the band too, and this is
  // the line that will look wrong when it does.
  const page = readFileSync(
    fileURLToPath(new URL("../GalaxyPage.tsx", import.meta.url)),
    "utf8",
  );

  /** The opening tag `text` is inside, back to the nearest `<tag`. */
  function tagAround(text: string, tag: string): string {
    const at = page.indexOf(text);
    expect(at, `no "${text}" in GalaxyPage.tsx`).toBeGreaterThan(-1);
    return page.slice(page.lastIndexOf(tag, at), at);
  }

  /** A whole component, from its declaration to the closing brace in column one. */
  function component(name: string): string {
    const at = page.indexOf(`function ${name}(`);
    expect(at, `no ${name} in GalaxyPage.tsx`).toBeGreaterThan(-1);
    return page.slice(at, page.indexOf("\n}\n", at));
  }

  const sites = {
    "the pan/zoom hint": tagAround("drag to pan", "<p"),
    "the turn recap": component("TurnRecap"),
  };

  for (const [name, markup] of Object.entries(sites)) {
    it(`puts the band under ${name}`, () => {
      expect(markup).toContain("MAP_BAND_CLASS");
    });

    it(`sets ${name} in the band's ink, not a theme token`, () => {
      // `text-muted-foreground` here measured 3.60:1 on the empty backdrop, and
      // worse over a star.
      expect(markup).toMatch(/MAP_(?:DIM_)?INK_CLASS/);
      expect(markup).not.toContain("text-muted-foreground");
    });
  }
});

/**
 * The warpath map's own loose chrome (#1812).
 *
 * The block above covers GalaxyPage, which is where the band started. The warpath
 * map has a HUD block of its own at the top of RunPage, and its two back controls
 * were still hand-written. They are boxes rather than loose labels, so they take
 * {@link HUD_CARD_CLASS}, which is the same box at 78% and which points
 * `--muted-foreground` at the card's own ink for its subtree. 4.56:1, from the
 * card sweep below.
 *
 * What is checked is which class each one carries. Measuring the same pair of
 * colours a second time here would only give the two measurements a way to
 * disagree.
 */
describe("the chrome on the warpath map that is not in a frame", () => {
  const page = readFileSync(
    fileURLToPath(
      new URL("../../../runlite/pages/RunPage.tsx", import.meta.url),
    ),
    "utf8",
  );

  /**
   * The opening tag around `marker`, which may be an attribute inside the tag or
   * the element's own text. Both end at the next `>`, and a JSX attribute value
   * has no `>` in it once an arrow function is behind the marker.
   */
  function tagAround(marker: string): string {
    const at = page.indexOf(marker);
    expect(at, `no ${marker} in RunPage.tsx`).toBeGreaterThan(-1);
    // Text wrapped in `<Trans>` for translation belongs to the tag around that.
    let start = page.lastIndexOf("<", at);
    if (page.startsWith("<Trans>", start)) {
      start = page.lastIndexOf("<", start - 1);
    }
    return page.slice(start, page.indexOf(">", at));
  }

  for (const control of [
    "aria-label={t`Back to map`}",
    "aria-label={t`Back to warpath hub`}",
  ]) {
    it(`puts the measured card under ${control}`, () => {
      // `text-muted-foreground` is fine on these, and only on these, because the
      // class binds it to the card's ink for everything inside.
      expect(tagAround(control)).toContain("HUD_CARD_CLASS");
    });
  }
});

/**
 * The one box on a map that a map does not own (#1818).
 *
 * `SaveAsPresetButton` lives in `src/play`, because the same control saves a
 * fight from the multiplayer room and the debrief drawer as well. Its `gutter`
 * look is only ever rendered by `BattleGutter` in `BattleOverlayParts.tsx`
 * (issue #2441 pulled the render site the two overlays used to duplicate into
 * one place), stacked under the back arrow over the starfield, and it was the
 * last box still painting `bg-card/70` with `text-muted-foreground` on it.
 * 1.97:1 over a white node on the worst base.
 *
 * It could not take {@link HUD_CARD_CLASS} itself. The HUD accent inks are
 * dark-ramp values with no light half, so `no importer outside the two dark
 * routes` at the foot of this file keeps this chrome off any page that can go
 * light, and that component renders on several. So the gutter look names no
 * surface at all now, and `BattleGutter` hands it one. That is what the first
 * check below is for: it stopping passing the card gets a transparent box
 * rather than a quietly wrong one, which nothing else here would catch. The
 * other two check that both overlays still reach it.
 */
describe("the save-as-preset box in the gutter of either overlay", () => {
  it("hands the measured card to the gutter button", () => {
    const source = readFileSync(
      fileURLToPath(new URL("./BattleOverlayParts.tsx", import.meta.url)),
      "utf8",
    );
    const at = source.indexOf("<SaveAsPresetButton");
    expect(
      at,
      "no SaveAsPresetButton in BattleOverlayParts.tsx",
    ).toBeGreaterThan(-1);
    const tag = source.slice(at, source.indexOf("/>", at));
    expect(tag).toContain('appearance="gutter"');
    expect(tag).toContain("HUD_CARD_CLASS");
  });

  const OVERLAYS = {
    "the conquest battle overlay": "./BattleOverlay.tsx",
    "the warpath encounter overlay":
      "../../../runlite/pages/components/EncounterOverlay.tsx",
  };

  for (const [name, file] of Object.entries(OVERLAYS)) {
    it(`renders the shared gutter on ${name}`, () => {
      const source = readFileSync(
        fileURLToPath(new URL(file, import.meta.url)),
        "utf8",
      );
      expect(source).toContain("<BattleGutter");
    });
  }
});

/**
 * What stops a seventh one (#1812).
 *
 * Every failure #1785 and #1812 fixed was the same string. Somebody wanted a
 * translucent box on the map, wrote `bg-card/70`, and got a backdrop that lets a
 * third of a star through under ink calibrated for a flat surface. It is a
 * reasonable-looking class and it was written five separate times.
 *
 * So the rule is that the two map trees do not hand-write a card alpha at all.
 * They take {@link HUD_CARD_CLASS}, which is measured, or {@link MAP_BAND_CLASS}
 * if there is no box to speak of.
 *
 * The gap that left was a file outside both trees rendering on a map anyway,
 * which is how the button above survived both rounds of fixing. It is swept by
 * name now, so the rule follows what ends up on screen rather than what happens
 * to sit in the right folder (#1818).
 */
describe("neither map hand-writes a translucent card", () => {
  const TREES = ["../..", "../../../runlite"];

  /** Files outside both trees that render on a map. See the block above. */
  const ON_A_MAP_FROM_OUTSIDE = [
    "../../../play/pages/components/SaveAsPresetButton.tsx",
  ];

  /** The class as a file would paint it, rather than as a comment discusses it. */
  const HAND_WRITTEN = "bg-card/";

  /**
   * A file with its comments taken out, so that half this codebase explaining
   * why the class was wrong does not read as a file still painting it.
   */
  function markup(path: string): string {
    return readFileSync(path, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|\s)\/\/.*$/gm, "$1");
  }

  it("leaves the card alpha to the measured class", () => {
    const offenders: string[] = [];
    for (const tree of TREES) {
      const root = fileURLToPath(new URL(tree, import.meta.url));
      const files = readdirSync(root, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".tsx"))
        .map((entry) => `${entry.parentPath}/${entry.name}`);
      const written = files.filter((f) => markup(f).includes(HAND_WRITTEN));
      for (const full of written) {
        offenders.push(full.slice(root.length).replace(/^\/+/, ""));
      }
    }
    for (const path of ON_A_MAP_FROM_OUTSIDE) {
      const full = fileURLToPath(new URL(path, import.meta.url));
      if (markup(full).includes(HAND_WRITTEN)) offenders.push(path);
    }
    expect(
      offenders,
      "A hand-written card alpha on the map is the defect #1785 and #1812 both " +
        "fixed. Use HUD_CARD_CLASS, or MAP_BAND_CLASS if it is a loose label.",
    ).toEqual([]);
  });
});

/**
 * The legibility guarantee for text on a HUD card over the galaxy canvas (#1785).
 *
 * The band above covers the two labels with nothing under them. This covers the
 * rest of the HUD, which is every tile on the conquest map and the warpath map,
 * and which does have something under it. The card was `bg-card/70`, so a third
 * of whatever the starfield rendered landed behind the text, and the worst pixel
 * a starfield can paint is white.
 *
 * Three things had to hold at once and only one of them was the alpha:
 *
 * - The card's own ink. Fine at 70% already, and better at 78%.
 * - `--muted-foreground`. Not fine at any alpha worth having: it needs the card
 *   at 95% to survive a star, which is opaque in all but name. `.hud-card` in
 *   `src/index.css` points the token at the card's ink at 75% instead, and this
 *   file reads that number back out of the stylesheet.
 * - The accent inks. Those were Tailwind 300/400 shades, picked for a dark
 *   surface, on a HUD that did not force a dark scheme. On a light one they
 *   measured 1.0:1. No card alpha could have fixed that, because the card is
 *   white there too, so they became a measured value. #1810 then made both maps
 *   hold the dark ramp, so that is the one value they need (#1811).
 *
 * The sweep is the same one the band uses: the whole sRGB cube for the canvas,
 * every base preset. The alphas and the accent triples are read out of the
 * shipped strings, so weakening any of them re-runs the measurement.
 */

/** The dark ramp's card, transcribed from `@picoframe/frame/src/theme.css`. */
const DARK_CARD = {
  /** `.dark --card`, retinted by the base. */
  surface: (hue: number, sat: number) => hsl(hue, (sat * 5) / 100, 0.1),
  /** `.dark --card-foreground`, a literal near-white the base does not move. */
  ink: hsl(0, 0, 0.95),
};

const cardAlpha = tokenAlpha(HUD_CARD_CLASS, "card");
const cardInkAlpha = tokenAlpha(HUD_INK_CLASS, "card-foreground");
const cardDimAlpha = tokenAlpha(HUD_DIM_INK_CLASS, "card-foreground");

/**
 * The alpha `.hud-card` steps `--muted-foreground` down to, straight out of
 * `src/index.css`.
 *
 * The whole declaration is matched, not just the number. It has to be the
 * Tailwind theme variable rather than picoframe's raw token, because Tailwind
 * resolves `--color-muted-foreground` at `:root` and a subtree redefining
 * `--muted-foreground` would change nothing at all while looking like it had.
 * It also has to point at the card's ink rather than at a fixed grey, so a base
 * preset keeps its tint.
 */
function scopedMutedAlpha(): number {
  const css = readFileSync(
    fileURLToPath(new URL("../../../index.css", import.meta.url)),
    "utf8",
  );
  const found =
    /\.hud-card\s*\{\s*--color-muted-foreground:\s*hsl\(var\(--card-foreground\)\s*\/\s*([0-9.]+)\);/.exec(
      css,
    );
  if (!found) throw new Error("no .hud-card muted override in src/index.css");
  return Number(found[1]);
}

/** The `hsl(H_S%_L%)` arbitrary value an accent ships as. */
function accentInk(className: string): Rgb {
  const found = /text-\[hsl\(([0-9.]+)_([0-9.]+)%_([0-9.]+)%\)\]/.exec(
    className,
  );
  if (!found) throw new Error(`no ink in ${className}`);
  return hsl(Number(found[1]), Number(found[2]) / 100, Number(found[3]) / 100);
}

/** The card and everything set on it, over `canvas`, in one base. */
function cardOver(canvas: Rgb, hue: number, sat: number) {
  const card = over(canvas, DARK_CARD.surface(hue, sat), cardAlpha);
  const ink = DARK_CARD.ink;
  const ratios: Record<string, number> = {
    body: contrast(over(card, ink, cardInkAlpha), card),
    dim: contrast(over(card, ink, cardDimAlpha), card),
    muted: contrast(over(card, ink, scopedMutedAlpha()), card),
  };
  for (const [name, value] of Object.entries(HUD_ACCENT_INK)) {
    ratios[name] = contrast(accentInk(value), card);
  }
  return ratios;
}

describe("the card under the HUD", () => {
  it("still lets the map through, so the HUD is a console and not a wall", () => {
    // The point of raising 70% at all was to afford the quiet ink. Taking it to
    // the 95% `--muted-foreground` would have needed loses the map entirely.
    expect(cardAlpha).toBeGreaterThan(0);
    expect(cardAlpha).toBeLessThanOrEqual(0.8);
  });

  it("keeps the quiet ink quieter than the body ink", () => {
    expect(cardDimAlpha).toBeLessThan(cardInkAlpha);
  });

  it("carries the class that bounds --muted-foreground inside it", () => {
    // Without this the stylesheet rule matches nothing and every muted label on
    // both maps silently goes back to 2.3:1.
    expect(HUD_CARD_CLASS).toMatch(/(?:^|\s)hud-card(?:\s|$)/);
  });
});

describe("everything set on a HUD card clears AA over anything the canvas can paint", () => {
  const STEPS = [0, 0.25, 0.5, 0.75, 1];

  it("holds over every colour a starfield can be", () => {
    const worst: Record<string, { ratio: number; at: string }> = {};
    for (const r of STEPS)
      for (const g of STEPS)
        for (const b of STEPS)
          for (const hue of BASE_HUES)
            for (const sat of BASE_SATS) {
              const at = `rgb(${r} ${g} ${b}) on base ${hue}/${sat}`;
              for (const [name, ratio] of Object.entries(
                cardOver([r, g, b], hue, sat),
              )) {
                if (!worst[name] || ratio < worst[name].ratio)
                  worst[name] = { ratio, at };
              }
            }
    for (const [name, { ratio, at }] of Object.entries(worst)) {
      expect(ratio, `${name} at ${at}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("the HUD card reads raw tokens, not Tailwind's utilities", () => {
  const strings = {
    "the card": HUD_CARD_CLASS,
    "the body ink": HUD_INK_CLASS,
    "the quiet ink": HUD_DIM_INK_CLASS,
  };

  for (const [name, value] of Object.entries(strings)) {
    it(`keeps ${name} off the root-resolved colour utilities`, () => {
      expect(value).not.toMatch(
        /(?:^|[\s:])(?:bg|text|from|to)-(?:background|foreground|accent|muted|card|popover)(?:\/|\s|$)/,
      );
    });
  }

  it("keeps the accent inks off the Tailwind palette", () => {
    // `text-cyan-300` and friends are a shade somebody picked by eye, and the
    // point of an `hsl()` literal is that this file can read it back and
    // re-measure it. A palette class it cannot.
    for (const value of Object.values(HUD_ACCENT_INK)) {
      expect(value).not.toMatch(/text-[a-z]+-\d{2,3}/);
    }
  });
});

/**
 * The accent inks over the band rather than over the card (#1801).
 *
 * A label that sits straight on the map, as the warpath's run name once did,
 * takes {@link MAP_BAND_CLASS}, so what is behind its ink is 78% of
 * `--background` rather than 78% of `--card`.
 *
 * Those are different surfaces, so the card's measurement does not carry over on
 * its own. It happens to be the safe direction, the dark `--background` being
 * darker than the dark `--card`, but "it happens to be" is exactly the kind of
 * thing that stops being true when picoframe retunes a ramp.
 */
describe("the accent inks clear AA on the band too", () => {
  const STEPS = [0, 0.25, 0.5, 0.75, 1];

  it("holds over every colour the map can be", () => {
    const worst: Record<string, { ratio: number; at: string }> = {};
    for (const r of STEPS)
      for (const g of STEPS)
        for (const b of STEPS)
          for (const hue of BASE_HUES)
            for (const sat of BASE_SATS) {
              const band = over(
                [r, g, b],
                DARK_BAND.surface(hue, sat),
                bandAlpha,
              );
              const at = `rgb(${r} ${g} ${b}) on base ${hue}/${sat}`;
              for (const [name, value] of Object.entries(HUD_ACCENT_INK)) {
                const ratio = contrast(accentInk(value), band);
                if (!worst[name] || ratio < worst[name].ratio)
                  worst[name] = { ratio, at };
              }
            }
    for (const [name, { ratio, at }] of Object.entries(worst)) {
      expect(ratio, `${name} at ${at}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

/**
 * The player's accent as an icon on the HUD card (#1847).
 *
 * Three icons were `text-primary`: the crossed swords on the battle and encounter
 * headings, and the filled bookmark that says a fight is already saved. `--primary`
 * is whatever accent the player picked, a mid-lightness colour on every accent but
 * the default, and the card lets 22% of the canvas through. Over a bright node the
 * worst accent (violet) measured 1.04:1. WCAG asks 3:1 of an icon that carries
 * meaning as a picture.
 *
 * The icons now take `--hud-primary`, which `.hud-card` in `src/index.css` sets to
 * the accent with its lightness raised until it clears 3:1 and no further. This
 * block reads those rules back out of the stylesheet and measures them against the
 * accents in picoframe's own `theme.css` and Coilbox's `theme/colours.css`, so a new or retuned accent with no rule
 * fails here. An accent with no rule is measured as `--primary` itself, which is
 * what it ships as.
 *
 * Dark ramp only, for the reason every sweep in this file gives. The two cycling
 * accents are swept over every whole degree of hue.
 */
describe("the accent as an icon on the HUD card clears 3:1 over anything the canvas can paint", () => {
  const ICON_BAR = 3;
  const STEPS = [0, 0.25, 0.5, 0.75, 1];

  const read = (path: string) =>
    readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
  const themeCss =
    read("../../../../node_modules/@picoframe/frame/src/theme.css") +
    read("../../../theme/colours.css");
  const indexCss = read("../../../index.css");

  /** `H S% L%` with an optional `var(--pf-accent-hue)` for the hue. */
  const TRIPLE =
    "(var\\(--pf-accent-hue\\)|[0-9.]+)\\s+([0-9.]+)%\\s+([0-9.]+)%";

  type Triple = { hue: number | "cycle"; sat: number; light: number };

  function triple(found: RegExpExecArray, at: number): Triple {
    return {
      hue: found[at].startsWith("var") ? "cycle" : Number(found[at]),
      sat: Number(found[at + 1]),
      light: Number(found[at + 2]),
    };
  }

  /**
   * Every accent's `--primary` on the dark ramp, out of picoframe's `theme.css`.
   * The dark block wins when an accent has one, and the plain block is what the
   * cycling rainbow ships in both ramps.
   */
  function shippedPrimaries(): Record<string, Triple> {
    const dark: Record<string, Triple> = {};
    const plain: Record<string, Triple> = {};
    for (const block of themeCss.matchAll(
      /(\.dark)?\[data-accent="([a-z]+)"\](:not\(\.dark\))?\s*\{([^}]*)\}/g,
    )) {
      const [, isDark, name, isLight, body] = block;
      if (isLight) continue;
      const found = new RegExp(`--primary:\\s*${TRIPLE};`).exec(body);
      if (found) (isDark ? dark : plain)[name] = triple(found, 1);
    }
    return { ...plain, ...dark };
  }

  /** The rule `.hud-card` ships for one accent, or nothing if it has none. */
  function shippedRule(name: string): Triple | undefined {
    const found = new RegExp(
      `\\[data-accent="${name}"\\]\\s+\\.hud-card\\s*\\{\\s*--hud-primary:\\s*hsl\\(${TRIPLE}\\);`,
    ).exec(indexCss);
    return found ? triple(found, 1) : undefined;
  }

  /** Every card the canvas and a base preset can make, as a luminance. */
  const cardLuminances: number[] = [];
  for (const r of STEPS)
    for (const g of STEPS)
      for (const b of STEPS)
        for (const hue of BASE_HUES)
          for (const sat of BASE_SATS) {
            cardLuminances.push(
              luminance(
                over([r, g, b], DARK_CARD.surface(hue, sat), cardAlpha),
              ),
            );
          }

  function worstOver(ink: Rgb): number {
    const inkLuminance = luminance(ink);
    let worst = Number.POSITIVE_INFINITY;
    for (const card of cardLuminances) {
      worst = Math.min(worst, contrastOfLuminances(inkLuminance, card));
    }
    return worst;
  }

  /** The colour an accent paints an icon as, at each hue it can have. */
  function worstFor(primary: Triple): number {
    const hues =
      primary.hue === "cycle"
        ? Array.from({ length: 360 }, (_, i) => i)
        : [primary.hue];
    return Math.min(
      ...hues.map((h) =>
        worstOver(hsl(h, primary.sat / 100, primary.light / 100)),
      ),
    );
  }

  const primaries = shippedPrimaries();

  it("finds the accents picoframe and Coilbox ship", () => {
    // A parser that matched nothing would pass every loop below.
    expect(Object.keys(primaries).sort()).toEqual(
      [
        "amber",
        "blue",
        "cyan",
        "green",
        "indigo",
        "neoncyan",
        "neonpeach",
        "neonpurple",
        "opal",
        "orange",
        "phosphor",
        "pink",
        "purple",
        "rainbow",
        "red",
        "rose",
        "sky",
        "teal",
        "violet",
        "yellow",
      ].sort(),
    );
  });

  for (const [name, original] of Object.entries(primaries)) {
    it(`clears ${ICON_BAR}:1 on the ${name} accent`, () => {
      const rule = shippedRule(name);
      const painted = rule ?? original;
      if (rule) {
        // The player's colour, brightened and nothing else.
        expect(rule.hue, `${name} hue`).toEqual(original.hue);
        expect(rule.sat, `${name} saturation`).toBe(original.sat);
        expect(rule.light, `${name} lightness`).toBeGreaterThan(original.light);
      }
      expect(worstFor(painted), `${name}`).toBeGreaterThanOrEqual(ICON_BAR);
    });
  }

  it("clears 3:1 with no accent set", () => {
    const found = new RegExp(
      `\\.dark\\s*\\{[^}]*--primary:\\s*${TRIPLE};`,
    ).exec(themeCss);
    if (!found) throw new Error("no .dark --primary in theme.css");
    expect(worstFor(triple(found, 1))).toBeGreaterThanOrEqual(ICON_BAR);
  });

  it("defaults the token to the unmodified accent, in every card", () => {
    expect(indexCss).toMatch(
      /\.hud-card\s*\{[^}]*--hud-primary:\s*hsl\(var\(--primary\)\);/,
    );
  });

  it("names a rule only for an accent that exists", () => {
    // A rule for an accent picoframe dropped or renamed bounds nothing.
    const named = [
      ...indexCss.matchAll(/\[data-accent="([a-z]+)"\]\s+\.hud-card/g),
    ].map((m) => m[1]);
    for (const name of named) expect(primaries, name).toHaveProperty(name);
  });

  const SITES = {
    "the battle overlay heading": "./BattleOverlay.tsx",
    "the encounter overlay heading":
      "../../../runlite/pages/components/EncounterOverlay.tsx",
    "the saved bookmark":
      "../../../play/pages/components/SaveAsPresetButton.tsx",
  };

  for (const [name, file] of Object.entries(SITES)) {
    it(`paints ${name} with the bounded accent, not text-primary`, () => {
      const source = read(file)
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|\s)\/\/.*$/gm, "$1");
      expect(source).not.toMatch(/(?<![\w-])text-primary(?![\w-])/);
      expect(source).toContain(
        file.includes("SaveAsPresetButton")
          ? HUD_PRIMARY_INK_CLASS
          : "HUD_PRIMARY_INK_CLASS",
      );
    });
  }

  it("reads the token it measured", () => {
    expect(HUD_PRIMARY_INK_CLASS).toBe("text-[color:var(--hud-primary)]");
  });
});

/**
 * The Tailwind palette classes the HUD still writes at a call site (#1801).
 *
 * #1785 moved the shared accents to a measured ink. #1801 was the
 * same defect at the call sites, roughly two dozen 300/400 shades, and most of
 * what made it a defect was the light ramp: `text-cyan-300` on a white card is
 * 1.0:1. #1810 then made both maps hold the dark ramp whatever theme the player
 * picked, so the light half of that stopped being reachable and the question
 * became narrower. Which of these fail against a dark backdrop?
 *
 * Twelve did and are now measured inks. What is left is the list below, which
 * passed, and this is what stops it drifting back. A shade is one keystroke from
 * its neighbour and `text-emerald-400` clears its bar by 0.8, so a later edit
 * that reaches for a 500 has no way of knowing it just broke this.
 *
 * The bar per row is what WCAG asks of that thing, not one figure applied to
 * everything. 4.5:1 for small text, 3:1 for text at 24px bold, and 3:1 for an
 * `aria-hidden` icon or a bar that repeats a figure printed beside it. That last
 * one is decoration and carries no WCAG requirement at all, but decoration
 * nobody can see is not decoration, and 3:1 is the nearest honest bar.
 *
 * Only the dark ramp is swept, as everywhere else in this file. These are one
 * value used in both ramps, and the light one cannot be reached on either route,
 * so a light measurement here would be measuring a screen nobody sees. If the
 * forcing ever goes, most of these rows fail on the light ramp.
 */

/** The `oklch()` values Tailwind's palette ships, as sRGB. */
function tailwindPalette(): Record<string, Rgb> {
  const css = readFileSync(
    fileURLToPath(
      new URL(
        "../../../../node_modules/tailwindcss/theme.css",
        import.meta.url,
      ),
    ),
    "utf8",
  );
  const out: Record<string, Rgb> = {};
  for (const [, name, l, c, h] of css.matchAll(
    /--color-([a-z]+-\d{2,3}):\s*oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)\)/g,
  )) {
    out[name] = oklch(Number(l) / 100, Number(c), Number(h));
  }
  return out;
}

/**
 * One OKLCh colour as sRGB.
 *
 * Out-of-gamut channels are clipped, where a browser reduces chroma instead. A
 * third of Tailwind's palette is outside sRGB, so the two do differ, but the
 * gap was under 0.02 on every ratio below when this was checked against Chrome's
 * own painted pixels, and the tightest row here clears its bar by 0.7.
 */
function oklch(l: number, c: number, hDeg: number): Rgb {
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const cube = [
    (l + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    (l - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    (l - 0.0894841775 * a - 1.291485548 * b) ** 3,
  ];
  const linear = [
    [4.0767416621, -3.3077115913, 0.2309699292],
    [-1.2684380046, 2.6097574011, -0.3413193965],
    [-0.0041960863, -0.7034186147, 1.707614701],
  ].map((row) => row.reduce((sum, k, i) => sum + k * cube[i], 0));
  return linear.map((v) => {
    const clipped = Math.min(1, Math.max(0, v));
    return clipped <= 0.0031308
      ? 12.92 * clipped
      : 1.055 * clipped ** (1 / 2.4) - 0.055;
  }) as Rgb;
}

/** Where a palette class sits, and what WCAG asks of it there. */
type PaletteSite = {
  /** A file in `src/conquest/pages` or `src/runlite/pages`, from this one. */
  file: string;
  /** The class exactly as the file writes it. */
  className: string;
  /** `card` for a `BracketFrame`, `band` for a {@link MAP_BAND_CLASS} label. */
  on: "card" | "band";
  /** 4.5 for small text, 3 for large text, an icon or a bar. */
  bar: number;
  /** What it colours, for the failure message. */
  what: string;
};

const PALETTE_SITES: PaletteSite[] = [
  {
    file: "../GalaxyPage.tsx",
    className: "text-amber-200",
    on: "card",
    bar: 4.5,
    what: "the incursion warning button",
  },
  {
    file: "../GalaxyPage.tsx",
    className: "hover:text-amber-100",
    on: "card",
    bar: 4.5,
    what: "the incursion warning button, hovered",
  },
  {
    file: "../GalaxyPage.tsx",
    className: "bg-amber-400",
    on: "card",
    bar: 3,
    what: "a lit difficulty pip",
  },
  {
    file: "../GalaxyPage.tsx",
    className: "border-cyan-400",
    on: "card",
    bar: 3,
    what: "the chosen faction's outline, which is what says it is chosen",
  },
  {
    file: "../GalaxyPage.tsx",
    className: "text-emerald-400",
    on: "card",
    bar: 3,
    what: "the Galaxy conquered heading",
  },
  {
    file: "./BattleOverlay.tsx",
    className: "text-amber-400",
    on: "card",
    bar: 3,
    what: "the shield icon on the Defend heading",
  },
  {
    file: "./BattleOverlay.tsx",
    className: "text-emerald-400",
    on: "card",
    bar: 3,
    what: "the Victory heading",
  },
  {
    file: "./BattleOverlay.tsx",
    className: "text-emerald-300",
    on: "card",
    bar: 4.5,
    what: "the galaxy-is-yours line",
  },
  {
    file: "./BattleOverlay.tsx",
    className: "text-amber-300",
    on: "card",
    bar: 4.5,
    what: "the enemy-incursion line",
  },
  {
    file: "../../../runlite/pages/components/RunEndScreen.tsx",
    className: "text-yellow-300",
    on: "card",
    bar: 3,
    what: "the trophy on the end screen",
  },
  {
    file: "../../../runlite/pages/components/RunEndScreen.tsx",
    className: "text-emerald-400",
    on: "card",
    bar: 3,
    what: "the Warpath complete heading",
  },
  {
    file: "../../../runlite/pages/components/RunHud.tsx",
    className: "bg-cyan-400",
    on: "card",
    bar: 3,
    what: "the hull bar, stable",
  },
  {
    file: "../../../runlite/pages/components/RunHud.tsx",
    className: "bg-amber-400",
    on: "card",
    bar: 3,
    what: "the hull bar strained, and a crossed sector pip",
  },
  {
    file: "../../../runlite/pages/components/RunHud.tsx",
    className: "bg-red-300",
    on: "card",
    bar: 3,
    what: "the hull bar, critical",
  },
  {
    file: "../../../runlite/pages/components/RunHud.tsx",
    className: "text-red-300",
    on: "card",
    bar: 3,
    what: "the hull icon",
  },
  {
    file: "../../../runlite/pages/components/RunHud.tsx",
    className: "text-yellow-300",
    on: "card",
    bar: 4.5,
    what: "the Salvage label",
  },
  {
    file: "../../../runlite/pages/components/RunHud.tsx",
    className: "text-emerald-300",
    on: "card",
    bar: 4.5,
    what: "the depots caption",
  },
  {
    file: "../../../runlite/pages/components/RunHud.tsx",
    className: "text-amber-400",
    on: "card",
    bar: 3,
    what: "the depth icon",
  },
  {
    file: "../../../runlite/pages/components/RunHud.tsx",
    className: "bg-amber-300",
    on: "card",
    bar: 3,
    what: "the sector pip you are on",
  },
  {
    file: "../../../runlite/pages/components/RunHud.tsx",
    className: "text-yellow-300",
    on: "card",
    bar: 3,
    what: "the salvage icon",
  },
  {
    file: "../../../runlite/pages/components/NodeOverlays.tsx",
    className: "text-yellow-300",
    on: "card",
    bar: 3,
    what: "the salvage cache icon",
  },
  {
    file: "../../../runlite/pages/components/NodeOverlays.tsx",
    className: "text-emerald-400",
    on: "card",
    bar: 3,
    what: "the depot icon",
  },
  {
    file: "../../../runlite/pages/components/EncounterOverlay.tsx",
    className: "text-emerald-400",
    on: "card",
    bar: 3,
    what: "the Victory heading",
  },
];

describe("the palette classes the HUD still writes by hand", () => {
  const palette = tailwindPalette();
  const STEPS = [0, 0.25, 0.5, 0.75, 1];

  for (const site of PALETTE_SITES) {
    const source = readFileSync(
      fileURLToPath(new URL(site.file, import.meta.url)),
      "utf8",
    );
    const name = `${site.className} on ${site.file.split("/").pop()}`;

    it(`still colours ${site.what} with ${name}`, () => {
      // A row that stops matching its file is measuring a colour nobody
      // paints, which is worse than not measuring it.
      expect(source).toContain(site.className);
    });

    it(`clears ${site.bar}:1 with ${name}`, () => {
      const shade = /(?:^|:)(?:text|bg|border)-([a-z]+-\d{2,3})/.exec(
        site.className,
      );
      if (!shade) throw new Error(`no palette shade in ${site.className}`);
      const ink = palette[shade[1]];
      if (!ink) throw new Error(`${shade[1]} is not in Tailwind's palette`);
      const alpha = /\/(\d+)$/.exec(site.className);
      const inkAlpha = alpha ? Number(alpha[1]) / 100 : 1;

      let worst = { ratio: Number.POSITIVE_INFINITY, at: "" };
      for (const r of STEPS)
        for (const g of STEPS)
          for (const b of STEPS)
            for (const hue of BASE_HUES)
              for (const sat of BASE_SATS) {
                const surface =
                  site.on === "card"
                    ? over([r, g, b], DARK_CARD.surface(hue, sat), cardAlpha)
                    : over([r, g, b], DARK_BAND.surface(hue, sat), bandAlpha);
                const ratio = contrast(over(surface, ink, inkAlpha), surface);
                if (ratio < worst.ratio)
                  worst = {
                    ratio,
                    at: `rgb(${r} ${g} ${b}) on base ${hue}/${sat}`,
                  };
              }
      expect(worst.ratio, `${site.what} at ${worst.at}`).toBeGreaterThanOrEqual(
        site.bar,
      );
    });
  }
});

/**
 * What makes every measurement above a dark-only one (#1811).
 *
 * The accent inks used to carry a light value beside the dark one. Both maps hold
 * the dark ramp now (#1810), so the light half was a colour nobody could reach,
 * and the next accent would have had to invent one to match its siblings. They
 * are single values again.
 *
 * That is only safe while this chrome stays on those two routes. A HUD card on an
 * ordinary page would paint a near-white teal on white, and nothing else in this
 * file would notice, because the sweeps no longer look at the light ramp. So the
 * list is the check. A new importer either renders inside one of the two roots
 * and gets added here, or the inks need their light values back.
 */
describe("no importer outside the two dark routes", () => {
  const SRC = fileURLToPath(new URL("../../..", import.meta.url));

  /** The two pages the forced-dark routes mount. */
  const ROOTS = ["conquest/pages/GalaxyPage.tsx", "runlite/pages/RunPage.tsx"];

  /** The rest, each rendered inside one of those two. */
  const INSIDE_A_ROOT = [
    "conquest/galaxy3d/MapLoading.tsx",
    "conquest/pages/components/BackToMapButton.tsx",
    "conquest/pages/components/BattleOverlay.tsx",
    "conquest/pages/components/BattleOverlayParts.tsx",
    "conquest/pages/components/RunSetup.tsx",
    "runlite/pages/components/ArsenalOverlay.tsx",
    "runlite/pages/components/EncounterOverlay.tsx",
    "runlite/pages/components/NodeOverlays.tsx",
    "runlite/pages/components/RunContentNotice.tsx",
    "runlite/pages/components/RunEndScreen.tsx",
    "runlite/pages/components/RunHud.tsx",
  ];

  /**
   * Pages that follow the player's theme. They may take the card, whose inks
   * come from the theme and are measured on the light ramp below, and nothing
   * else from this file.
   */
  const CARD_ONLY = ["campaign/pages/CampaignDetailPage.tsx"];

  it("lets a themed page take the card and nothing else", () => {
    for (const file of CARD_ONLY) {
      const source = readFileSync(`${SRC}/${file}`, "utf8");
      expect(source).toMatch(
        /import \{ HUD_CARD_CLASS \} from "[^"]*hudChrome";/,
      );
      expect(source.match(/from "[^"]*hudChrome"/g)).toHaveLength(1);
    }
  });

  it("clears AA with the card's inks on the light ramp", () => {
    // `--card` is white and `--card-foreground` is 12% lightness at a
    // saturation of `--base-sat-text` tens, which the base presets set to 1 or
    // 2. Both from `@picoframe/frame/src/theme.css`. Black is the worst canvas
    // under them.
    for (const hue of BASE_HUES)
      for (const sat of [0.1, 0.2]) {
        const card = over([0, 0, 0], [1, 1, 1], cardAlpha);
        const ink = hsl(hue, sat, 0.12);
        for (const alpha of [1, scopedMutedAlpha()]) {
          expect(
            contrast(over(card, ink, alpha), card),
            `ink at ${alpha} on base ${hue}/${sat}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
  });

  it("is imported only by files on the conquest or warpath map", () => {
    const importers: string[] = [];
    for (const entry of readdirSync(SRC, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (!entry.isFile() || !/\.tsx?$/.test(entry.name)) continue;
      if (entry.name.startsWith("hudChrome.")) continue;
      const full = `${entry.parentPath}/${entry.name}`;
      if (!/from "[^"]*hudChrome"/.test(readFileSync(full, "utf8"))) continue;
      importers.push(full.slice(SRC.length).replace(/^\/+/, ""));
    }
    expect(
      importers.sort(),
      "The HUD accent inks are dark-ramp values with no light half (#1811), so " +
        "this chrome only works on a route that forces the dark ramp. Add the " +
        "file here if it is on one, or give the inks their light values back.",
    ).toEqual([...ROOTS, ...INSIDE_A_ROOT, ...CARD_ONLY].sort());
  });

  it("still forces the dark ramp on both routes", () => {
    // Every file above inherits it from the route that mounts its page. This is
    // the pair that turns it on, and losing it is what would make the sweeps
    // above measure the wrong screen.
    //
    // The declaration used to be a `useForcedDark` call in each page, so this
    // read the two page files. picoframe 0.7.0 forces an appearance from the
    // route instead (#1823), so the route objects are what it reads now, and
    // they say so about the two map routes and nothing else.
    const forced = [...conquestPlugin.routes, ...runlitePlugin.routes]
      .filter((route) => route.appearance === "dark")
      .map((route) => route.path);
    expect(forced.sort()).toEqual([
      "operations/conquest/:id",
      "operations/warpath/:runId",
    ]);
  });
});

describe("the faction colour a galaxy document names", () => {
  // `parseFaction` accepts any string for `Faction.color`, and a galaxy can
  // arrive from an imported challenge code, so the frame decides for itself what
  // it is willing to paint.
  it("paints a hex literal", () => {
    expect(bracketColor("#ff8800")).toBe("#ff8800");
    expect(bracketColor("#F80")).toBe("#F80");
    expect(bracketColor("  #ff8800  ")).toBe("#ff8800");
  });

  it("ignores anything that is not one", () => {
    for (const hostile of [
      undefined,
      "",
      "   ",
      "red",
      "currentColor",
      "transparent",
      "inherit",
      "rgb(255 0 0)",
      "var(--destructive)",
      "#ff88",
      "#ff88000",
      "#gggggg",
      "red; background-image: url(https://example.invalid/x.png)",
      "url(https://example.invalid/x.png)",
      "attr(data-x)",
      "#ff8800 !important",
    ]) {
      expect(bracketColor(hostile), String(hostile)).toBeUndefined();
    }
  });
});
