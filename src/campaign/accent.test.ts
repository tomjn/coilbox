import { describe, expect, it } from "vitest";
import { contrastRatio, hslToHex } from "../lib/teamColor";
import { accentHex, accentProps } from "./accent";

/** The inline custom properties an accent puts on a page. */
function vars(accent: string | undefined): Record<string, string> {
  return (accentProps(accent).style ?? {}) as Record<string, string>;
}

describe("accentProps", () => {
  it("recolours the tokens and the Tailwind variables read from them", () => {
    const style = vars("28 90% 55%");
    expect(style["--primary"]).toBe("28 90% 55%");
    expect(style["--color-primary"]).toBe("hsl(28 90% 55%)");
    expect(style["--color-primary-foreground"]).toBe(
      `hsl(${style["--primary-foreground"]})`,
    );
    expect(accentProps("28 90% 55%")).toHaveProperty("data-campaign-accent");
  });

  it("puts black text on a light accent", () => {
    expect(vars("55 100% 75%")["--primary-foreground"]).toBe("0 0% 0%");
  });

  it("puts white text on a dark accent", () => {
    expect(vars("230 70% 22%")["--primary-foreground"]).toBe("0 0% 100%");
  });

  it("keeps accent-coloured text readable on either scheme's surface", () => {
    const dark = vars("230 70% 22%");
    expect(
      contrastRatio(dark["--primary-ink-dark"], "#111111"),
    ).toBeGreaterThanOrEqual(4.5);
    expect(dark["--primary-ink-light"]).toBe(hslToHex(230, 0.7, 0.22));

    const light = vars("55 100% 75%");
    expect(
      contrastRatio(light["--primary-ink-light"], "#ffffff"),
    ).toBeGreaterThanOrEqual(4.5);
    expect(light["--primary-ink-dark"]).toBe(hslToHex(55, 1, 0.75));
  });

  it.each([
    undefined,
    "",
    "orange",
    "#ff8800",
    "hsl(28 90% 55%)",
    "28 90 55",
    "28 90% 55%; color: red",
  ])("leaves the player's theme alone for %j", (accent) => {
    expect(accentProps(accent)).toEqual({});
    expect(accentHex(accent)).toBeNull();
  });
});
