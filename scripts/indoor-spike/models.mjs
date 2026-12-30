// The models of the test room, from the pieces of scripts/indoor-kit, as .s3o files with
// their feature definitions and the texture sheet as an engine reads it.
import { readFileSync, writeFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import * as THREE from "three";
import { buildPiece, setPanels } from "../indoor-kit/parts.js";
import { PIECES, PROFS } from "../indoor-kit/pieces.js";
import { png, s3o } from "./files.mjs";
import { FORWARD, features } from "./layout.mjs";

const DATA = new URL("../indoor-kit/data/", import.meta.url).pathname;

// ---------------- pieces of this map alone ----------------
const box = (w, d, y0, y1, side, more = {}) => ({
  g: "prism",
  shape: ["box", w, d],
  y: [y0, y1],
  side,
  ...more,
});
const post = (x, w) => [
  {
    g: "prism",
    shape: ["cbox", w, 46, 4],
    y: [0, 66],
    c: 3.5,
    side: "buttress",
    top: "cap",
    taper: [1, 0.88],
    pos: [x, 0, 0],
    sideFit: true,
  },
  {
    g: "prism",
    shape: ["cbox", w + 5, 52, 4],
    y: [0, 11],
    c: 2.5,
    side: "trim-dark",
    pos: [x, 0, 0],
  },
];
const frame = (clear, hall) => {
  const w = (hall - clear) / 2;
  const x = clear / 2 + w / 2;
  return [
    ...post(-x, w),
    ...post(x, w),
    box(clear, 40, 0, 0.9, "trim", { top: "trim-dark", c: 0.5 }),
    ...[20, -20].map((z) =>
      box(clear, 5, 0, 1.3, "hazard", { top: "hazard", pos: [0, 0, z] }),
    ),
  ];
};
const leaves = (thick) =>
  [-24, 24].map((x) =>
    box(48, thick, 0, 54, "door-blast", {
      c: 2,
      top: "trim",
      sideFit: true,
      pos: [x, 0, 0],
    }),
  );
/** Moves a piece so that its origin is in front of it. */
const forward = (parts, dz = 0) =>
  parts.map((p) => ({
    ...p,
    pos: [p.pos?.[0] ?? 0, p.pos?.[1] ?? 0, (p.pos?.[2] ?? 0) - FORWARD + dz],
  }));
const own = (name, size, parts) => {
  PIECES[name] = { size, parts };
};
own("frame-96", [128, 66, 52], frame(96, 128));
own("leaf-14", [96, 54, 14], leaves(14));
own("shut-14", [128, 66, 52], forward([...frame(96, 128), ...leaves(14)]));
// The ridge under this one is 40 wide with its slopes, from 24 north of the door's line to 16
// south of it.
own(
  "shut-40",
  [128, 66, 52],
  [...forward(frame(96, 128)), ...forward(leaves(40), -4)],
);
for (const height of [16, 24])
  own(
    `sill-${height}`,
    [128, 66, 52],
    [
      ...forward(frame(96, 128)),
      ...forward([
        box(96, 18, 0, height + 2, "trim-face", { c: 2, top: "hazard" }),
      ]),
    ],
  );
own("door-320-open", [384, 66, 52], frame(320, 384));
own(
  "fence",
  [128, 40, 32],
  [
    box(128, 32, 0, 12, "trim-dark", { c: 3 }),
    box(120, 16, 12, 40, "trim-face", { c: 3, top: "grille-strip" }),
    // One end is marked, so that a picture shows which way it faces.
    box(12, 28, 12, 34, "hazard", { c: 2, pos: [52, 0, 0] }),
  ],
);

// ---------------- pictures ----------------
/** Reads a PNG of 8 bits a channel, without interlace. */
export function readPng(path) {
  const file = readFileSync(path);
  const w = file.readUInt32BE(16);
  const h = file.readUInt32BE(20);
  const ch = { 0: 1, 2: 3, 6: 4 }[file[25]];
  const parts = [];
  for (let o = 8; o < file.length; ) {
    const long = file.readUInt32BE(o);
    if (file.toString("ascii", o + 4, o + 8) === "IDAT")
      parts.push(file.subarray(o + 8, o + 8 + long));
    o += long + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const line = w * ch;
  const out = new Uint8Array(line * h);
  for (let j = 0; j < h; j++) {
    const filter = raw[j * (line + 1)];
    for (let i = 0; i < line; i++) {
      const o = j * line + i;
      const a = i >= ch ? out[o - ch] : 0;
      const b = j > 0 ? out[o - line] : 0;
      const c = i >= ch && j > 0 ? out[o - line - ch] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const [da, db, dc] = [p - a, p - b, p - c].map(Math.abs);
        add = da <= db && da <= dc ? a : db <= dc ? b : c;
      }
      out[o] = raw[j * (line + 1) + 1 + i] + add;
    }
  }
  return { w, h, ch, data: out };
}

/** Writes the sheet's pictures. The colour gets alpha 0, or the engine paints the piece in
 *  the colour of its team. The second gets alpha 255, and once roughness and once gloss in
 *  its blue. */
export function writeSheet(folder) {
  const widen = (from, to, alpha, blue = (v) => v) => {
    const { w, h, data } = readPng(`${DATA}${from}`);
    const out = new Uint8Array(w * h * 4);
    for (let k = 0; k < w * h; k++) {
      out[k * 4] = data[k * 3];
      out[k * 4 + 1] = data[k * 3 + 1];
      out[k * 4 + 2] = blue(data[k * 3 + 2]);
      out[k * 4 + 3] = alpha;
    }
    png(`${folder}${to}`, out, w, h, true);
    return { w, h, data: out };
  };
  widen("sheet-military-mat.png", "cis_rough.png", 255, (v) => 255 - v);
  widen("sheet-military-mat.png", "cis_gloss.png", 255);
  widen("sheet-normal.png", "cis_normal.png", 255);
  return widen("sheet-military-color.png", "cis_colour.png", 0);
}

// ---------------- models ----------------
/** What the engine reads of a type besides its model. */
const VARIANT = {
  1: { second: "cis_rough.png", keys: "" },
  2: { second: "cis_rough.png", keys: 'cuspbr = "1"' },
  3: {
    second: "cis_rough.png",
    keys: 'cuspbr = "1", normaltex = "unittextures/cis_normal.png"',
  },
  4: {
    second: "cis_gloss.png",
    keys: 'cuspbr = "1", normaltex = "unittextures/cis_normal.png"',
  },
  5: { second: "", keys: "" },
};
/** Props and leaves that units walk round, with their footprints in 16 elmos. */
const BLOCKS = {
  crates: [3, 3],
  console: [3, 1],
  "light-post": [1, 1],
  "leaf-14": [6, 1],
  fence: [8, 2],
};

/** Writes the models that the map uses and gives their definitions. */
export function writeModels(objects) {
  setPanels(JSON.parse(readFileSync(`${DATA}panels.json`, "utf8")));
  const used = new Map();
  for (const f of features)
    used.set(f.type, {
      piece: f.type.replace(/^cis\d?_/, "").replaceAll("_", "-"),
      variant: f.variant ?? 3,
    });
  const models = [];
  for (const [type, { piece, variant }] of used) {
    if (type.length > 31 || /_x|_dead|_heap/.test(type))
      throw new Error(`the name ${type} will not do`);
    const raw = buildPiece(piece, PIECES, PROFS).solid;
    const count = raw.i.length;
    const position = new Float32Array(count * 3);
    const normal = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    raw.i.forEach((v, n) => {
      for (let k = 0; k < 3; k++) {
        position[n * 3 + k] = raw.v[v * 8 + k];
        normal[n * 3 + k] = raw.v[v * 8 + 3 + k];
      }
      uv[n * 2] = raw.v[v * 8 + 6];
      // The kit counts from the bottom of the sheet, the file from the top.
      uv[n * 2 + 1] = 1 - raw.v[v * 8 + 7];
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(position, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
    const { second, keys } = VARIANT[variant];
    const { bytes, box: b } = s3o(
      g,
      { uv, w: 1, h: 1 },
      "cis_colour.png",
      second,
      1,
    );
    writeFileSync(`${objects}${type}.s3o`, bytes);
    const size = [0, 1, 2].map(
      (k) => b.max.getComponent(k) - b.min.getComponent(k),
    );
    const blocks = BLOCKS[piece];
    models.push({ type, piece, variant, size, triangles: count / 3, blocks });
    models.at(-1).definition = `	${type} = {
		description = "${piece}",
		object = "${type}.s3o",
		footprintX = ${blocks?.[0] ?? 2},
		footprintZ = ${blocks?.[1] ?? 2},
		blocking = ${Boolean(blocks)},
		reclaimable = false,
		autoreclaimable = false,
		indestructible = true,
		flammable = false,
		damage = 1000000,
		metal = 0,
		energy = 0,
		upright = true,
		collisionVolumeType = "box",
		collisionVolumeScales = { ${size.map((v) => v.toFixed(1)).join(", ")} },
		collisionVolumeOffsets = { 0, 0, 0 },
		customparams = { ${keys} },
	},`;
  }
  return models;
}

export const definitions = (models) =>
  `-- Pieces of the test room, written by scripts/indoor-spike/build.mjs.
return {
${models.map((m) => m.definition).join("\n")}
}
`;
