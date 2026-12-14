// @vitest-environment happy-dom
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { GalaxyDoc } from "../model";
import { buildLandBackdrop } from "./backdrop";
import { buildStarShell } from "./starfield";

const opts = { count: 2000, radius: 100, seed: "shores" };

describe("buildStarShell", () => {
  it("gives the same seed the same stars", () => {
    expect(buildStarShell(opts)).toEqual(buildStarShell(opts));
    expect(buildStarShell({ ...opts, seed: "other" }).positions).not.toEqual(
      buildStarShell(opts).positions,
    );
  });

  it("spreads stars over the whole sphere", () => {
    const { positions } = buildStarShell(opts);
    const octants = new Set<string>();
    for (let i = 0; i < opts.count; i++) {
      const [x, y, z] = positions.subarray(i * 3, i * 3 + 3);
      expect(Math.hypot(x, y, z)).toBeCloseTo(opts.radius, 3);
      octants.add(`${x > 0}${y > 0}${z > 0}`);
    }
    expect(octants.size).toBe(8);
  });

  it("takes its tints from the palette", () => {
    const { colors } = buildStarShell({ ...opts, palette: ["#ff0000"] });
    for (let i = 0; i < opts.count; i++) {
      expect(colors[i * 3 + 1]).toBe(0);
      expect(colors[i * 3 + 2]).toBe(0);
    }
  });
});

const map = (projection?: "globe", theme?: GalaxyDoc["theme"]) =>
  ({
    id: "shores",
    terrain: { image: "", width: 1, height: 1, projection },
    theme,
  }) as unknown as GalaxyDoc;

function build(doc: GalaxyDoc, performanceMode = false, effects = true) {
  const scene = new THREE.Scene();
  const sky = buildLandBackdrop(scene, [], doc, performanceMode, effects);
  const children = sky?.children ?? [];
  const stars = children.filter((c) => c instanceof THREE.Points);
  const nebulae = children.filter((c) => c instanceof THREE.Sprite);
  const domes = children.filter((c) => c instanceof THREE.Mesh);
  return { scene, sky, stars, nebulae, domes };
}

const starCount = (stars: THREE.Points[]) =>
  stars[0].geometry.getAttribute("position").count;

describe("buildLandBackdrop", () => {
  it("builds a sky for a globe map and none for a flat one", () => {
    const flat = build(map());
    expect(flat.sky).toBeUndefined();
    expect(flat.scene.children).toHaveLength(0);

    const globe = build(map("globe"));
    expect(globe.scene.children).toEqual([globe.sky]);
    expect(globe.domes).toHaveLength(1);
    expect(globe.stars).toHaveLength(1);
    expect(globe.nebulae.length).toBeGreaterThan(0);
  });

  it("draws before the land and writes no depth", () => {
    for (const child of build(map("globe")).sky?.children ?? []) {
      const material = (child as THREE.Mesh).material as THREE.Material;
      // In the opaque pass, ahead of everything the land draws there.
      expect(material.transparent).toBe(false);
      expect(material.depthWrite).toBe(false);
      expect(child.renderOrder).toBeLessThan(-1);
    }
  });

  it("thins the stars and drops the nebula in performance mode", () => {
    const full = build(map("globe"));
    const lean = build(map("globe"), true);
    expect(starCount(lean.stars)).toBeLessThan(starCount(full.stars));
    expect(lean.nebulae).toHaveLength(0);
  });

  it("drops the nebula with effects off", () => {
    const off = build(map("globe"), false, false);
    expect(off.nebulae).toHaveLength(0);
    expect(starCount(off.stars)).toBe(starCount(build(map("globe")).stars));
  });

  it("takes the map theme's nebula colours", () => {
    const { nebulae } = build(map("globe", { nebulaColors: ["#00ff00"] }));
    expect(
      new Set(nebulae.map((s) => (s as THREE.Sprite).material.map)).size,
    ).toBe(1);
  });
});
