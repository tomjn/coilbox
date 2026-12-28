import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { NEUTRAL } from "../model";
import { nameColour, nameShadow } from "./nameStyle";

const GREY = "#6b7280";
const SIDES: Record<string, string> = {
  blue: "#3b82f6",
  red: "#ef4444",
  yellow: "#eab308",
  green: "#22c55e",
};
const ownerColor = (owner: string | undefined) =>
  new THREE.Color(SIDES[owner ?? ""] ?? GREY);

const luminance = (hex: string) => {
  const c = new THREE.Color(hex);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe("nameColour", () => {
  it.each([undefined, NEUTRAL, ...Object.keys(SIDES)])(
    "stands out from the outline on a map with ground: %s",
    (owner) => {
      const outline = nameShadow(true).match(/#[0-9a-f]{6}/)?.[0] ?? "";
      // 4.5 is the WCAG AA contrast for small text.
      expect(
        contrast(nameColour(owner, ownerColor, true), outline),
      ).toBeGreaterThan(4.5);
    },
  );

  it("gives an unowned place a lighter name on ground than over the sky", () => {
    for (const owner of [undefined, NEUTRAL])
      expect(luminance(nameColour(owner, ownerColor, true))).toBeGreaterThan(
        luminance(nameColour(owner, ownerColor, false)),
      );
  });

  it("gives a side the same colour on both, and no two sides the same", () => {
    const sides = Object.keys(SIDES);
    const onGround = sides.map((s) => nameColour(s, ownerColor, true));
    expect(onGround).toEqual(
      sides.map((s) => nameColour(s, ownerColor, false)),
    );
    expect(new Set(onGround).size).toBe(sides.length);
  });

  it("leaves the shared side colour alone", () => {
    const shared = new THREE.Color(SIDES.blue);
    nameColour("blue", () => shared, true);
    expect(shared.getHexString()).toBe("3b82f6");
  });
});

describe("nameShadow", () => {
  it("goes all the way round the letters on ground, with no blur", () => {
    const shadows = nameShadow(true).split(",");
    expect(new Set(shadows).size).toBe(8);
    for (const s of shadows) expect(s).toMatch(/^-?\dpx -?\dpx 0 #/);
  });
});
