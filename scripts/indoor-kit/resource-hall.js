// The mining hall: a room with five metal spots and a vent. All layout coordinates are cells of 64 elmos, spots are in elmos.
import { CELL, grow, oct, rect } from "./world.js";

const C = CELL;
const fill = (x, pts, colr, alpha = 1) => {
  x.globalAlpha = alpha;
  x.fillStyle = colr;
  x.beginPath();
  for (const [a, b] of pts) x.lineTo(a * C, b * C);
  x.closePath();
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
const stripes = (x, r, colr, a = 1, step = 0.3) => {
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
const text = (x, s, cx, cy, size, colr, a = 1) => {
  x.save();
  x.translate(cx * C, cy * C);
  x.globalAlpha = a;
  x.fillStyle = colr;
  x.font = `${size}px Impact, "Arial Narrow", sans-serif`;
  x.textAlign = "center";
  x.textBaseline = "middle";
  x.fillText(s, 0, 0);
  x.restore();
};

export function miningHall(groundMarks) {
  const R = {
    hall: oct(23, 15, 10, 6, 2),
    west: oct(6, 15, 3, 4, 1),
    wcor: rect(9, 14, 13, 16),
    ecor: rect(33, 14, 37, 16),
    east: oct(40, 15, 3, 4, 1),
    scor: rect(22, 21, 24, 25),
    south: rect(18, 25, 28, 28),
    ncor: rect(22, 5, 24, 9),
    north: rect(17, 2, 29, 5),
  };
  const ops = [];
  for (const k of Object.keys(R)) ops.push({ s: "mass", pts: grow(R[k], 2) });
  for (const k of Object.keys(R)) ops.push({ s: "floor", pts: R[k] });
  const N = 12 * C,
    S = 18 * C,
    xs = [16.5 * C, 23 * C, 29.5 * C];
  const spots = [
    { kind: "metal", amt: 2, x: xs[0], z: N, trunk: 64 },
    { kind: "metal", amt: 3, x: xs[1], z: N, trunk: 64 },
    { kind: "metal", amt: 3, x: xs[2], z: N, trunk: 64 },
    { kind: "metal", amt: 1, x: xs[0], z: S, q: 2, trunk: 64 },
    { kind: "vent", x: xs[1], z: S, q: 2 },
    { kind: "metal", amt: 2, x: xs[2], z: S, q: 2, trunk: 64 },
  ];
  const gm = groundMarks(spots);
  const layout = {
    size: [46, 30],
    base: "void",
    seed: 12,
    ops,
    slab: 60000,
    plate: 22000,
    topTries: 1200,
    spots,
    zones(x) {
      gm.zones(x);
      fill(x, rect(13.4, 14.5, 32.6, 15.5), "#00ff00", 0.85);
      for (const k of ["wcor", "ecor", "scor", "ncor", "west", "east", "north"])
        fill(x, R[k], "#ff0000");
    },
    paint(x, style) {
      const M = style.paint,
        y = `rgb(${M.yellow.join(",")})`,
        w = `rgb(${M.white.join(",")})`;
      for (const b of [
        [13.1, 14.1, 13.5, 15.9],
        [32.5, 14.1, 32.9, 15.9],
      ])
        stripes(x, b, y, 0.95);
      for (const b of [
        [22.1, 20.5, 23.9, 20.9],
        [22.1, 9.1, 23.9, 9.5],
      ])
        stripes(x, b, y, 0.95);
      const names = ["M1", "M2", "M3", "M4", "G1", "M5"];
      spots.forEach((s, k) => {
        text(
          x,
          names[k],
          s.x / C + (k < 3 ? -1.45 : 1.45),
          k < 3 ? 9.95 : 20.05,
          44,
          w,
          0.9,
        );
      });
      for (const cx of [15.5, 19.75, 26.25, 30.5]) {
        x.save();
        x.translate(cx * C, 15 * C);
        x.globalAlpha = 0.8;
        x.fillStyle = w;
        x.beginPath();
        x.moveTo(-22, -7);
        x.lineTo(6, -7);
        x.lineTo(6, -16);
        x.lineTo(26, 0);
        x.lineTo(6, 16);
        x.lineTo(6, 7);
        x.lineTo(-22, 7);
        x.closePath();
        x.fill();
        x.restore();
      }
    },
    pools(x, style) {
      gm.pools(x);
      const a = style.scene.pool;
      for (const [cx, cy, r, k] of [
        [14, 15, 2.6, 0.4],
        [32, 15, 2.6, 0.4],
        [23, 10, 2.2, 0.35],
        [23, 20, 2.2, 0.35],
        [6, 15, 3, 0.4],
        [40, 15, 3, 0.4],
        [23, 26.5, 3, 0.35],
        [23, 3.5, 3, 0.35],
        [19.75, 15, 2, 0.25],
        [26.25, 15, 2, 0.25],
      ])
        pool(x, cx, cy, r, a, k);
    },
    bay(cat, kind, cx, cy) {
      if (cat !== "wall" || kind !== "o") return null;
      if (
        ((cy > 8.4 && cy < 9.6) || (cy > 20.4 && cy < 21.6)) &&
        cx > 15 &&
        cx < 31
      )
        return ["conduit", "vent", "conduit", "light"][Math.round(cx) % 4];
      return null;
    },
    props(P, style) {
      const dim = style === "dim";
      P("door-96-open", 13, 15, 90);
      P("door-96-open", 33, 15, 90);
      P("door-96-open", 23, 21, 0);
      P(dim ? "door-96-shut" : "door-96-blast", 23, 9, 0);
      for (const [x, y, r] of [
        [14.2, 12.2, 90],
        [31.8, 12.2, -90],
        [14.2, 17.8, 90],
        [31.8, 17.8, -90],
      ])
        P(dim ? "emergency-lamp" : "lamp-mast", x, y, r);
      for (const [x, y, r] of [
        [19.8, 9.9, 0],
        [26.2, 9.9, 0],
        [19.8, 20.1, 180],
        [26.2, 20.1, 180],
      ])
        P("console", x, y, r);
      for (const [x, y, r] of [
        [13.9, 13.3, 20],
        [32.2, 16.7, -30],
        [21.2, 20.2, 10],
        [25, 9.8, 0],
      ])
        P("crates", x, y, r);
      P("hatch", 6, 15);
      P("pad", 40, 15, 22.5);
      P("medallion-oct", 23, 26.5);
      P("hatch", 23, 3.5);
      for (const [x, y] of [
        [4, 12.6],
        [8, 12.6],
        [4, 17.4],
        [8, 17.4],
        [38.4, 12.6],
        [41.6, 17.4],
        [19, 27.3],
        [27, 27.3],
      ])
        P(dim ? "emergency-lamp" : "light-post", x, y);
      for (const [x, y] of [
        [5, 13],
        [7.2, 17],
        [41.4, 13.2],
      ])
        P("crates", x, y, 15);
    },
    units: [],
  };
  // units stand at cells, buildings at elmos
  const buildings = [
    { name: "extractor-4x4", x: xs[0], z: N },
    { name: "extractor-4x4-large", x: xs[1], z: N },
    { name: "extractor-4x4", x: xs[2], z: S },
  ];
  const units = [
    { name: "commander", x: 18.7, z: 16, rot: 215 },
    { name: "light-walker", x: 19.3, z: 15.3, rot: 220 },
    { name: "light-walker", x: 20.2, z: 16, rot: 240 },
    { name: "vehicle", x: 27.4, z: 15, rot: 90 },
    { name: "walker", x: 25.2, z: 14.6, rot: 100 },
    { name: "short-vehicle", x: 11, z: 15, rot: 90 },
    { name: "light-walker", x: 31.4, z: 14.4, rot: 60 },
    { name: "long-vehicle", x: 23, z: 23.4, rot: 0 },
    { name: "light-walker", x: 35, z: 15.3, rot: 90 },
  ];
  return { layout, buildings, units, look: [23 * C, 15.1 * C] };
}
