import { describe, expect, it } from "vitest";
import { defaultRelease, isReady, parseRelease } from "./release";

describe("parseRelease", () => {
  it("reads nothing, and the word ready, as Ready", () => {
    expect(parseRelease(undefined)).toBeUndefined();
    expect(parseRelease(null)).toBeUndefined();
    expect(parseRelease({ status: "ready" })).toBeUndefined();
  });

  it("keeps what the author chose", () => {
    expect(parseRelease({ status: "draft", players: "locked" })).toEqual({
      status: "draft",
      players: "locked",
    });
    expect(parseRelease({ status: "soon", players: "hidden" })).toEqual({
      status: "soon",
      players: "hidden",
    });
  });

  it("starts Draft on Hidden and Coming soon on Locked", () => {
    expect(defaultRelease("draft").players).toBe("hidden");
    expect(defaultRelease("soon").players).toBe("locked");
    expect(parseRelease({ status: "draft" })).toEqual(defaultRelease("draft"));
    expect(parseRelease({ status: "soon", players: "both" })).toEqual(
      defaultRelease("soon"),
    );
  });

  it("releases nothing it cannot read", () => {
    for (const value of [
      { status: "beta", players: "locked" },
      {},
      "soon",
      true,
      3,
    ]) {
      expect(parseRelease(value)).toEqual({
        status: "draft",
        players: "hidden",
      });
    }
  });
});

describe("isReady", () => {
  it("is true only without a release", () => {
    expect(isReady({})).toBe(true);
    expect(isReady({ release: defaultRelease("soon") })).toBe(false);
  });
});
