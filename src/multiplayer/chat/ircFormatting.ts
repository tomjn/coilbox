/**
 * IRC formatting codes in chat text (issue #285). Colours (`\x03`) and reset
 * (`\x0f`) are drawn. Every other code, bold and underline among them, is
 * removed so no control character shows.
 */

import { contrastRatio, readableTeamTextColor } from "../../lib/teamColor";

/** mIRC's colours 0 to 15, by number. */
const PALETTE = [
  "#ffffff",
  "#000000",
  "#00007f",
  "#009300",
  "#ff0000",
  "#7f0000",
  "#9c009c",
  "#fc7f00",
  "#ffff00",
  "#00fc00",
  "#009393",
  "#00ffff",
  "#0000fc",
  "#ff00ff",
  "#7f7f7f",
  "#d2d2d2",
];

/** A stretch of text in one colour. `fg` and `bg` are mIRC numbers, 0 to 15. */
export interface IrcRun {
  text: string;
  fg?: number;
  bg?: number;
}

/**
 * A colour code with its numbers, a hex colour code with its digits, or any
 * other single formatting code. Only the colour code captures anything.
 */
const CODE =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are the codes
  /(\x03)(?:(\d{1,2})(?:,(\d{1,2}))?)?|\x04(?:[0-9a-fA-F]{6}(?:,[0-9a-fA-F]{6})?)?|[\x02\x0f\x11\x16\x1d\x1e\x1f]/g;

/** A number past the palette, 99 included, means the default colour. */
function paletteNumber(digits: string): number | undefined {
  const n = Number(digits);
  return n < PALETTE.length ? n : undefined;
}

/**
 * Split a message where its colour changes. A code that changes no colour is
 * dropped without splitting, so it cannot break a link or a `**bold**` in two.
 */
export function ircRuns(message: string): IrcRun[] {
  const runs: IrcRun[] = [];
  let fg: number | undefined;
  let bg: number | undefined;
  const add = (text: string) => {
    if (!text) return;
    const last = runs.at(-1);
    if (last && last.fg === fg && last.bg === bg) {
      last.text += text;
      return;
    }
    runs.push({
      text,
      ...(fg === undefined ? {} : { fg }),
      ...(bg === undefined ? {} : { bg }),
    });
  };
  let from = 0;
  for (const m of message.matchAll(CODE)) {
    add(message.slice(from, m.index));
    from = m.index + m[0].length;
    const [code, colour, front, back] = m;
    if (colour && front !== undefined) {
      fg = paletteNumber(front);
      // A code naming only a foreground leaves the background as it was.
      if (back !== undefined) bg = paletteNumber(back);
    } else if (colour || code === "\x0f") {
      fg = undefined;
      bg = undefined;
    }
  }
  add(message.slice(from));
  return runs;
}

/** The message's words alone, for matching and for places that draw no colour. */
export function stripIrcFormatting(message: string): string {
  return message.replace(CODE, "");
}

/**
 * The CSS colours for a run, at 4.5:1 or better. A sender picks colours with no
 * idea of our theme, so:
 *
 * - With no background, the colour is darkened or lightened until it reads on
 *   the page background, which the caller puts behind it. The bubble's own
 *   colour cannot be measured against, since your own messages use the primary
 *   colour.
 * - With a background, both are fixed. A foreground that does not read on it is
 *   swapped for black or white, whichever reads better.
 */
export function ircColourStyle(
  fg: number | undefined,
  bg: number | undefined,
  theme: "dark" | "light",
): { color: string; backgroundColor?: string } {
  const front = fg === undefined ? undefined : PALETTE[fg];
  if (bg === undefined) {
    return {
      color: readableTeamTextColor(front ?? PALETTE[14], theme, "anyCard"),
    };
  }
  const back = PALETTE[bg];
  const blackOrWhite =
    contrastRatio(PALETTE[0], back) > contrastRatio(PALETTE[1], back)
      ? PALETTE[0]
      : PALETTE[1];
  return {
    color: front && contrastRatio(front, back) >= 4.5 ? front : blackOrWhite,
    backgroundColor: back,
  };
}
