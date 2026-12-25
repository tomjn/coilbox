import * as THREE from "three";
import { expect, it } from "vitest";
import { waterRipples } from "./waterRipples";

it("turns the light on the water and never lifts it over low land", () => {
  const water = new THREE.PlaneGeometry(100, 100, 40, 40);
  water.rotateX(-Math.PI / 2);
  const { position, normal } = water.attributes;
  const places = position.array.slice();
  const ripple = waterRipples(water);
  ripple(1);
  const first = normal.array.slice();
  ripple(1.5);
  expect(position.array).toEqual(places);
  expect(normal.array).not.toEqual(first);
  for (let i = 0; i < normal.count; i++)
    expect(normal.getY(i)).toBeGreaterThan(0.99);
});
