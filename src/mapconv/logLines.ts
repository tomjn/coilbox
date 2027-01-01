import type { LogLine } from "./bindings";

/** The output with one more line, which takes the place of the last line from
 *  the same stream where the tool drew it over that. */
export function withLogLine(lines: LogLine[], line: LogLine): LogLine[] {
  const last = line.replaces
    ? lines.findLastIndex((one) => one.stream === line.stream)
    : -1;
  return last === -1 ? [...lines, line] : lines.with(last, line);
}
