import { describe, expect, it } from "vitest";
import { startHeights } from "./startHeights";

const form = (heightmap: string, minh = "", maxh = "") => ({
  heightmap,
  minh,
  maxh,
});

describe("the heights a heightmap starts with", () => {
  it("fills both when neither is typed", () => {
    expect(startHeights(form(""), form("/h.png"))).toEqual({
      minh: "0",
      maxh: "400",
    });
  });

  it("keeps what is typed, and stays above it", () => {
    expect(startHeights(form(""), form("/h.png", "-50", "90"))).toEqual({});
    expect(startHeights(form(""), form("/h.png", "", "90"))).toEqual({
      minh: "0",
    });
    expect(startHeights(form(""), form("/h.png", "600"))).toEqual({
      maxh: "1000",
    });
  });

  it("leaves a map alone whose heightmap stays or goes", () => {
    expect(startHeights(form("/h.png"), form("/h.png"))).toEqual({});
    expect(startHeights(form("/h.png"), form(""))).toEqual({});
  });
});
