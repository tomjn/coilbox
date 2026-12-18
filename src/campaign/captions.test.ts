import { describe, expect, it } from "vitest";
import { parseCaptions } from "./captions";

describe("parseCaptions: WebVTT", () => {
  it("reads voice tags, tags inside the text and a cue of two lines", () => {
    const vtt = [
      "WEBVTT",
      "",
      "1",
      "00:00:01.000 --> 00:00:03.500",
      "<v Fleet Control>Hold the line</v>",
      "",
      "2",
      "00:00:04.000 --> 00:00:06.250",
      "<v Captain>This is <i>not</i> a drill,",
      "<b>repeat</b> not a drill.</v>",
      "",
    ].join("\n");

    expect(parseCaptions(vtt)).toEqual([
      {
        text: "Hold the line",
        start: 1,
        end: 3.5,
        speakerName: "Fleet Control",
      },
      {
        text: "This is not a drill, repeat not a drill.",
        start: 4,
        end: 6.25,
        speakerName: "Captain",
      },
    ]);
  });

  it("reads times with hours and times without", () => {
    const vtt = [
      "WEBVTT",
      "",
      "00:05.250 --> 00:07.000",
      "No hours",
      "",
      "01:02:03.004 --> 01:02:04.000",
      "With hours",
    ].join("\n");

    expect(parseCaptions(vtt)).toEqual([
      { text: "No hours", start: 5.25, end: 7 },
      { text: "With hours", start: 3723.004, end: 3724 },
    ]);
  });

  it("leaves speakerName off a cue with no voice tag", () => {
    const cues = parseCaptions("WEBVTT\n\n00:01.000 --> 00:02.000\nPlain");
    expect(cues).toEqual([{ text: "Plain", start: 1, end: 2 }]);
    expect(cues?.[0]).not.toHaveProperty("speakerName");
  });

  it("puts a cue with several voice tags under the first speaker", () => {
    const vtt =
      "WEBVTT\n\n00:01.000 --> 00:04.000\n<v Alpha>Go.</v> <v Bravo>Wait.</v>";
    expect(parseCaptions(vtt)).toEqual([
      { text: "Go. Wait.", start: 1, end: 4, speakerName: "Alpha" },
    ]);
  });

  it("reads a voice tag with a class and trims the name", () => {
    const vtt = "WEBVTT\n\n00:01.000 --> 00:02.000\n<v.loud   Hero  >Hi";
    expect(parseCaptions(vtt)).toEqual([
      { text: "Hi", start: 1, end: 2, speakerName: "Hero" },
    ]);
  });

  it("ignores a voice tag with no name", () => {
    const vtt = "WEBVTT\n\n00:01.000 --> 00:02.000\n<v>Hi</v>";
    expect(parseCaptions(vtt)).toEqual([{ text: "Hi", start: 1, end: 2 }]);
  });

  it("skips the header text, notes, styles, regions and cue settings", () => {
    const vtt = [
      "WEBVTT - Briefing captions",
      "Kind: captions",
      "",
      "STYLE",
      "::cue { color: lime }",
      "",
      "REGION",
      "id:fred",
      "width:40%",
      "",
      "NOTE this is a comment",
      "that runs two lines",
      "",
      "intro",
      "00:00:01.000 --> 00:00:02.000 region:fred align:start position:10%",
      "Hello",
    ].join("\r\n");

    expect(parseCaptions(vtt)).toEqual([{ text: "Hello", start: 1, end: 2 }]);
  });

  it("removes timestamp tags and decodes the entities the format defines", () => {
    const vtt =
      "WEBVTT\n\n00:01.000 --> 00:03.000\nRock <00:01.500>&amp; roll &lt;now&gt;&nbsp;ok";
    expect(parseCaptions(vtt)?.[0]?.text).toBe("Rock & roll <now>\u00a0ok");
  });

  it("accepts a byte order mark and a header followed by a tab", () => {
    const vtt = "\uFEFFWEBVTT\t\n\n00:01.000 --> 00:02.000\nHi";
    expect(parseCaptions(vtt)).toEqual([{ text: "Hi", start: 1, end: 2 }]);
  });

  it("skips a cue with no text, a spaces only cue and a cue whose end is not after its start", () => {
    const vtt = [
      "WEBVTT",
      "",
      "00:01.000 --> 00:02.000",
      "   ",
      "",
      "00:02.000 --> 00:03.000",
      "<i></i>",
      "",
      "00:05.000 --> 00:04.000",
      "Backwards",
      "",
      "00:06.000 --> 00:06.000",
      "Zero length",
      "",
      "00:07.000 --> 00:08.000",
      "Kept",
    ].join("\n");

    expect(parseCaptions(vtt)).toEqual([{ text: "Kept", start: 7, end: 8 }]);
  });

  it("returns nothing for a file with a header and no cue", () => {
    expect(parseCaptions("WEBVTT\n\nNOTE nothing here\n")).toBeUndefined();
  });
});

describe("parseCaptions: SubRip", () => {
  it("reads numbered blocks with comma milliseconds", () => {
    const srt = [
      "1",
      "00:00:01,000 --> 00:00:03,500",
      "Hold the line",
      "",
      "2",
      "00:01:04,500 --> 00:01:07,000",
      "Second line",
      "of the cue",
      "",
      "3",
      "01:00:00,001 --> 01:00:02,000",
      "<i>Italic</i> {\\an8}",
      "",
    ].join("\r\n");

    expect(parseCaptions(srt)).toEqual([
      { text: "Hold the line", start: 1, end: 3.5 },
      { text: "Second line of the cue", start: 64.5, end: 67 },
      { text: "Italic {\\an8}", start: 3600.001, end: 3602 },
    ]);
  });

  it("has no speakers, even when the text looks like a voice tag", () => {
    const srt = "1\n00:00:01,000 --> 00:00:02,000\n<v Boss>Hello";
    expect(parseCaptions(srt)).toEqual([{ text: "Hello", start: 1, end: 2 }]);
  });

  it("reads a block with no number", () => {
    expect(parseCaptions("00:00:01,000 --> 00:00:02,000\nHi")).toEqual([
      { text: "Hi", start: 1, end: 2 },
    ]);
  });

  it("reads a file saved with old Mac line endings", () => {
    const srt =
      "1\r00:00:01,000 --> 00:00:02,000\rHi\r\r2\r00:00:03,000 --> 00:00:04,000\rThere";
    expect(parseCaptions(srt)).toEqual([
      { text: "Hi", start: 1, end: 2 },
      { text: "There", start: 3, end: 4 },
    ]);
  });
});

describe("parseCaptions: nothing to read", () => {
  it("returns nothing for an empty file and a file of whitespace", () => {
    expect(parseCaptions("")).toBeUndefined();
    expect(parseCaptions("  \n\r\n\t\n")).toBeUndefined();
  });

  it("returns nothing for a file that is neither format", () => {
    expect(parseCaptions("Just a paragraph\nof plain text.\n")).toBeUndefined();
    expect(parseCaptions('{"json": true}')).toBeUndefined();
    expect(parseCaptions("<html><body>no cues</body></html>")).toBeUndefined();
  });

  it("skips a block whose times are malformed and keeps the rest", () => {
    const srt = [
      "1",
      "00:00:01 --> 00:00:02",
      "No milliseconds",
      "",
      "2",
      "abc --> def",
      "Not times",
      "",
      "3",
      "00:00:03,000 --> 00:00:04,000",
      "Good",
    ].join("\n");
    expect(parseCaptions(srt)).toEqual([{ text: "Good", start: 3, end: 4 }]);
  });

  it("returns nothing when every block is malformed", () => {
    expect(
      parseCaptions("1\n--> \nHi\n\n2\n00:00:01,000 -->\nHi"),
    ).toBeUndefined();
  });
});

describe("parseCaptions: very large and hostile input", () => {
  it("reads fifty thousand cues", () => {
    const parts = ["WEBVTT", ""];
    for (let i = 0; i < 50_000; i++) {
      const s = i % 60;
      const m = Math.floor(i / 60) % 60;
      const h = Math.floor(i / 3600);
      const pad = (n: number) => String(n).padStart(2, "0");
      parts.push(
        `${pad(h)}:${pad(m)}:${pad(s)}.000 --> ${pad(h)}:${pad(m)}:${pad(s)}.900`,
        `Line ${i}`,
        "",
      );
    }
    const cues = parseCaptions(parts.join("\n"));
    expect(cues).toHaveLength(50_000);
    expect(cues?.[49_999]?.text).toBe("Line 49999");
  });

  it("does not stall on a line of open angle brackets with no close", () => {
    const text = `WEBVTT\n\n00:01.000 --> 00:02.000\n${"<a".repeat(200_000)}`;
    // Nothing closes, so the text stays literal. The point is that it returns.
    const cues = parseCaptions(text);
    expect(cues).toHaveLength(1);
    expect(cues?.[0]?.text.length).toBe(400_000);
  });

  it("does not stall on a very long run of digits or colons in a time", () => {
    const long = "1".repeat(200_000);
    expect(
      parseCaptions(`WEBVTT\n\n${long}:${long} --> 00:02.000\nHi`),
    ).toBeUndefined();
    expect(
      parseCaptions(`WEBVTT\n\n${":".repeat(200_000)} --> 00:02.000\nHi`),
    ).toBeUndefined();
  });

  it("returns nothing for a time too large to be a finite number of seconds", () => {
    const huge = "9".repeat(400);
    expect(
      parseCaptions(`WEBVTT\n\n${huge}:00:00.000 --> ${huge}:00:01.000\nHi`),
    ).toBeUndefined();
  });

  it("returns only plain data", () => {
    const cues = parseCaptions(
      "WEBVTT\n\n00:01.000 --> 00:02.000\n<v Evil><script>alert(1)</script>__proto__",
    );
    expect(cues?.[0]?.speakerName).toBe("Evil");
    expect(Object.getPrototypeOf(cues?.[0])).toBe(Object.prototype);
  });
});
