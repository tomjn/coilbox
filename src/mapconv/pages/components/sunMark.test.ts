import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { markUnder } from "./sunMark";

const VIEW = { left: 100, top: 50, right: 700, bottom: 650 };
/** In the top right corner of the view. */
const BOX = { left: 580, top: 60, right: 690, bottom: 120 };

/** Looks at the middle from 100 away, with 100 to each side of it in view, so one is 3
 *  pixels. */
function camera() {
  const made = new THREE.PerspectiveCamera(90, 1, 1, 1000);
  made.position.set(0, 0, 100);
  made.updateMatrixWorld();
  return made;
}
const under = (x: number, y: number, z = 0) =>
  markUnder(new THREE.Vector3(x, y, z), camera(), VIEW, BOX);

describe("markUnder", () => {
  it("knows a disc behind the box, and one that only touches it", () => {
    expect(under(80, 85)).toBe(true);
    // The box ends at 120, and the disc reaches 6 pixels from its middle, at 125 and 128.
    expect(under(80, 75)).toBe(true);
    expect(under(80, 74)).toBe(false);
  });

  it("is false for a disc elsewhere, or behind the camera", () => {
    expect(under(0, 0)).toBe(false);
    expect(under(-80, -85, 200)).toBe(false);
  });
});
