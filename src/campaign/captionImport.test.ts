import { describe, expect, it } from "vitest";
import { planCaptionImport } from "./captionImport";
import type { CaptionCue } from "./captions";

const cast = [{ id: "a", name: "Commander Vale" }];

function cue(over: Partial<CaptionCue> & { text: string }): CaptionCue {
  return { start: 0, end: 1, ...over };
}

describe("planCaptionImport", () => {
  it("matches a speaker to the cast without regard to case or spaces", () => {
    const { lines, added } = planCaptionImport(
      [cue({ text: "Hello", speakerName: "  commander VALE " })],
      cast,
    );
    expect(added).toEqual([]);
    expect(lines[0].speaker).toBe("a");
  });

  it("adds one member for a new name used by several cues", () => {
    const { lines, added } = planCaptionImport(
      [
        cue({ text: "One", start: 0, speakerName: "Ops" }),
        cue({ text: "Two", start: 2, speakerName: "ops " }),
        cue({ text: "Three", start: 4, speakerName: "Vale" }),
      ],
      cast,
    );
    expect(added.map((m) => m.name)).toEqual(["Ops", "Vale"]);
    expect(added[0]).toEqual({ id: added[0].id, name: "Ops" });
    expect(lines[0].speaker).toBe(added[0].id);
    expect(lines[1].speaker).toBe(added[0].id);
    expect(lines[2].speaker).toBe(added[1].id);
  });

  it("leaves a cue with no voice name without a speaker", () => {
    const { lines, added } = planCaptionImport([cue({ text: "Hi" })], cast);
    expect(added).toEqual([]);
    expect(lines[0]).not.toHaveProperty("speaker");
  });

  it("keeps the start and end each cue had, to the precision of the file", () => {
    const { lines } = planCaptionImport(
      [cue({ text: "Hi", start: 64.512, end: 66.25 })],
      cast,
    );
    expect(lines[0]).toMatchObject({ text: "Hi", start: 64.512, end: 66.25 });
  });

  it("sorts cues by start and keeps file order for equal starts", () => {
    const { lines } = planCaptionImport(
      [
        cue({ text: "late", start: 9 }),
        cue({ text: "tie 1", start: 3 }),
        cue({ text: "early", start: 1 }),
        cue({ text: "tie 2", start: 3 }),
      ],
      cast,
    );
    expect(lines.map((l) => l.text)).toEqual([
      "early",
      "tie 1",
      "tie 2",
      "late",
    ]);
  });

  it("gives every line its own id", () => {
    const { lines } = planCaptionImport(
      [cue({ text: "a" }), cue({ text: "b" })],
      cast,
    );
    expect(new Set(lines.map((l) => l.id)).size).toBe(2);
  });
});
