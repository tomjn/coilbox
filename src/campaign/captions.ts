/**
 * Reads a WebVTT or SubRip caption file into cues, for a mission briefing's
 * script (issue #6266).
 *
 * The file comes from a player or author, so it is untrusted. This module
 * only returns plain data. It never runs, renders or fetches anything from the
 * text, and every step is linear in the size of the input: tags are removed by
 * a single scan, and the time patterns are anchored with no nested repeats.
 *
 * It knows nothing about a campaign's cast. The caller matches `speakerName`
 * to a cast member.
 */

/** One caption: a phrase and when it is spoken. */
export interface CaptionCue {
  text: string;
  /** Seconds into the audio. */
  start: number;
  /** Seconds into the audio. Always after `start`. */
  end: number;
  /** From a WebVTT voice tag. Never set for SubRip. */
  speakerName?: string;
}

const TIMESTAMP = /^(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{3})$/;
const FIRST_WORD = /^\S+/;
const ENTITY = /&(amp|lt|gt|nbsp|lrm|rlm);/g;

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  nbsp: "\u00a0",
  lrm: "\u200e",
  rlm: "\u200f",
};

/** Seconds for `[hh:]mm:ss.mmm`, or undefined when the text is not one. */
function parseTimestamp(text: string): number | undefined {
  const match = TIMESTAMP.exec(text);
  if (!match) return undefined;
  const seconds =
    Number(match[1] ?? 0) * 3600 +
    Number(match[2]) * 60 +
    Number(match[3]) +
    Number(match[4]) / 1000;
  return Number.isFinite(seconds) ? seconds : undefined;
}

/** The start and end of a `start --> end [settings]` line. */
function parseTimingLine(
  line: string,
): { start: number; end: number } | undefined {
  const arrow = line.indexOf("-->");
  if (arrow < 0) return undefined;
  const start = parseTimestamp(line.slice(0, arrow).trim());
  const end = parseTimestamp(
    FIRST_WORD.exec(line.slice(arrow + 3).trim())?.[0] ?? "",
  );
  if (start === undefined || end === undefined || end <= start) {
    return undefined;
  }
  return { start, end };
}

function decodeEntities(text: string): string {
  return text.replace(ENTITY, (_, name: string) => ENTITIES[name] ?? "");
}

/** Whether the character after `<` can open a tag, a closing tag or a timestamp tag. */
function opensTag(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9/]/.test(ch);
}

/**
 * Removes the tags from cue text and decodes its entities. Returns the first
 * voice tag's name too when `wantVoice` is set. A `<` with no `>` after it
 * stays as text.
 */
function stripTags(
  text: string,
  wantVoice: boolean,
): { text: string; speakerName?: string } {
  let out = "";
  let speakerName: string | undefined;
  let from = 0;
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf("<", i);
    if (open < 0) break;
    if (!opensTag(text[open + 1])) {
      i = open + 1;
      continue;
    }
    // With no `>` anywhere after this, nothing later can close either.
    const close = text.indexOf(">", open + 1);
    if (close < 0) break;
    out += text.slice(from, open);
    if (wantVoice && speakerName === undefined) {
      speakerName = voiceName(text.slice(open + 1, close));
    }
    from = close + 1;
    i = from;
  }
  out += text.slice(from);
  const name =
    speakerName === undefined ? undefined : decodeEntities(speakerName).trim();
  return { text: decodeEntities(out), speakerName: name || undefined };
}

/** The name in a `v` or `v.class` tag's contents, or undefined. */
function voiceName(tag: string): string | undefined {
  if (tag[0] !== "v") return undefined;
  const next = tag[1];
  if (next !== undefined && next !== "." && !/\s/.test(next)) return undefined;
  const space = tag.search(/\s/);
  return space < 0 ? undefined : tag.slice(space).trim();
}

/** One cue from a block of non-blank lines, or undefined when it holds none. */
function cueFromBlock(
  lines: string[],
  wantVoice: boolean,
): CaptionCue | undefined {
  // An identifier line may come before the timing line, but nothing else.
  const timingAt = lines[0]?.includes("-->")
    ? 0
    : lines[1]?.includes("-->")
      ? 1
      : -1;
  if (timingAt < 0) return undefined;
  const timing = parseTimingLine(lines[timingAt] ?? "");
  if (!timing) return undefined;
  const { text, speakerName } = stripTags(
    lines.slice(timingAt + 1).join(" "),
    wantVoice,
  );
  const trimmed = text.trim();
  if (trimmed === "") return undefined;
  const cue: CaptionCue = {
    text: trimmed,
    start: timing.start,
    end: timing.end,
  };
  if (speakerName) cue.speakerName = speakerName;
  return cue;
}

/** WebVTT starts with `WEBVTT` and then the end of the text, a space, a tab or a line break. */
function isWebVtt(text: string): boolean {
  if (!text.startsWith("WEBVTT")) return false;
  const next = text[6];
  return (
    next === undefined ||
    next === " " ||
    next === "\t" ||
    next === "\n" ||
    next === "\r"
  );
}

/**
 * Reads the text of a `.vtt` or `.srt` file. Returns the cues in file order,
 * or undefined when the file holds none. A block whose times are malformed, or
 * whose end is not after its start, or whose text is empty or only spaces, is
 * skipped and the rest is kept.
 */
export function parseCaptions(text: string): CaptionCue[] | undefined {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const wantVoice = isWebVtt(body);
  const cues: CaptionCue[] = [];
  let block: string[] = [];
  const flush = () => {
    if (block.length === 0) return;
    const cue = cueFromBlock(block, wantVoice);
    if (cue) cues.push(cue);
    block = [];
  };
  for (const raw of body.split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (line === "") flush();
    else block.push(line);
  }
  flush();
  return cues.length > 0 ? cues : undefined;
}
