// A hall on three levels: a guarded platform 32 up with two ramps, and a vehicle bay 32 down. All coordinates are cells of 64 elmos.
import { STEP_H } from "./level-pieces.js";
import { CELL, grow, oct, rect } from "./world.js";

const C = CELL,
  D = C * Math.SQRT1_2,
  RED = "#ff3b30",
  DARK = "#ff0000",
  ALT = "#00ff00",
  HEX = "#0000ff";
const shape = (x, pts, colr, alpha = 1) => {
  x.globalAlpha = alpha;
  x.fillStyle = colr;
  x.beginPath();
  for (const [a, b] of pts) x.lineTo(a * C, b * C);
  x.fill();
  x.globalAlpha = 1;
};

export function levelHall() {
  const R = {
    hall: oct(25, 15, 13, 7, 2),
    north: rect(16, 4, 18, 8),
    upper: oct(17, 2.5, 5, 1.5, 0),
    east: rect(38, 10, 42, 12),
    depot: oct(45, 11, 3, 4, 1),
    south: rect(20, 22, 22, 26),
    stores: oct(21, 28, 5, 2, 1),
  };
  const bay = oct(31.5, 17, 4.5, 3, 1),
    platform = [
      [0, 0],
      [23, 0],
      [23, 10],
      [20, 13],
      [0, 13],
    ];
  const ops = [];
  for (const k of Object.keys(R)) ops.push({ s: "mass", pts: grow(R[k], 2) });
  for (const k of Object.keys(R)) ops.push({ s: "floor", pts: R[k] });
  return {
    size: [50, 32],
    base: "void",
    seed: 21,
    ops,
    slab: 60000,
    plate: 22000,
    topTries: 1200,
    levels: [
      { pts: platform, y: STEP_H },
      { pts: bay, y: -STEP_H },
    ],
    ramps: [
      {
        low: [15, 15],
        dir: [0, -1],
        length: 128,
        width: 128,
        from: 0,
        to: STEP_H,
      },
      {
        low: [23, 13],
        dir: [-1, -1],
        length: 3 * D,
        width: 4 * D,
        from: 0,
        to: STEP_H,
      },
      {
        low: [27, 17],
        dir: [-1, 0],
        length: 128,
        width: 256,
        from: -STEP_H,
        to: 0,
        cut: true,
      },
    ],
    zones(x) {
      shape(x, bay, DARK);
      for (const k of ["north", "east", "depot", "south", "stores"])
        shape(x, R[k], DARK);
      shape(x, oct(31.5, 17, 2.4, 1.6, 0.6), ALT, 0.9);
      for (const [cx, cy, rx, ry] of [
        [36.4, 9.6, 1.3, 1.1],
        [13.6, 20.6, 1.5, 1.2],
      ]) {
        x.fillStyle = HEX;
        x.beginPath();
        x.ellipse(cx * C, cy * C, rx * C, ry * C, 0, 0, 6.2832);
        x.fill();
      }
    },
    props(P, style) {
      P("door-96-open", 17, 8, 0);
      P("door-96-open", 38, 11, 90);
      P("door-96-shut", 21, 22, 0);
      if (style === "flagship") P("medallion-round", 18, 10.6);
      else P("medallion-oct", 18, 10.6);
      P("hatch-big", 31.5, 17);
      for (const [x, z, r] of [
        [12.9, 10.4, 10],
        [35.2, 19.1, 0],
        [34.4, 19.3, 20],
        [12.8, 19.4, 30],
        [37.2, 20.2, -20],
      ])
        P("crates", x, z, r);
      for (const [x, z, r] of [
        [21, 8.6, 0],
        [30.4, 14.5, 0],
        [32.6, 14.5, 0],
      ])
        P("console", x, z, r);
      for (const [x, z] of [
        [18.4, 21.2],
        [28, 9],
        [37.2, 13.4],
      ])
        P("light-post", x, z);
    },
    units: [
      // above
      { name: "vehicle", x: 14.4, z: 10.4, rot: 0 },
      { name: "walker", x: 18.9, z: 12.2, rot: 20 },
      { name: "commander", x: 21, z: 9.9, rot: 60 },
      { name: "light-walker", x: 13, z: 12.2, rot: 0, team: RED },
      { name: "short-vehicle", x: 17.2, z: 12, rot: 15, team: RED },
      // on the ramps
      { name: "vehicle", x: 15, z: 13.7, rot: 0, team: RED },
      { name: "vehicle", x: 21.9, z: 11.9, rot: 45 },
      { name: "vehicle", x: 26, z: 15.8, rot: 90 },
      { name: "commander", x: 26.1, z: 18.4, rot: 80, team: RED },
      // on the main floor
      { name: "commander", x: 19, z: 16.6, rot: 10, team: RED },
      { name: "light-walker", x: 17.6, z: 13.7, rot: 0, team: RED },
      { name: "light-walker", x: 18.6, z: 13.8, rot: 0 },
      { name: "vehicle", x: 21.4, z: 17.8, rot: 70 },
      { name: "walker", x: 30, z: 12.9, rot: 0, team: RED },
      { name: "short-vehicle", x: 34, z: 13.2, rot: 90 },
      { name: "light-walker", x: 30.6, z: 21, rot: 180 },
      // in the bay
      { name: "long-vehicle", x: 29.1, z: 18.8, rot: 90 },
      { name: "long-vehicle", x: 34.6, z: 16.4, rot: 0, team: RED },
      { name: "light-walker", x: 29, z: 14.7, rot: 0, team: RED },
      { name: "walker", x: 32, z: 19.4, rot: 180 },
    ],
  };
}
