// Hand-composed layouts. All coordinates are in cells of 64 elmos, x to the right and y down the map.

import { STYLES } from "./styles.mjs";
import { CELL, diag, grow, oct, rect } from "./world.js";

const C = CELL;
const path = (x, pts) => {
  x.beginPath();
  for (const [i, [a, b]] of pts.entries()) {
    if (i) x.lineTo(a * C, b * C);
    else x.moveTo(a * C, b * C);
  }
  x.closePath();
};
const fill = (x, pts, colr, alpha = 1) => {
  x.globalAlpha = alpha;
  x.fillStyle = colr;
  path(x, pts);
  x.fill();
  x.globalAlpha = 1;
};
const blob = (x, cx, cy, rx, ry, colr, alpha = 1, rot = 0) => {
  x.globalAlpha = alpha;
  x.fillStyle = colr;
  x.beginPath();
  x.ellipse(cx * C, cy * C, rx * C, ry * C, rot, 0, 6.2832);
  x.fill();
  x.globalAlpha = 1;
};
const pool = (x, cx, cy, r, colr, a = 1) => {
  const g = x.createRadialGradient(cx * C, cy * C, 0, cx * C, cy * C, r * C);
  g.addColorStop(0, colr);
  g.addColorStop(0.25, colr);
  g.addColorStop(1, "#000");
  x.globalAlpha = a;
  x.fillStyle = g;
  x.fillRect((cx - r) * C, (cy - r) * C, 2 * r * C, 2 * r * C);
  x.globalAlpha = 1;
};
const line = (x, pts, w, colr, a = 1) => {
  x.globalAlpha = a;
  x.strokeStyle = colr;
  x.lineWidth = w;
  x.lineJoin = "miter";
  x.beginPath();
  for (const [i, [p, q]] of pts.entries()) {
    if (i) x.lineTo(p * C, q * C);
    else x.moveTo(p * C, q * C);
  }
  x.stroke();
  x.globalAlpha = 1;
};
const DARK = "#ff0000",
  ALT = "#00ff00",
  HEX = "#0000ff";
const shift = (pts, ox, oy) => pts.map(([a, b]) => [a + ox, b + oy]);

// ============ flagship: a ship section over space ============
function flagship() {
  const OX = 7,
    OY = 3,
    moved = (p) => shift(p, OX, OY);
  const R = {
    engine: oct(9, 33, 5, 4, 2),
    spine: diag(12.5, 30.5, 19.5, 23.5, 1),
    atrium: oct(24, 19, 6, 6, 3),
    gallery: oct(24, 7, 6, 3, 1),
    neck: rect(23, 10, 25, 13),
    east: rect(30, 18, 36, 20),
    reactor: oct(41, 19, 5, 5, 2),
    bow: diag(45, 15, 48, 12, 1),
    bridge: oct(52, 9, 5, 4, 2),
    south: rect(23, 25, 25, 31),
    stasis: oct(24, 34, 7, 3, 1),
    hangar: oct(44, 33, 6, 4, 2),
    drop: rect(40, 24, 42, 29),
    armoury: oct(13, 17, 3, 3, 1),
    west: rect(16, 18, 18, 20),
    link: rect(31, 33, 38, 35),
    aft: rect(14, 33, 17, 35),
  };
  const dark = [
    "engine",
    "spine",
    "east",
    "bow",
    "south",
    "stasis",
    "hangar",
    "drop",
    "west",
    "link",
    "aft",
    "neck",
  ];
  const ops = [];
  for (const k of Object.keys(R))
    ops.push({ s: "mass", pts: moved(grow(R[k], 2)) });
  ops.push(
    {
      s: "mass",
      pts: moved([
        [58, 4],
        [62, 7],
        [62, 11],
        [58, 14],
      ]),
    },
    {
      s: "mass",
      pts: moved([
        [0, 28],
        [3, 28],
        [3, 38],
        [0, 38],
      ]),
    },
  );
  ops.push(
    {
      s: "mass",
      pts: moved([
        [30, 2],
        [36, 2],
        [40, 6],
        [40, 12],
        [32, 12],
      ]),
    },
    {
      s: "mass",
      pts: moved([
        [4, 21],
        [9, 21],
        [9, 27],
        [6, 27],
      ]),
    },
  );
  for (const k of Object.keys(R)) ops.push({ s: "floor", pts: moved(R[k]) });
  ops.push({ s: "void", pts: moved(oct(41, 19, 2, 2, 1)) });
  ops.push({ s: "void", pts: moved(rect(50, 31, 54, 35)) });
  return {
    size: [72, 46],
    base: "void",
    seed: 3,
    ops,
    slab: 90000,
    plate: 26000,
    zones(x) {
      x.globalCompositeOperation = "lighter";
      for (const k of dark) fill(x, moved(R[k]), DARK);
      // hex fields breaking up the edges of the light rooms
      for (const [cx, cy, rx, ry] of [
        [19.4, 14.6, 2.3, 1.7],
        [28.8, 23.6, 2.2, 1.8],
        [19.2, 6, 1.6, 2.2],
        [29.4, 8.4, 1.6, 1.4],
        [37.4, 15.6, 2, 1.8],
        [45, 22.6, 1.8, 1.6],
        [55.6, 7, 1.6, 2.4],
        [12, 30.4, 1.8, 1.4],
        [20, 35.6, 2.6, 1.2],
        [47.6, 30.4, 2.2, 1.3],
      ])
        blob(x, cx + OX, cy + OY, rx, ry, HEX);
      // walkways and thresholds in a second metal
      for (const p of [
        rect(23.3, 10.4, 24.7, 12.6),
        rect(23.3, 25.4, 24.7, 30.6),
        rect(30.4, 18.3, 35.6, 19.7),
        rect(40.3, 24.4, 41.7, 28.6),
        rect(16.3, 18.3, 17.7, 19.7),
        rect(31.4, 33.3, 37.6, 34.7),
        rect(14.3, 33.3, 16.7, 34.7),
      ])
        fill(x, moved(p), ALT, 0.85);
      x.globalAlpha = 0.9;
      x.strokeStyle = ALT;
      x.lineWidth = 14;
      x.beginPath();
      x.arc((24 + OX) * C, (19 + OY) * C, 3.2 * C, 0, 6.2832);
      x.stroke();
      x.beginPath();
      x.arc((41 + OX) * C, (19 + OY) * C, 3.9 * C, 0, 6.2832);
      x.stroke();
      x.lineWidth = 10;
      x.beginPath();
      x.arc((52 + OX) * C, (9 + OY) * C, 2.6 * C, 0, 6.2832);
      x.stroke();
      x.globalAlpha = 1;
    },
    pools(x, style) {
      const a = style.scene.pool,
        b = style.scene.pool2;
      for (const [cx, cy, r, k] of [
        [24, 19, 5.2, 0.5],
        [24, 7, 4, 0.4],
        [52, 9, 4, 0.45],
        [9, 33, 3.6, 0.3],
        [24, 34, 3, 0.25],
        [18, 34, 2.4, 0.25],
        [30, 34, 2.4, 0.25],
        [44, 33, 4, 0.3],
        [13, 17, 2.6, 0.4],
        [16, 27, 2, 0.3],
        [33, 19, 2, 0.3],
        [24, 28, 2, 0.3],
      ])
        pool(x, cx + OX, cy + OY, r, a, k);
      for (const [cx, cy, r, k] of [
        [41, 19, 5, 0.75],
        [24, 19, 2, 0.5],
        [52, 9, 1.8, 0.5],
        [9, 33, 2.4, 0.6],
        [49.6, 33, 2, 0.4],
      ])
        pool(x, cx + OX, cy + OY, r, b, k);
    },
    bay(cat, kind, cx) {
      if (cat === "edge" && cx - OX > 46) return "barrier";
      if (cat === "edge") return kind === "d" ? "d-low" : "low";
      return null;
    },
    props(place) {
      const P = (n, x, y, r = 0, h = 0, tilt) =>
        place(n, x + OX, y + OY, r, h, tilt);
      P("medallion-grand", 24, 19);
      P("medallion-oct", 52, 9, 45);
      P("medallion-round", 24, 7.2);
      P("medallion-oct", 44.6, 33, 0);
      P("ring-set", 9, 33);
      P("core", 41, 19, 22.5, 6);
      for (const [x, y, r] of [
        [24, 11.5, 0],
        [24, 28, 0],
        [41, 26.5, 0],
      ])
        P("door-96-barrier", x, y, r);
      for (const [x, y] of [
        [33, 19],
        [17, 19],
        [34.5, 34],
        [15.5, 34],
      ])
        P("door-96-open", x, y, 90);
      for (let i = 0; i < 6; i++) {
        P("stasis-cell", 19.5 + i * 1.8, 32.2);
        P("stasis-cell", 19.5 + i * 1.8, 35.8);
        P("pad", 19.5 + i * 1.8, 34);
      }
      for (const [x, y] of [
        [19.6, 5.6],
        [21, 8.6],
        [27, 8.6],
        [28.4, 5.6],
      ]) {
        P("pad", x, y);
        P("stasis-cell", x, y);
      }
      for (const [x, y, r] of [
        [49, 7, 60],
        [50.4, 5.8, 20],
        [53.6, 5.8, -20],
        [55, 7, -60],
      ])
        P("console", x, y, r);
      for (const [x, y] of [
        [20.6, 15.6],
        [27.4, 15.6],
        [20.6, 22.4],
        [27.4, 22.4],
        [38, 16],
        [44, 16],
        [38, 22],
        [44, 22],
        [11.2, 15.2],
        [14.8, 18.8],
        [6.2, 31],
        [6.2, 35],
        [40, 31],
        [40, 35],
        [48.4, 30.6],
        [48.4, 35.4],
      ])
        P("light-post", x, y);
      for (const [x, y] of [
        [12.4, 15.4],
        [13.6, 15.4],
        [11.4, 18.4],
      ])
        P("crates", x, y, 20);
      P("grille", 46, 33);
      P("grille", 44, 33);
      P("hatch", 13, 17.6);
      // outside
      for (const y of [29.6, 33, 36.4]) P("engine", 1.2, y, 180, -4);
      P("engine", 5.6, 23.4, 180, -4);
      // fins: the root sits on the hull edge, the blade sweeps outward
      for (const [n, x, y, r] of [
        ["fin", 14, 38.6, -100],
        ["fin-r", 21, 39.4, -80],
        ["fin", 34, 39.4, -100],
        ["fin-r", 41, 39.4, -80],
        ["fin", 52.4, 37, -40],
        ["fin-r", 16, 11.6, 130],
        ["fin", 6, 26.4, 150],
        ["fin-r", 21.6, 2.4, 100],
        ["fin", 30, 2.2, 80],
        ["fin-r", 56.6, 2.6, 60],
        ["fin", 59.6, 15, -30],
        ["fin-r", 43.6, 8, 60],
      ])
        P(n, x, y, r, 14);
      P("dome", 61.2, 9, 0, 24);
      P("dome", 35.4, 6.6, 0, 30);
      P("dock-arm", 50.6, 33, 0, 0);
    },
    units: [
      { name: "commander", x: 24 + OX, z: 21.6 + OY, rot: 20 },
      { name: "vehicle", x: 22.4 + OX, z: 17.2 + OY, rot: 120 },
      { name: "long-vehicle", x: 26.4 + OX, z: 17 + OY, rot: 200 },
      { name: "light-walker", x: 21.5 + OX, z: 20.5 + OY, rot: 60 },
      { name: "light-walker", x: 22.3 + OX, z: 21.4 + OY, rot: 80 },
      { name: "walker", x: 26 + OX, z: 21.2 + OY, rot: -40 },
      {
        name: "crawler",
        x: 38.6 + OX,
        z: 18 + OY,
        rot: 90,
        team: "#ff3b30",
      },
      {
        name: "short-vehicle",
        x: 39 + OX,
        z: 20.6 + OY,
        rot: 120,
        team: "#ff3b30",
      },
      {
        name: "vehicle",
        x: 43.6 + OX,
        z: 17 + OY,
        rot: 250,
        team: "#ff3b30",
      },
      { name: "long-vehicle", x: 44 + OX, z: 32 + OY, rot: 90 },
      {
        name: "heavy-commander",
        x: 9 + OX,
        z: 33 + OY,
        rot: 70,
        team: "#ff3b30",
      },
    ],
    center: [36, 23],
    OX,
    OY,
  };
}

// ============ military base: a bunker on a mesa, with decks out over a chasm ============
const inPts = (pts, x, y) => {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i],
      [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
      c = !c;
  }
  return c;
};
const stripes = (x, r, colr, a = 1, step = 0.5) => {
  // hazard chevrons inside a rectangle [x0,y0,x1,y1] in cells
  x.save();
  x.beginPath();
  x.rect(r[0] * C, r[1] * C, (r[2] - r[0]) * C, (r[3] - r[1]) * C);
  x.clip();
  x.globalAlpha = a;
  x.fillStyle = colr;
  const hgt = (r[3] - r[1]) * C;
  for (let u = r[0] * C - hgt; u < r[2] * C + hgt; u += step * C * 2) {
    x.beginPath();
    x.moveTo(u, r[3] * C);
    x.lineTo(u + hgt, r[1] * C);
    x.lineTo(u + hgt + step * C, r[1] * C);
    x.lineTo(u + step * C, r[3] * C);
    x.closePath();
    x.fill();
  }
  x.restore();
};
const text = (x, s, cx, cy, size, colr, a = 1, rot = 0) => {
  x.save();
  x.translate(cx * C, cy * C);
  x.rotate(rot);
  x.globalAlpha = a;
  x.fillStyle = colr;
  x.font = `${size}px Impact, "Arial Narrow", sans-serif`;
  x.textAlign = "center";
  x.textBaseline = "middle";
  x.fillText(s, 0, 0);
  x.restore();
};
function military() {
  const R = {
    bay: oct(27, 22, 7, 5, 2),
    mag: oct(28, 9, 4, 3, 1),
    neck: rect(27, 12, 29, 17),
    gate: rect(16, 20, 20, 24),
    east: rect(34, 22, 36, 24),
  };
  const DECK = {
    hub: oct(45, 23, 5, 4, 1),
    command: oct(46, 10, 6, 4, 2),
    gen: oct(58, 25, 4, 4, 2),
    south: oct(45, 36, 6, 4, 2),
    pad: oct(8, 14, 4, 4, 2),
    comms: oct(58, 10, 3, 3, 1),
    fuel: oct(31, 36, 4, 3, 1),
  };
  const BR = {
    b1: rect(36, 22, 40, 24),
    b2: rect(45, 14, 47, 19),
    b3: rect(50, 23, 54, 25),
    b4: rect(44, 27, 46, 32),
    b5: diag(55, 28, 50, 33, 1),
    b6: rect(52, 9, 55, 11),
    b7: rect(35, 35, 39, 37),
    b8: rect(30, 29, 32, 33),
  };
  const rock = [
    [0, 3],
    [12, 2],
    [18, 7],
    [20, 12],
    [18, 16],
    [18, 28],
    [20, 33],
    [17, 40],
    [12, 46],
    [0, 46],
  ];
  const ops = [{ s: "rock", pts: rock }];
  for (const k of Object.keys(R)) ops.push({ s: "mass", pts: grow(R[k], 2) });
  ops.push({ s: "mass", pts: rect(22, 13, 34, 16) });
  ops.push(
    {
      s: "mass",
      pts: [
        [36, 16],
        [38, 18],
        [38, 20],
        [36, 20],
      ],
    },
    {
      s: "mass",
      pts: [
        [36, 26],
        [38, 26],
        [38, 28],
        [36, 30],
      ],
    },
  );
  R.sdoor = rect(30, 27, 32, 29);
  for (const k of Object.keys(R)) ops.push({ s: "floor", pts: R[k] });
  for (const k of Object.keys(DECK)) ops.push({ s: "floor", pts: DECK[k] });
  for (const k of Object.keys(BR)) ops.push({ s: "floor", pts: BR[k] });
  ops.push({ s: "rock", pts: rect(14, 19, 16, 25) });
  const bridges = Object.values(BR);
  return {
    size: [72, 46],
    base: "void",
    seed: 9,
    ops,
    slab: 60000,
    plate: 22000,
    topTries: 1400,
    rock,
    rockKeep: [rect(11, 17, 20, 27), grow(DECK.pad, 2)],
    zones(x) {
      x.globalCompositeOperation = "lighter";
      for (const k of [
        "hub",
        "command",
        "gen",
        "south",
        "pad",
        "mag",
        "neck",
        "comms",
        "fuel",
        "sdoor",
      ])
        fill(x, DECK[k] || R[k], DARK);
      for (const k of Object.keys(BR)) fill(x, BR[k], DARK);
      // parking bays and a lane in the vehicle bay, as darker deck plate
      for (const p of [
        rect(21, 18, 24, 21),
        rect(24.5, 18, 27.5, 21),
        rect(28, 18, 31, 21),
        rect(22, 25.4, 33, 26.6),
      ])
        fill(x, p, DARK, 0.8);
      fill(x, rect(16, 20, 20, 24), ALT, 0.8);
      fill(x, rect(34, 22, 36, 24), ALT, 0.8);
      // inlaid plates on the decks
      for (const p of [
        oct(45, 23, 2.6, 2, 1),
        oct(46, 10, 3, 2, 1),
        oct(45, 36, 4, 2, 1),
        rect(55.4, 22.4, 60.6, 27.6),
      ])
        fill(x, p, ALT, 0.9);
      for (const [cx, cy, rx, ry] of [
        [41.6, 11.6, 1.6, 2],
        [50.4, 8.6, 1.4, 1.2],
        [40.6, 37.4, 1.6, 1.4],
        [49.6, 38.4, 1.6, 1.2],
        [42, 25.6, 1.4, 1.2],
        [22, 25, 1.6, 1.2],
        [32.4, 19, 1.4, 1.2],
      ])
        blob(x, cx, cy, rx, ry, HEX);
    },
    paint(x, style) {
      const M = style.paint,
        y = `rgb(${M.yellow.join(",")})`,
        w = `rgb(${M.white.join(",")})`;
      // vehicle bay: bay outlines, numbers, lane arrows, insignia
      for (const [i, p] of [
        rect(21, 18, 24, 21),
        rect(24.5, 18, 27.5, 21),
        rect(28, 18, 31, 21),
      ].entries()) {
        line(x, [p[3], p[0], p[1], p[2]], 7, y, 0.95);
        text(x, `0${i + 1}`, p[0][0] + 1.5, 19.3, 86, w, 0.9);
      }
      for (const cx of [23, 26, 29, 32]) {
        x.save();
        x.translate(cx * C, 26 * C);
        x.globalAlpha = 0.85;
        x.fillStyle = w;
        x.beginPath();
        x.moveTo(-26, -9);
        x.lineTo(6, -9);
        x.lineTo(6, -20);
        x.lineTo(30, 0);
        x.lineTo(6, 20);
        x.lineTo(6, 9);
        x.lineTo(-26, 9);
        x.closePath();
        x.fill();
        x.restore();
      }
      stripes(x, [16.2, 20.1, 16.9, 23.9], y, 0.95);
      stripes(x, [19.1, 20.1, 19.8, 23.9], y, 0.95);
      stripes(x, [34.1, 22.1, 34.6, 23.9], y, 0.95, 0.3);
      // insignia: ring, chevrons, bar
      x.save();
      x.translate(31.2 * C, 23.4 * C);
      x.globalAlpha = 0.9;
      x.strokeStyle = w;
      x.lineWidth = 9;
      x.beginPath();
      x.arc(0, 0, 70, 0, 6.2832);
      x.stroke();
      for (let i = 0; i < 3; i++) {
        x.fillStyle = i === 0 ? y : w;
        x.beginPath();
        const yy = -38 + i * 22;
        x.moveTo(-42, yy + 18);
        x.lineTo(0, yy - 8);
        x.lineTo(42, yy + 18);
        x.lineTo(42, yy + 30);
        x.lineTo(0, yy + 4);
        x.lineTo(-42, yy + 30);
        x.closePath();
        x.fill();
      }
      x.restore();
      // zone borders on the decks, wide and worn
      line(
        x,
        [...oct(45, 23, 4.3, 3.3, 1.7), oct(45, 23, 4.3, 3.3, 1.7)[0]],
        6,
        y,
        0.8,
      );
      line(
        x,
        [...oct(45, 36, 5.3, 3.3, 1.7), oct(45, 36, 5.3, 3.3, 1.7)[0]],
        6,
        w,
        0.7,
      );
      text(x, "C2", 46, 12.6, 90, w, 0.85);
      text(x, "G4", 58, 28.2, 60, w, 0.85);
      text(x, "S3", 41.8, 34, 70, w, 0.85);
      for (const b of [
        [36.2, 22.1, 36.8, 23.9],
        [39.2, 22.1, 39.8, 23.9],
        [45.1, 14.2, 46.9, 14.8],
        [45.1, 18.2, 46.9, 18.8],
        [50.2, 23.1, 50.8, 24.9],
        [53.2, 23.1, 53.8, 24.9],
        [44.1, 27.2, 45.9, 27.8],
        [44.1, 31.2, 45.9, 31.8],
      ])
        stripes(x, b, y, 0.95, 0.3);
      // landing pad on the mesa
      x.save();
      x.translate(8 * C, 14 * C);
      x.globalAlpha = 0.9;
      x.strokeStyle = y;
      x.lineWidth = 12;
      x.beginPath();
      x.arc(0, 0, 3 * C, 0, 6.2832);
      x.stroke();
      x.strokeStyle = w;
      x.lineWidth = 7;
      x.beginPath();
      x.arc(0, 0, 1.5 * C, 0, 6.2832);
      x.stroke();
      for (let i = 0; i < 4; i++) {
        x.rotate(Math.PI / 2);
        x.fillStyle = w;
        x.beginPath();
        x.moveTo(-22, -2.9 * C);
        x.lineTo(22, -2.9 * C);
        x.lineTo(0, -2.2 * C);
        x.closePath();
        x.fill();
      }
      x.restore();
      text(x, "7", 8, 14, 110, w, 0.9);
      // road from the pad to the gate, on the rock
      line(
        x,
        [
          [12, 15.6],
          [14.6, 20.4],
          [16, 20.4],
        ],
        5,
        w,
        0.5,
      );
      line(
        x,
        [
          [11, 17.4],
          [13.6, 23.6],
          [16, 23.6],
        ],
        5,
        w,
        0.5,
      );
    },
    pools(x, style) {
      const a = style.scene.pool,
        b = style.scene.pool2;
      for (const [cx, cy, r, k] of [
        [22.5, 19.5, 2.6, 0.5],
        [26, 19.5, 2.6, 0.5],
        [29.5, 19.5, 2.6, 0.5],
        [27, 25, 4, 0.35],
        [18, 22, 3, 0.5],
        [28, 9, 3, 0.4],
        [45, 23, 3.4, 0.4],
        [45, 36, 4, 0.4],
        [8, 14, 4.6, 0.35],
        [38, 23, 2, 0.4],
        [46, 16.5, 2, 0.4],
        [45, 29.5, 2, 0.4],
        [52, 24, 2, 0.4],
        [52.5, 30.5, 2.4, 0.4],
        [14, 22, 3, 0.3],
      ])
        pool(x, cx, cy, r, a, k);
      for (const [cx, cy, r, k] of [
        [46, 8, 3.6, 0.5],
        [58, 25, 3.4, 0.6],
        [31.6, 26, 1.6, 0.3],
      ])
        pool(x, cx, cy, r, b, k);
    },
    bay(cat, kind, cx, cy) {
      if (cat !== "edge") return null;
      for (const b of bridges)
        if (inPts(grow(b, 0.2), cx, cy))
          return kind === "d" ? "d-rail" : "rail";
      if (inPts(grow(DECK.pad, 1), cx, cy))
        return kind === "d" ? "d-low" : "low";
      return null;
    },
    props(place, style) {
      const P = place,
        lab = style === "research",
        dim = style === "dim";
      P("door-192-blast", 18, 22, 90);
      P("door-96-open", 35, 23, 90);
      P(dim ? "door-96-shut" : "door-96-blast", 28, 14.5, 0);
      P("gantry", 26, 19.5, 0);
      P("door-96-open", 31, 28, 0);
      P("roof-antenna", 58, 10, 0);
      P("roof-antenna", 59.4, 8.6, 0);
      P("console", 57, 8.4, 30);
      for (const [x, y, r] of [
        [38, 21.2, 0],
        [38, 24.8, 0],
        [52, 22.2, 0],
        [47.8, 16.5, 90],
        [43.2, 29.5, 90],
        [37, 37.8, 0],
        [53.5, 12, 0],
      ])
        P("pipe-span", x, y, r, -34);
      for (const [x, y] of [
        [29.6, 35],
        [32.4, 35],
        [29.6, 37],
        [32.4, 37],
      ])
        P(lab ? "tank-big" : "crates", x, y, 0);
      P("hatch-big", 30.5, 23.4 + 0, 0, 0.02);
      P("ring-set", 58, 25);
      P(lab ? "medallion-round" : "pad", 45, 23, 22.5);
      P("hatch", 45, 36);
      for (const [x, y, r] of [
        [25.4, 7.2, 0],
        [26.6, 7.2, 0],
        [29.4, 7.2, 0],
        [30.6, 7.2, 0],
        [25, 10.6, 90],
        [31, 10.6, 90],
      ])
        P(lab ? "server" : "ammo-rack", x, y, r);
      for (const [x, y, r] of [
        [27.4, 10.8, 10],
        [21.6, 23.6, 80],
        [33.2, 20.4, 30],
        [41.4, 37.6, -20],
        [48.8, 34.2, 40],
        [42.6, 21, 0],
      ])
        P("crates", x, y, r);
      for (const [x, y, r] of [
        [43.6, 8, 20],
        [46, 7.4, 0],
        [48.4, 8, -20],
      ])
        P("console", x, y, r);
      if (lab) {
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * 6.2832 + 0.39;
          if (i === 5 || i === 6) continue;
          P(
            "lab-panel",
            58 + Math.cos(a) * 2.9,
            25 + Math.sin(a) * 2.9,
            (-a * 180) / Math.PI + 90 + 180,
          );
        }
        P("holo-table", 46, 11);
        for (const [x, y] of [
          [42, 35],
          [44, 38.6],
          [48, 38.6],
          [46.4, 33.6],
        ])
          P("tank-big", x, y);
      } else {
        for (const [x, y] of [
          [56.2, 23.2],
          [59.8, 23.2],
          [56.2, 26.8],
          [59.8, 26.8],
        ])
          P("lamp-mast", x, y, x < 58 ? 90 : -90);
      }
      for (const [x, y, r] of [
        [20.6, 24.6, 0],
        [33.4, 24.6, 180],
        [20.6, 19.2, 0],
        [41, 23, 90],
        [49, 23, -90],
      ])
        P(dim ? "emergency-lamp" : "lamp-mast", x, y, r);
      for (const [x, y] of [
        [3.6, 9.6],
        [12.4, 9.6],
        [3.6, 18.4],
        [12.4, 18.4],
        [15, 27],
        [15, 17.4],
      ])
        P("pylon", x, y);
      for (const [x, y, r] of [
        [23, 26.9, 0],
        [25, 26.9, 0],
        [27, 26.9, 0],
        [42.6, 38.4, 0],
      ])
        P("cable-trunk", x, y, r);
      P("grille", 46, 37.6);
      P("grille", 44, 37.6);
      P("grating", 45, 16.5);
      P("grating", 45, 29.5);
      if (dim) {
        P("hull-plate-d", 26, 23, 30, 6, [14, 30, 8]);
        P("hull-plate-f", 44, 24.6, 100, 4, [-10, 100, 12]);
        P("crates", 37, 23, 50);
      }
    },
    units: [
      { name: "vehicle", x: 22.5, z: 19.5, rot: 0 },
      { name: "long-vehicle", x: 26, z: 19.6, rot: 0 },
      { name: "vehicle", x: 29.5, z: 19.5, rot: 0 },
      { name: "commander", x: 27, z: 23.6, rot: 30 },
      { name: "light-walker", x: 24.6, z: 24, rot: 90 },
      { name: "light-walker", x: 25.4, z: 24.8, rot: 70 },
      { name: "walker", x: 29, z: 24.6, rot: 110 },
      { name: "short-vehicle", x: 37.6, z: 23, rot: 90 },
      { name: "light-walker", x: 31.6, z: 21.6, rot: 200 },
      { name: "crawler", x: 23, z: 22.6, rot: 40 },
      { name: "walker", x: 32.6, z: 25.2, rot: 90 },
      { name: "crawler", x: 44, z: 22, rot: -60, team: "#ff3b30" },
      { name: "vehicle", x: 46.4, z: 24, rot: -90, team: "#ff3b30" },
      { name: "light-walker", x: 45.6, z: 21.4, rot: -80, team: "#ff3b30" },
      { name: "commander", x: 46, z: 10.6, rot: 180, team: "#ff3b30" },
      { name: "long-vehicle", x: 8, z: 14, rot: 60 },
      { name: "heavy-commander", x: 45, z: 36, rot: 20, team: "#ff3b30" },
    ],
    center: [33, 23],
  };
}

export const LAYOUTS = { flagship: flagship(), military: military() };
export { STYLES };
