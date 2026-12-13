import { describe, expect, it } from "vitest";
import { contrastRatio } from "../../lib/teamColor";
import { ircColourStyle, ircRuns, stripIrcFormatting } from "./ircFormatting";

describe("ircRuns", () => {
  it("returns a plain message as one run, unchanged", () => {
    expect(ircRuns("hello, 12 world")).toEqual([{ text: "hello, 12 world" }]);
  });

  it("colours the text after \\x03 and ends at a bare \\x03", () => {
    expect(ircRuns("a \x034red\x03 b")).toEqual([
      { text: "a " },
      { text: "red", fg: 4 },
      { text: " b" },
    ]);
  });

  it("reads two-digit foreground and background numbers", () => {
    expect(ircRuns("\x0312,01x")).toEqual([{ text: "x", fg: 12, bg: 1 }]);
  });

  it("takes at most two digits", () => {
    expect(ircRuns("\x03042 units")).toEqual([{ text: "2 units", fg: 4 }]);
  });

  it("leaves a comma that no number follows as text", () => {
    expect(ircRuns("\x034,ok")).toEqual([{ text: ",ok", fg: 4 }]);
  });

  it("keeps the background when only the foreground changes", () => {
    expect(ircRuns("\x034,1a\x039b")).toEqual([
      { text: "a", fg: 4, bg: 1 },
      { text: "b", fg: 9, bg: 1 },
    ]);
  });

  it("treats numbers above 15 as the default colour, digits consumed", () => {
    expect(ircRuns("\x0399,99a\x0342b")).toEqual([{ text: "ab" }]);
  });

  it("resets with \\x0f", () => {
    expect(ircRuns("\x034,1a\x0fb")).toEqual([
      { text: "a", fg: 4, bg: 1 },
      { text: "b" },
    ]);
  });
});

describe("stripIrcFormatting", () => {
  it.each([
    ["bold", "\x02"],
    ["italic", "\x1d"],
    ["underline", "\x1f"],
    ["strikethrough", "\x1e"],
    ["monospace", "\x11"],
    ["reverse", "\x16"],
    ["reset", "\x0f"],
    ["colour", "\x0304,12"],
    ["hex colour", "\x04ff0000,00ff00"],
  ])("removes %s", (_name, code) => {
    expect(stripIrcFormatting(`a${code}b`)).toBe("ab");
  });
});

describe("ircColourStyle", () => {
  const colours = Array.from({ length: 16 }, (_, i) => i);
  // The surfaces a plate is drawn on: white, and the dark page background.
  const plates = { light: "#ffffff", dark: "#111113" } as const;

  it.each(["light", "dark"] as const)(
    "reads at 4.5:1 for every foreground on the %s plate",
    (theme) => {
      for (const fg of colours) {
        const style = ircColourStyle(fg, undefined, theme);
        expect(style.backgroundColor).toBeUndefined();
        expect(
          contrastRatio(style.color, plates[theme]),
        ).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it("reads at 4.5:1 for every foreground and background pair", () => {
    for (const bg of colours) {
      for (const fg of [undefined, ...colours]) {
        const { color, backgroundColor } = ircColourStyle(fg, bg, "dark");
        if (!backgroundColor) throw new Error(`no background for ${bg}`);
        expect(contrastRatio(color, backgroundColor)).toBeGreaterThanOrEqual(
          4.5,
        );
      }
    }
  });

  it("keeps a pair that already reads", () => {
    expect(ircColourStyle(8, 1, "light")).toEqual({
      color: "#ffff00",
      backgroundColor: "#000000",
    });
  });
});
