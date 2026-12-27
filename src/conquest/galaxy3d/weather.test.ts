import { describe, expect, it } from "vitest";
import { PLANETS } from "../planets";
import { NO_WEATHER, WEATHER, weatherFor } from "./weather";

describe("WEATHER", () => {
  it("has an entry for every planet", () => {
    expect(Object.keys(WEATHER).sort()).toEqual([...PLANETS].sort());
  });

  it("leaves the Moon with none", () => {
    expect(weatherFor("moon")).toBe(NO_WEATHER);
    expect(NO_WEATHER.emitters).toEqual([]);
  });

  it("snows on the Ice planet, and only from near", () => {
    const { emitters } = weatherFor("ice");
    expect(emitters.length).toBeGreaterThan(0);
    for (const emitter of emitters) {
      expect(emitter.kind).toBe("air");
      expect(emitter.fade).toBeDefined();
    }
  });

  it("gives a map with no planet none", () => {
    expect(weatherFor(undefined)).toBe(NO_WEATHER);
  });
});
