/** Checks the bake's unwrap puts world-space pattern lines on texel edges. */
import { expect, test } from "vitest";
import { at, box } from "../../src/conquest/galaxy3d/landmarks/kit";
import { built, DENSITY, unwrap } from "./townkit";

/** How far a number is from the nearest whole number. */
const offWhole = (x: number) => Math.abs(x - Math.round(x));

test("a wall's pattern lines land on texel edges", () => {
  // A box whose faces start a fraction of a texel from the origin.
  const g = built((b) =>
    b.add(box(0.2, 0.5, 0.2), [200, 200, 200], at(0.1137, 0.0011, 0.1)),
  );
  const u = unwrap(g);
  expect(u.density).toBe(DENSITY);
  const pos = g.getAttribute("position");
  const nor = g.getAttribute("normal");
  let checked = 0;
  for (let i = 0; i < pos.count; i++) {
    if (nor.getZ(i) < 0.99) continue;
    // A +z face is projected to (x, -y).
    expect(offWhole(u.uv[i * 2] - pos.getX(i) * u.density)).toBeLessThan(1e-3);
    expect(offWhole(u.uv[i * 2 + 1] + pos.getY(i) * u.density)).toBeLessThan(
      1e-3,
    );
    checked++;
  }
  expect(checked).toBeGreaterThan(0);
});
