import { expect, it } from "vitest";
import type { LogLine } from "./bindings";
import { withLogLine } from "./logLines";

const shown = (lines: LogLine[]) =>
  lines.reduce<LogLine[]>(withLogLine, []).map((one) => one.line);

it("draws progress over itself, and keeps what was said around it", () => {
  expect(
    shown([
      { stream: "out", line: "Range : 0 -> 800" },
      { stream: "out", line: "Compressing 0/100" },
      { stream: "err", line: "a warning" },
      { stream: "out", line: "Compressing 50/100", replaces: true },
      { stream: "out", line: "Compress done" },
    ]),
  ).toEqual([
    "Range : 0 -> 800",
    "Compressing 50/100",
    "a warning",
    "Compress done",
  ]);
});
