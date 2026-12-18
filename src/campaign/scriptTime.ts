/**
 * How a script line's start time is shown and typed in the mission editor
 * (issue #6273): minutes and seconds to a tenth, such as `1:04.5`. The stored
 * value stays in seconds.
 */

/** `m:ss.t` for a time in seconds. Minutes are not padded. */
export function formatScriptTime(seconds: number): string {
  const tenths = Math.floor(seconds * 10 + 1e-6);
  const minutes = Math.floor(tenths / 600);
  const rest = tenths - minutes * 600;
  const whole = Math.floor(rest / 10);
  return `${minutes}:${String(whole).padStart(2, "0")}.${rest - whole * 10}`;
}

/** What typed text means: a time, no time, or something that is not a time. */
export type ParsedScriptTime =
  | { valid: true; seconds: number | undefined }
  | { valid: false };

const MINUTES_SECONDS = /^(\d+):(\d{2})(?:\.(\d+))?$/;
const PLAIN_SECONDS = /^\d+(?:\.\d+)?$/;

/**
 * Read typed text as a time in seconds, rounded to a tenth. Accepts `m:ss`,
 * `m:ss.d` and plain seconds such as `64.5`. Empty text means no start time.
 * Anything else, a negative number included, is not valid.
 */
export function parseScriptTime(text: string): ParsedScriptTime {
  const trimmed = text.trim();
  if (trimmed === "") return { valid: true, seconds: undefined };
  const clock = MINUTES_SECONDS.exec(trimmed);
  if (clock) {
    const seconds = Number(clock[2]);
    if (seconds >= 60) return { valid: false };
    const total =
      Number(clock[1]) * 60 + Number(`${clock[2]}.${clock[3] ?? 0}`);
    return { valid: true, seconds: Math.round(total * 10) / 10 };
  }
  if (PLAIN_SECONDS.test(trimmed)) {
    return { valid: true, seconds: Math.round(Number(trimmed) * 10) / 10 };
  }
  return { valid: false };
}
