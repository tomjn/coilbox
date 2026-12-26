import { linkEnd } from "../linkEnd";
import { ircRuns } from "./ircFormatting";

export type Inline =
  | { type: "text"; value: string }
  | { type: "colour"; fg?: number; bg?: number; children: Inline[] }
  | { type: "code"; value: string }
  | { type: "codeblock"; value: string; lang?: string }
  | { type: "command"; value: string }
  | { type: "url"; value: string }
  | { type: "bold"; children: Inline[] }
  | { type: "italic"; children: Inline[] }
  | { type: "strike"; children: Inline[] }
  | { type: "quote"; children: Inline[] }
  | { type: "list"; items: Inline[][] }
  | { type: "mention"; value: string };

/**
 * Parse a chat message into inline formatting tokens. Pure and React-free so it
 * can be unit-tested directly. Rule order: IRC colour runs, then within each a
 * leading command, fenced code, quotes and lists, inline code, URLs and
 * emphasis. Anything unmatched falls through as literal text. Markup does not
 * reach across a change of colour.
 */
export function parseMessage(text: string): Inline[] {
  const runs = ircRuns(text);
  return runs.flatMap(({ text, fg, bg }, i): Inline[] => {
    const midLine = i > 0 && !runs[i - 1].text.endsWith("\n");
    const nodes = i === 0 ? parseCommand(text) : parseFences(text, midLine);
    if (fg === undefined && bg === undefined) return nodes;
    return [{ type: "colour", fg, bg, children: nodes }];
  });
}

/** An autohost command opening the message. */
function parseCommand(text: string): Inline[] {
  const cmd = /^!\w+/.exec(text);
  if (cmd) {
    return [
      { type: "command", value: cmd[0] },
      ...parseFences(text.slice(cmd[0].length)),
    ];
  }
  return parseFences(text);
}

const FENCE = "```";

/**
 * Fenced code blocks. Must run before everything else: the inline-code pass
 * would otherwise match from a fence's third backtick and emit a bogus code span
 * bracketed by stray literal backticks.
 *
 * A fence ends at the next one, so consecutive fences don't swallow the prose between them. An
 * unterminated fence matches nothing and falls through as literal text, the same
 * as an unclosed inline backtick does. A fence inside a `>` quote is not a case
 * we handle: the quote pass runs below this one and never sees the fence.
 */
function parseFences(text: string, midLine = false): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (;;) {
    const open = text.indexOf(FENCE, last);
    if (open === -1) break;
    const close = text.indexOf(FENCE, open + FENCE.length);
    if (close === -1) break;
    if (open > last) {
      out.push(...parseBlocks(text.slice(last, open), midLine && last === 0));
    }
    const inside = text.slice(open + FENCE.length, close);
    const lang = /^\w*/.exec(inside)?.[0] ?? "";
    out.push({
      type: "codeblock",
      // The newline before the closing fence is the fence's, not the code's -
      // keeping it would render a trailing blank line inside the block.
      value: inside.slice(lang.length).replace(/^\n/, "").replace(/\n$/, ""),
      ...(lang ? { lang } : {}),
    });
    last = close + FENCE.length;
  }
  if (last < text.length) {
    out.push(...parseBlocks(text.slice(last), midLine && last === 0));
  }
  return out;
}

/** A quoted line. The space after the marker is optional. */
const QUOTE = /^\s*>\s?/;

/**
 * A bullet: `-`, `+` or `*`, as Markdown has it. The space after the marker is
 * required, so a negative number (`-5`) isn't a bullet and - the reason `*` can
 * be a marker at all - neither is `*italic*`. Leading indent is allowed, so
 * ` - item` is one.
 *
 * A run of bullet lines is one list whatever markers it mixes. Markdown would
 * start a new list at each change of marker; nobody types a deliberate `-` then
 * `+` in chat meaning two lists.
 */
const BULLET = /^\s*[-+*]\s+/;

type LineKind = "quote" | "bullet" | "text";

function classify(line: string): LineKind {
  // Quote first: `> - x` is a quote of a dash, not a list inside a quote. Lists
  // don't nest in quotes here, the same way fences don't.
  if (QUOTE.test(line)) return "quote";
  if (BULLET.test(line)) return "bullet";
  return "text";
}

/**
 * A `- ` line with no bullet above or below it is a dash, not a list: people
 * start a line with one all the time ("- yeah, that"). Two in a row is
 * deliberate enough to render as a list.
 */
function demoteLoneBullets(kinds: LineKind[]): void {
  for (const [i, kind] of kinds.entries()) {
    if (kind !== "bullet") continue;
    // Safe against a neighbour this loop already demoted: that could only have
    // happened if this line weren't a bullet.
    if (kinds[i - 1] !== "bullet" && kinds[i + 1] !== "bullet") {
      kinds[i] = "text";
    }
  }
}

/**
 * Block-level pass for `>` quotes and `-` lists. Consecutive lines of a kind
 * fold into one token; runs of ordinary lines are handed to inline parsing
 * untouched. When no line is either we short-circuit so plain messages keep
 * their exact tokens. `midLine` says the first line continues one already begun,
 * so it cannot open a quote or a list.
 */
function parseBlocks(text: string, midLine: boolean): Inline[] {
  const lines = text.split("\n");
  const kinds = lines.map(classify);
  if (midLine) kinds[0] = "text";
  demoteLoneBullets(kinds);
  if (kinds.every((k) => k === "text")) return parseInline(text);

  const out: Inline[] = [];
  for (let i = 0; i < lines.length; ) {
    const kind = kinds[i];
    let end = i;
    while (end < lines.length && kinds[end] === kind) end++;
    const run = lines.slice(i, end);

    if (kind === "quote") {
      out.push({
        type: "quote",
        children: parseInline(run.map((l) => l.replace(QUOTE, "")).join("\n")),
      });
    } else if (kind === "bullet") {
      out.push({
        type: "list",
        items: run.map((l) => parseInline(l.replace(BULLET, ""))),
      });
    } else {
      out.push(...parseInline(run.join("\n")));
    }
    i = end;
  }
  return out;
}

/** Code spans first (literal), remaining runs handed to URL/emphasis parsing. */
function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(/`([^`]+)`/g)) {
    if (m.index > last) out.push(...parseUrls(text.slice(last, m.index)));
    out.push({ type: "code", value: m[1] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(...parseUrls(text.slice(last)));
  return out;
}

const STARTS_WITH_LETTER = /^[\p{L}\p{M}\p{N}]/u;
const ENDS_WITH_LETTER = /[\p{L}\p{M}\p{N}@]$/u;

/** A link stops at a character that is not shown, such as one that changes the
 * direction of the text, so the address reads as the one that opens. */
const LINK = /(?:https?|coilbox):\/\/[^\s\p{Cc}\p{Cf}]+/gu;

/** Where a link sits in the text it was found in. */
interface LinkSpan {
  start: number;
  end: number;
}

/**
 * Find bare http(s) URLs and `coilbox://` deep links. `coilbox://` is allowed
 * so a shared deep link (issue #388) renders as a clickable link in chat, the
 * same as any web link. Clicking it dispatches through the app's
 * confirm-before-act deep-link handler.
 *
 * A link may itself hold `*`, `_` or `~`, so a run of them at its end is left
 * out only when it closes the last run before the link (issue #6760).
 */
function findLinks(text: string): LinkSpan[] {
  const links: LinkSpan[] = [];
  /** By marker character, the run still waiting to be closed. */
  const open = new Map<string, string>();
  const closes = (run: string) => {
    if (open.get(run[0]) !== run) return false;
    open.delete(run[0]);
    return true;
  };
  let last = 0;
  for (const m of text.matchAll(LINK)) {
    const before = text.slice(last, m.index);
    for (const { 0: run, index } of before.matchAll(/\*+|_+|~+/g)) {
      const bar = run[0] === "_";
      const end = index + run.length;
      // Two code units, because a letter can take that many.
      const mayClose = !(
        bar && STARTS_WITH_LETTER.test(before.slice(end, end + 2))
      );
      const mayOpen = !(
        bar &&
        ENDS_WITH_LETTER.test(before.slice(Math.max(0, index - 2), index))
      );
      if (mayClose && closes(run)) continue;
      if (mayOpen) open.set(run[0], run);
      else open.delete(run[0]);
    }
    links.push({ start: m.index, end: m.index + linkEnd(m[0], closes) });
    last = m.index + m[0].length;
  }
  return links;
}

/**
 * Emphasis, as Markdown has it: `*` and `_` are the same marker in three
 * strengths - one is italic, two is bold, three is both - plus strikethrough
 * (`~~x~~` / `~x~`, the first being Discord and GitHub, the second Slack).
 *
 * Content cannot span the same marker, so an unmatched or lone marker simply
 * falls through as literal text. Matched content is parsed recursively to allow
 * one level of nesting.
 *
 * `_` only counts at the edge of a word, in any script, so a name such as
 * `Delta_Siege_Dry` or `@_bob_` keeps its underscores (issue #6761).
 *
 * Longest marker first, and that ordering is what makes it work: `***x***` tried
 * as `**` matches from the second asterisk and leaves stray ones either side,
 * and `~~x~~` tried as `~` matches an empty span. Named groups because eight
 * alternatives is well past renumbering by hand.
 */
const EMPHASIS =
  /\*\*\*(?<bothStar>[^*]+)\*\*\*|(?<![\p{L}\p{M}\p{N}_@])___(?<bothBar>[^_]+)___(?![\p{L}\p{M}\p{N}_])|\*\*(?<boldStar>[^*]+)\*\*|(?<![\p{L}\p{M}\p{N}_@])__(?<boldBar>[^_]+)__(?![\p{L}\p{M}\p{N}_])|~~(?<strikeLong>[^~]+)~~|~(?<strike>[^~]+)~|\*(?<italicStar>[^*]+)\*|(?<![\p{L}\p{M}\p{N}_@])_(?<italicBar>[^_]+)_(?![\p{L}\p{M}\p{N}_])/gu;

/** Links, and the emphasis in and around them. */
function parseUrls(text: string): Inline[] {
  const links = findLinks(text);
  // The same text with every link blanked to a letter, so a marker inside an
  // address never pairs with one outside it. Offsets stay the same.
  let masked = "";
  for (const { start, end } of links) {
    masked += text.slice(masked.length, start) + "x".repeat(end - start);
  }
  masked += text.slice(masked.length);

  let next = 0;
  /** Links and mentions, called left to right over the text. */
  const parseLeaves = (from: number, to: number): Inline[] => {
    const out: Inline[] = [];
    let last = from;
    for (; next < links.length && links[next].start < to; next++) {
      const { start, end } = links[next];
      if (start > last) out.push(...parseMentions(text.slice(last, start)));
      out.push({ type: "url", value: text.slice(start, end) });
      last = end;
    }
    if (last < to) out.push(...parseMentions(text.slice(last, to)));
    return out;
  };

  const parseEmphasis = (from: number, to: number): Inline[] => {
    const out: Inline[] = [];
    let last = from;
    for (const m of masked.slice(from, to).matchAll(EMPHASIS)) {
      const start = from + m.index;
      const end = start + m[0].length;
      if (start > last) out.push(...parseLeaves(last, start));
      const g = m.groups ?? {};
      const both = g.bothStar ?? g.bothBar;
      const bold = g.boldStar ?? g.boldBar;
      const strike = g.strikeLong ?? g.strike;
      const inner = both ?? bold ?? strike ?? g.italicStar ?? g.italicBar;
      const marker = (m[0].length - inner.length) / 2;
      const children = parseEmphasis(start + marker, end - marker);

      if (both !== undefined) {
        // Both at once, as one inside the other - no token of its own, so the
        // renderer needs nothing new to show it.
        out.push({ type: "bold", children: [{ type: "italic", children }] });
      } else if (bold !== undefined) {
        out.push({ type: "bold", children });
      } else if (strike !== undefined) {
        out.push({ type: "strike", children });
      } else {
        out.push({ type: "italic", children });
      }
      last = end;
    }
    if (last < to) out.push(...parseLeaves(last, to));
    return out;
  };

  return parseEmphasis(0, text.length);
}

/**
 * `@nick` mentions in a plain-text run. The lookbehind excludes a preceding
 * word char (so an email local part like `a@b` is not a mention) and a second
 * `@`. The nick charset covers lobby/IRC names including clan tags like [ABC].
 */
function parseMentions(text: string): Inline[] {
  const out: Inline[] = [];
  const re = /(?<![\w@])@([A-Za-z0-9_[\]{}|^\\-]+)/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) {
      out.push({ type: "text", value: text.slice(last, m.index) });
    }
    out.push({ type: "mention", value: m[1] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ type: "text", value: text.slice(last) });
  return out;
}

/**
 * Turn `@name` back into plain text unless `name` is one of `names`, compared
 * case-insensitively as lobby names are (issue #5284). The parser marks every
 * `@word` as a mention, but a chip should only appear for somebody who is in
 * the conversation to hear it.
 */
export function keepMentionsOf(nodes: Inline[], names: string[]): Inline[] {
  const known = new Set(names.map((n) => n.toLowerCase()));
  const walk = (list: Inline[]): Inline[] =>
    list.map((n): Inline => {
      switch (n.type) {
        case "mention":
          return known.has(n.value.toLowerCase())
            ? n
            : { type: "text", value: `@${n.value}` };
        case "bold":
        case "italic":
        case "strike":
        case "quote":
        case "colour":
          return { ...n, children: walk(n.children) };
        case "list":
          return { ...n, items: n.items.map(walk) };
        default:
          return n;
      }
    });
  return walk(nodes);
}
