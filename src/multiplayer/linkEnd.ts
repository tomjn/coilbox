const OPENER_OF: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

/**
 * How much of `url`, a run of text up to the next space, is the link. The
 * punctuation after it belongs to the sentence around it. So does a closing
 * bracket that nothing in the link opened, as in `(https://a.com/x)`, but
 * `https://a.com/x_(y)` keeps its own.
 *
 * `closesMarker` is asked about a run of `*`, `_` or `~` at the end, for text
 * where that can be the end of bold or italics.
 */
export function linkEnd(
  url: string,
  closesMarker: (run: string) => boolean = () => false,
): number {
  const count: Record<string, number> = {};
  for (const c of url) count[c] = (count[c] ?? 0) + 1;

  let end = url.length;
  while (end > 0) {
    const last = url[end - 1];
    const opener = OPENER_OF[last];
    if (opener) {
      if (count[last] <= (count[opener] ?? 0)) break;
      count[last]--;
      end--;
    } else if (".,!?;:'\"".includes(last)) {
      end--;
    } else if ("*_~".includes(last)) {
      let start = end - 1;
      while (url[start - 1] === last) start--;
      if (!closesMarker(url.slice(start, end))) break;
      end = start;
    } else {
      break;
    }
  }
  return end;
}
