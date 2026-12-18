import { describe, expect, it } from "vitest";
import { storedCaptions } from "./captionsSetting";

describe("the stored captions switch", () => {
  it("reads a stored false as off", () => {
    expect(storedCaptions("false")).toBe(false);
  });

  it.each([["true"], [null], [""], ["off"], ["0"]])("reads %j as on", (raw) => {
    expect(storedCaptions(raw)).toBe(true);
  });
});
