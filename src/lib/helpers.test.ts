import { describe, expect, it, vi } from "vitest";
import { clamp } from "./clamp";
import { basename, dirname, errorText, joinPath, sleep } from "./helpers";

describe("clamp", () => {
  it("passes a value already inside the range through unchanged", () => {
    expect(clamp(5, 0, 10)).toBe(5);
  });

  it("raises a value below lo up to lo", () => {
    expect(clamp(-5, 0, 10)).toBe(0);
  });

  it("lowers a value above hi down to hi", () => {
    expect(clamp(15, 0, 10)).toBe(10);
  });

  it("passes a value on either boundary through unchanged", () => {
    expect(clamp(0, 0, 10)).toBe(0);
    expect(clamp(10, 0, 10)).toBe(10);
  });

  it("resolves a reversed lo/hi to hi, matching every copy it replaces", () => {
    expect(clamp(5, 10, 0)).toBe(0);
  });

  it("propagates NaN rather than clamping it to a boundary", () => {
    expect(clamp(Number.NaN, 0, 10)).toBeNaN();
  });
});

describe("sleep", () => {
  it("resolves once the given delay has elapsed", async () => {
    vi.useFakeTimers();
    try {
      let resolved = false;
      sleep(1000).then(() => {
        resolved = true;
      });

      await vi.advanceTimersByTimeAsync(999);
      expect(resolved).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      expect(resolved).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("basename", () => {
  it("returns the last segment of a forward-slash path", () => {
    expect(basename("/a/b/c.txt")).toBe("c.txt");
  });

  it("returns the last segment of a backslash path", () => {
    expect(basename("C:\\a\\b\\c.txt")).toBe("c.txt");
  });

  it("returns the last segment when separators are mixed", () => {
    expect(basename("C:\\a/b\\c.txt")).toBe("c.txt");
  });

  it("returns the whole string when there is no separator", () => {
    expect(basename("c.txt")).toBe("c.txt");
  });

  it("returns an empty string for a trailing separator", () => {
    expect(basename("/a/b/")).toBe("");
  });

  it("returns an empty string for an empty input", () => {
    expect(basename("")).toBe("");
  });
});

describe("dirname", () => {
  it("returns the parent of a forward-slash path", () => {
    expect(dirname("/a/b/c.txt")).toBe("/a/b");
  });

  it("returns the parent of a backslash path", () => {
    expect(dirname("C:\\a\\b\\c.txt")).toBe("C:\\a\\b");
  });

  it("returns an empty string when there is no separator", () => {
    expect(dirname("c.txt")).toBe("");
  });
});

describe("joinPath", () => {
  it("joins with a forward slash", () => {
    expect(joinPath("/a/b", "c.txt")).toBe("/a/b/c.txt");
  });

  it("joins with a backslash when the directory uses one", () => {
    expect(joinPath("C:\\a", "c.txt")).toBe("C:\\a\\c.txt");
  });

  it("joins with a forward slash when the directory has no separator", () => {
    expect(joinPath("a", "c.txt")).toBe("a/c.txt");
  });
});

describe("errorText", () => {
  it("reads the message off an Error", () => {
    expect(errorText(new Error("boom"))).toBe("boom");
  });

  it("reads the message off an Error subclass", () => {
    class CustomError extends Error {}
    expect(errorText(new CustomError("custom boom"))).toBe("custom boom");
  });

  it("stringifies a plain string", () => {
    expect(errorText("boom")).toBe("boom");
  });

  it("stringifies a non-Error object even when it has a message property", () => {
    expect(errorText({ message: "boom" })).toBe("[object Object]");
  });

  it("stringifies null and undefined", () => {
    expect(errorText(null)).toBe("null");
    expect(errorText(undefined)).toBe("undefined");
  });
});
