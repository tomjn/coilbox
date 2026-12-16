import * as THREE from "three";
import { describe, expect, it } from "vitest";

import type { MapScene3D } from "@/lib/mapScene";
import { pointerOnGround, pointerOnGroundOrEdge } from "./groundCast";

/** A 90 degree camera on a canvas 100 square, one scene unit to the elmo, so
 *  the middle of the canvas looks where the camera does. */
function cast(
  from: [number, number, number],
  to: [number, number, number],
  groundAt: (pos: { x: number; z: number }) => number,
  pointer = pointerOnGround,
) {
  const camera = new THREE.PerspectiveCamera(90, 1, 1, 9000);
  camera.position.set(...from);
  camera.lookAt(...to);
  camera.updateMatrixWorld();
  const handle = {
    camera,
    scale: 1,
    renderer: {
      domElement: {
        getBoundingClientRect: () => ({
          left: 0,
          top: 0,
          width: 100,
          height: 100,
        }),
      },
    },
  } as unknown as MapScene3D;
  return pointer(
    { clientX: 50, clientY: 50 },
    handle,
    new THREE.Raycaster(),
    1024,
    1024,
    groundAt,
  );
}

/** A mesa 300 high against the far edge of the map, on a floor at -50. */
const mesa = ({ z }: { z: number }) => (z < 200 ? 300 : -50);

describe("pointerOnGround", () => {
  it("meets a tall hill at a low angle, where the sea level plane is past the map", () => {
    // Aimed at the mesa's top at z = 100, low enough to cross height 0 far
    // beyond the edge.
    const got = cast([0, 700, 900], [0, 300, -412], mesa);
    expect(got?.x).toBeCloseTo(512, 0);
    expect(got?.z).toBeCloseTo(100, -1);
  });

  it("meets the floor in front of it", () => {
    const got = cast([0, 700, 900], [0, -50, 0], mesa);
    expect(got?.z).toBeCloseTo(512, 0);
  });

  it("looks straight down", () => {
    const got = cast([0, 700, 0], [0, 0, 0], () => 0);
    // Within a few elmos: three.js tips a camera that looks straight down.
    expect(got?.x).toBeCloseTo(512, -1);
    expect(got?.z).toBeCloseTo(512, -1);
  });

  it("meets nothing in the sky or against the side of the map", () => {
    expect(cast([0, 700, 900], [0, 900, 0], mesa)).toBeNull();
    expect(cast([0, 0, 900], [0, 0, 0], () => 100)).toBeNull();
  });
});

describe("pointerOnGroundOrEdge", () => {
  it("meets the hill the same way", () => {
    const got = cast(
      [0, 700, 900],
      [0, 300, -412],
      mesa,
      pointerOnGroundOrEdge,
    );
    expect(got?.z).toBeCloseTo(100, -1);
  });

  it("gives the edge for a pointer past the map", () => {
    const got = cast(
      [0, 700, 900],
      [700, 0, 0],
      () => 0,
      pointerOnGroundOrEdge,
    );
    expect(got?.x).toBeCloseTo(1024, 0);
  });

  it("gives nothing for the sky", () => {
    expect(
      cast([0, 700, 900], [0, 900, 0], mesa, pointerOnGroundOrEdge),
    ).toBeNull();
  });
});
