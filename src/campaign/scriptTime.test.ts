import { describe, expect, it } from "vitest";
import { formatScriptTime, parseScriptTime } from "./scriptTime";

describe("formatScriptTime", () => {
  it("shows minutes, two digit seconds and a tenth", () => {
    expect(formatScriptTime(64.5)).toBe("1:04.5");
    expect(formatScriptTime(5)).toBe("0:05.0");
    expect(formatScriptTime(0)).toBe("0:00.0");
    expect(formatScriptTime(600)).toBe("10:00.0");
  });

  it("drops precision below a tenth rather than rounding up a second", () => {
    expect(formatScriptTime(64.512)).toBe("1:04.5");
    expect(formatScriptTime(59.96)).toBe("0:59.9");
  });

  it("reads a tenth that floating point holds a hair short as that tenth", () => {
    expect(formatScriptTime(0.1 + 0.2)).toBe("0:00.3");
  });
});

describe("parseScriptTime", () => {
  it("reads minutes and seconds", () => {
    expect(parseScriptTime("1:04.5")).toEqual({ valid: true, seconds: 64.5 });
    expect(parseScriptTime("1:04")).toEqual({ valid: true, seconds: 64 });
    expect(parseScriptTime(" 0:07.3 ")).toEqual({ valid: true, seconds: 7.3 });
  });

  it("reads plain seconds", () => {
    expect(parseScriptTime("64.5")).toEqual({ valid: true, seconds: 64.5 });
    expect(parseScriptTime("12")).toEqual({ valid: true, seconds: 12 });
  });

  it("rounds typed text to a tenth", () => {
    expect(parseScriptTime("1:04.56")).toEqual({ valid: true, seconds: 64.6 });
    expect(parseScriptTime("12.34")).toEqual({ valid: true, seconds: 12.3 });
  });

  it("reads empty text as no start time", () => {
    expect(parseScriptTime("")).toEqual({ valid: true, seconds: undefined });
    expect(parseScriptTime("   ")).toEqual({ valid: true, seconds: undefined });
  });

  it("refuses what is not a time", () => {
    expect(parseScriptTime("1:4x")).toEqual({ valid: false });
    expect(parseScriptTime("-3")).toEqual({ valid: false });
    expect(parseScriptTime("1:75")).toEqual({ valid: false });
    expect(parseScriptTime("1:4")).toEqual({ valid: false });
    expect(parseScriptTime("abc")).toEqual({ valid: false });
  });
});
