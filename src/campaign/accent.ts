import type { CSSProperties } from "react";
import {
  contrastRatio,
  hexToHsl,
  hslToHex,
  readableTeamTextColor,
} from "../lib/teamColor";

/** A campaign's `accent` is an `H S% L%` triple, as the theme tokens are. */
function parseAccent(accent: string | undefined) {
  const found = accent
    ?.trim()
    .match(/^(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%$/);
  if (!found) return null;
  const [h, s, l] = found.slice(1).map(Number);
  return {
    triple: found[0],
    hex: hslToHex(h % 360, Math.min(s, 100) / 100, Math.min(l, 100) / 100),
  };
}

/** The accent as `#rrggbb`, or null when it is missing or malformed. */
export function accentHex(accent: string | undefined): string | null {
  return parseAccent(accent)?.hex ?? null;
}

/** `#rrggbb` as an `accent` triple. One decimal place is enough for
 *  `accentHex` to give the same hex back. */
export function accentFromHex(hex: string): string {
  const [h, s, l] = hexToHsl(hex);
  const round = (n: number) => Math.round(n * 10) / 10;
  return `${round(h)} ${round(s * 100)}% ${round(l * 100)}%`;
}

const BLACK = { triple: "0 0% 0%", hex: "#000000" };
const WHITE = { triple: "0 0% 100%", hex: "#ffffff" };

/**
 * Spread onto a page to recolour its primary buttons, links and highlights with
 * the campaign's accent. A missing or malformed accent gives nothing, so the
 * page keeps the player's theme.
 */
export function accentProps(accent: string | undefined): {
  style?: CSSProperties;
  "data-campaign-accent"?: true;
} {
  const parsed = parseAccent(accent);
  if (!parsed) return {};
  const { triple, hex } = parsed;
  // Black or white, whichever contrasts more. The better one is never under
  // 4.5:1, whatever the accent.
  const onAccent =
    contrastRatio(hex, BLACK.hex) >= contrastRatio(hex, WHITE.hex)
      ? BLACK
      : WHITE;
  return {
    "data-campaign-accent": true,
    style: {
      "--primary": triple,
      "--primary-foreground": onAccent.triple,
      // Tailwind works these out once at `:root`, so the tokens above do not
      // reach `bg-primary` or `text-primary` without them.
      "--color-primary": `hsl(${triple})`,
      "--color-primary-foreground": `hsl(${onAccent.triple})`,
      // `text-primary-ink`: the accent as text on the page, which `index.css`
      // picks by scheme.
      "--primary-ink-light": readableTeamTextColor(hex, "light", "anyCard"),
      "--primary-ink-dark": readableTeamTextColor(hex, "dark", "anyCard"),
    } as CSSProperties,
  };
}
