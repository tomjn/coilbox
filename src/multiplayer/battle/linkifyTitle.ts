import { linkEnd } from "../linkEnd";

/**
 * Splits a battle title into plain text and `http`/`https` links (issue
 * #3195). Hosts often paste a download or rules link straight into the
 * title, e.g. `MC:L Testing (https://tinyurl.com/MCLpackage)`, and a player
 * currently has to copy it out by hand.
 *
 * Only `http:` and `https:` are recognised. A title is untrusted, user
 * supplied text, so a scheme like `javascript:` must never become a link.
 */

export interface TitlePart {
  text: string;
  /** The URL to open, or `undefined` for a plain text run. */
  url?: string;
}

/** A link stops at a character that is not shown, as in chat. */
const URL_RE = /https?:\/\/[^\s<>"'\p{Cc}\p{Cf}]+/giu;

/** Split `text` into an alternating run of plain text and linkable URLs. */
export function linkifyTitle(text: string): TitlePart[] {
  const parts: TitlePart[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(URL_RE)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      parts.push({ text: text.slice(lastIndex, index) });
    }
    const end = linkEnd(match[0]);
    const url = match[0].slice(0, end);
    const trailing = match[0].slice(end);
    if (url) {
      parts.push({ text: url, url });
    }
    if (trailing) {
      parts.push({ text: trailing });
    }
    lastIndex = index + match[0].length;
  }
  if (lastIndex < text.length) {
    parts.push({ text: text.slice(lastIndex) });
  }
  return parts;
}
