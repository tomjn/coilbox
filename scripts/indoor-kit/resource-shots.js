// The pictures of the metal spots and vents. shots.js adds them to its own, so render.html?shot=<name> runs one.
import * as THREE from "three";
import { label, stage } from "./page.js";
import { Batch, buildPiece, setPanels } from "./parts.js";
import { PROFS } from "./pieces.js";
import { miningHall } from "./resource-hall.js";
import {
  CLAMP_AT,
  CLEAR,
  HEADS,
  RESOURCE_PIECES,
  STACKS,
} from "./resource-pieces.js";
import {
  addBuildings,
  addUnits,
  backdrop,
  buildWorld,
  featureMaterial,
  fxMaterial,
  lightScene,
  loadKit,
  loadTex,
  makeRenderer,
  render,
} from "./scene.js";
import { CELL, rect } from "./world.js";

const C = CELL;
const Q = new URLSearchParams(location.search);
const num = (k, d) => Number(Q.get(k) || d);
const pickStyle = () => Q.get("style") || "military";

// ---------- the resource sheet and its pieces ----------
// A spot takes its surfaces from two sheets. The resource sheet's panels are moved two sheets to the right, so
// a triangle's u tells which sheet it belongs to, and its pictures repeat, so that the moved u still reads them.
const APART = 2;
let ready = false;
const sheets = {};
async function loadResources(style) {
  if (!ready) {
    const kit = await loadKit(),
      own = await (await fetch("data/resource-panels.json")).json(),
      panels = { ...kit.panels };
    for (const [n, p] of Object.entries(own.panels))
      panels[n] = { ...p, x: p.x + APART * own.elmos };
    setPanels({ elmos: kit.elmos, panels });
    ready = true;
  }
  if (!sheets[style]) {
    const s = {
      color: await loadTex(`data/resource-sheet-${style}-color.png`, true),
      mat: await loadTex(`data/resource-sheet-${style}-mat.png`),
      normal: await loadTex("data/resource-sheet-normal.png"),
    };
    for (const t of Object.values(s)) t.wrapS = THREE.RepeatWrapping;
    sheets[style] = s;
  }
  return sheets[style];
}
// Splits a mesh into the triangles of the kit's sheet and those of the resource sheet.
function bySheet(geometry) {
  const uv = geometry.getAttribute("uv"),
    ix = geometry.index.array,
    out = [[], []];
  for (let k = 0; k < ix.length; k += 3)
    out[uv.getX(ix[k]) >= APART ? 1 : 0].push(ix[k], ix[k + 1], ix[k + 2]);
  return out.map((i) => {
    const g = new THREE.BufferGeometry();
    for (const n of ["position", "normal", "uv"])
      g.setAttribute(n, geometry.getAttribute(n));
    g.setIndex(i);
    return g;
  });
}
const piece = (n) => buildPiece(n, RESOURCE_PIECES, PROFS);
const turn = (x, z, q) => {
  for (let i = 0; i < q; i++) [x, z] = [-z, x];
  return [x, z];
};

// Adds one spot. s: { kind: "metal" | "vent", amt: 1..3, x, z (elmos), q: quarter turns, plume, trunk: elmos of feed trunk running out of the back }
function addSpot(batch, s) {
  const q = s.q || 0,
    vent = s.kind === "vent";
  const at = (name, x, z, rot = 0, y = 0) => {
    const [px, pz] = turn(x, z, q);
    batch.add(piece(name), name, [s.x + px, y, s.z + pz], rot - q * 90);
  };
  at(vent ? "res-apron-vent" : `res-apron-${s.amt}`, 0, 0, 0, 0.02);
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ])
    at(
      vent ? "res-clamp-vent" : `res-clamp-${s.amt}`,
      sx * CLAMP_AT,
      sz * CLAMP_AT,
      (Math.atan2(sx, sz) * 180) / Math.PI,
    );
  if (vent) {
    for (const [x, z] of STACKS) at("res-stack", x, z);
    if (s.plume !== false) at("res-plume", 0, 0);
  } else
    for (const [size, x, z, r] of HEADS[s.amt]) at(`res-head-${size}`, x, z, r);
  for (let d = 0; d + 32 <= (s.trunk || 0); d += 64)
    at("res-trunk", 0, -(CLEAR + 44 + d + 32), 90);
  if (s.trunk) at("res-trunk-end", 0, -(CLEAR + 44 + s.trunk + 6), 0);
}
function spotBatch(spots) {
  const b = new Batch();
  for (const s of spots) addSpot(b, s);
  return b;
}

// What a spot puts in the ground's own pictures: a field of hexagon plates with a ragged edge and a pool of its light. These stay when features fade out.
function groundMarks(spots) {
  return {
    zones(x) {
      x.globalCompositeOperation = "lighter";
      for (const s of spots) {
        const g = x.createRadialGradient(s.x, s.z, 96, s.x, s.z, 168);
        g.addColorStop(0, "#0000ff");
        g.addColorStop(1, "#000000");
        x.fillStyle = g;
        x.fillRect(s.x - 170, s.z - 170, 340, 340);
      }
    },
    pools(x) {
      for (const s of spots) {
        const vent = s.kind === "vent",
          colr = vent ? "#ff6a1a" : "#8f62ff",
          r = vent ? 150 : 110 + 26 * s.amt,
          g = x.createRadialGradient(s.x, s.z, 0, s.x, s.z, r);
        g.addColorStop(0, colr);
        g.addColorStop(0.3, colr);
        g.addColorStop(1, "#000");
        x.globalAlpha = vent ? 0.14 : 0.03 + 0.02 * s.amt;
        x.fillStyle = g;
        x.fillRect(s.x - r, s.z - r, 2 * r, 2 * r);
        x.globalAlpha = 1;
      }
    },
  };
}
// A plain hall with a grid of spots, pitch cells apart. fill gives the spot of a place, or null.
function hall(cols, rows, pitch, fill) {
  const W = cols * pitch + 4,
    H = rows * pitch + 4,
    spots = [];
  for (let k = 0; k < cols * rows; k++) {
    const s = fill(k);
    if (s)
      spots.push({
        kind: "metal",
        amt: 2,
        ...s,
        x: (2 + pitch * ((k % cols) + 0.5)) * C,
        z: (2 + pitch * (Math.floor(k / cols) + 0.5)) * C,
      });
  }
  return {
    size: [W, H],
    base: "void",
    seed: 5,
    ops: [
      { s: "mass", pts: rect(0, 0, W, H) },
      { s: "floor", pts: rect(2, 2, W - 2, H - 2) },
    ],
    slab: 70000,
    topDress: false,
    ...groundMarks(spots),
    spots,
  };
}

// ---------- scene and camera ----------
async function makeScene(layout, style, o = {}) {
  const world = await buildWorld(layout, style),
    sheet = await loadResources(style),
    batch = spotBatch(layout.spots),
    scene = new THREE.Scene();
  bySheet(batch.geometry("solid")).forEach((g, k) => {
    const m = new THREE.Mesh(g, featureMaterial(k ? sheet : world.sheet));
    m.castShadow = m.receiveShadow = true;
    world.group.add(m);
  });
  // only steam, which is on the resource sheet
  const fx = new THREE.Mesh(batch.geometry("fx"), fxMaterial(sheet, 1.5));
  fx.renderOrder = 5;
  world.group.add(fx);
  scene.add(world.group);
  scene.background = backdrop(world.style, 1920, 1080);
  addUnits(scene, o.units || []);
  addBuildings(scene, o.buildings || []);
  return { world, scene };
}
// A camera that looks at (x, z) in elmos from dist, pitch degrees above the horizon, from the south.
function camAt(x, z, dist, pitch, w, h, fov = 35) {
  const p = (pitch * Math.PI) / 180,
    cam = new THREE.PerspectiveCamera(fov, w / h, 20, 30000);
  cam.position.set(x, Math.sin(p) * dist, z + Math.cos(p) * dist);
  cam.lookAt(x, 0, z);
  cam.updateMatrixWorld();
  return cam;
}
function shoot(renderer, S, cam, w, h, left, top, post = {}) {
  renderer.toneMappingExposure = S.world.style.scene.exposure;
  render(renderer, S.scene, cam, post);
  const c = document.createElement("canvas");
  c.width = renderer.domElement.width;
  c.height = renderer.domElement.height;
  c.getContext("2d").drawImage(renderer.domElement, 0, 0);
  Object.assign(c.style, {
    left: `${left}px`,
    top: `${top}px`,
    width: `${w}px`,
    height: `${h}px`,
  });
  stage().appendChild(c);
}
// A label under a point of the world.
function tag(cam, w, h, x, z, text) {
  const v = new THREE.Vector3(x, 0, z).project(cam),
    d = label(text, ((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h, "big");
  d.style.transform = "translateX(-50%)";
}
// Units in front of a spot, on its open side and clear of the clamps.
const bot = (s) => ({
  name: "light-walker",
  x: (s.x + 58) / C,
  z: (s.z + 104) / C,
  rot: 200,
});
const commander = (s) => ({
  name: "commander",
  x: (s.x - 40) / C,
  z: (s.z + 108) / C,
  rot: 160,
});
const PW = 640,
  PH = 540;
// One picture for each spot, three in a row.
async function grid(layout, style, o, texts) {
  const S = await makeScene(layout, style, o),
    renderer = makeRenderer(PW, PH, num("pr", 2));
  lightScene(S.scene, renderer, S.world);
  layout.spots.forEach((s, k) => {
    const left = (k % 3) * PW,
      top = Math.floor(k / 3) * PH;
    const cam = camAt(
      s.x,
      s.z + 14,
      num("dist", 500),
      num("pitch", 56),
      PW,
      PH,
    );
    shoot(renderer, S, cam, PW, PH, left, top);
    label(texts[k], left + 10, top + 10, "big");
  });
  return { S, renderer };
}

async function hallPicture(far) {
  const H = miningHall(groundMarks),
    S = await makeScene(H.layout, pickStyle(), H),
    renderer = makeRenderer(1920, 1080, num("pr", 2));
  lightScene(S.scene, renderer, S.world);
  const cam = camAt(
    num("x", H.look[0]),
    num("z", H.look[1] + (far ? 80 : 0)),
    num("dist", far ? 3500 : 1500),
    num("pitch", far ? 62 : 58),
    1920,
    1080,
    far ? 34 : 35,
  );
  shoot(renderer, S, cam, 1920, 1080, 0, 0);
  if (far) label("The same hall from 3500 elmos", 16, 16, "big");
}

export const RESOURCE_SHOTS = {
  "mining-hall": () => hallPicture(false),
  "mining-hall-far": () => hallPicture(true),
  async "resource-sizes"() {
    const L = hall(3, 2, 7, () => ({})),
      s = L.spots;
    // an odd footprint sits 8 off the centre of the spot
    const buildings = [
      ["extractor-2x2", 0],
      ["extractor-3x3", 8],
      ["extractor-4x4", 0],
      ["extractor-5x5", 8],
      ["extractor-7x7", 8],
    ].map(([name, o], k) => ({ name, x: s[k + 1].x + o, z: s[k + 1].z + o }));
    await grid(
      L,
      pickStyle(),
      { buildings, units: [bot(s[0]), commander(s[0])] },
      [
        "Empty <small>clear square 152 across</small>",
        "2x2 <small>38 wide, centred</small>",
        "3x3 <small>52 wide, 8 off centre</small>",
        "4x4 <small>50 wide, centred</small>",
        "5x5 <small>80 wide, 8 off centre</small>",
        "7x7 <small>132 wide, 8 off centre</small>",
      ],
    );
  },
  async "resource-upgrade"() {
    const L = hall(3, 1, 6, () => ({})),
      s = L.spots;
    const S = await makeScene(L, pickStyle(), {
      buildings: [
        { name: "extractor-4x4", x: s[1].x, z: s[1].z },
        { name: "extractor-4x4-large", x: s[2].x, z: s[2].z },
      ],
      units: [commander(s[0]), bot(s[1]), bot(s[2])],
    });
    const renderer = makeRenderer(1920, 1080, num("pr", 2));
    lightScene(S.scene, renderer, S.world);
    const cam = camAt(
      s[1].x,
      s[1].z + 20,
      num("dist", 1180),
      num("pitch", 54),
      1920,
      1080,
    );
    shoot(renderer, S, cam, 1920, 1080, 0, 0);
    [
      "1. Empty <small>the builder arrives</small>",
      "2. First extractor <small>50 wide on 4x4</small>",
      "3. Upgraded <small>63 wide, 66 high, same footprint</small>",
    ].forEach((t, k) => {
      tag(cam, 1920, 1080, s[k].x, s[k].z + 150, t);
    });
    label("One spot over a match", 16, 16, "big");
  },
  async "resource-styles"() {
    const renderer = makeRenderer(960, 540, num("pr", 2));
    for (const [k, style] of [
      "flagship",
      "military",
      "research",
      "dim",
    ].entries()) {
      const L = hall(2, 1, 6, (i) => ({ amt: i ? 2 : 3 })),
        s = L.spots;
      const S = await makeScene(L, style, {
        buildings: [{ name: "extractor-4x4", x: s[1].x, z: s[1].z }],
        units: [bot(s[0]), commander(s[1])],
      });
      lightScene(S.scene, renderer, S.world);
      const left = (k % 2) * 960,
        top = Math.floor(k / 2) * 540,
        cam = camAt(
          (s[0].x + s[1].x) / 2,
          s[0].z + 16,
          num("dist", 760),
          num("pitch", 55),
          960,
          540,
        );
      shoot(
        renderer,
        S,
        cam,
        960,
        540,
        left,
        top,
        style === "dim" ? { bloom: 0.36, bloomT: 0.9 } : {},
      );
      label(S.world.style.label, left + 10, top + 10, "big");
    }
  },
  async "resource-amounts"() {
    const L = hall(3, 2, 7, (k) =>
        k < 3 ? { amt: k + 1 } : k === 5 ? null : { kind: "vent" },
      ),
      s = L.spots;
    const { S, renderer } = await grid(
      L,
      pickStyle(),
      {
        buildings: [{ name: "geothermal-plant", x: s[4].x, z: s[4].z }],
        units: [bot(s[0]), bot(s[1]), bot(s[2]), commander(s[3])],
      },
      [
        "Poor metal <small>aperture 26, two small heads, one pip</small>",
        "Normal metal <small>aperture 42, four heads, two pips</small>",
        "Rich metal <small>aperture 60, six heads, three pips</small>",
        "Geothermal vent <small>orange, louvred, hazard striped, steaming</small>",
        "Vent with a plant <small>130 x 91 x 129</small>",
      ],
    );
    // the sixth cell: all five from further off
    const cam = camAt(s[1].x, (s[0].z + s[3].z) / 2 + 60, 2500, 58, PW, PH);
    shoot(renderer, S, cam, PW, PH, 2 * PW, PH);
    label("All five from 2500 elmos", 2 * PW + 10, PH + 10, "big");
  },
  // Measures every piece, shows the table and writes resource-pieces.json through the server.
  async "resource-pieces"() {
    await loadResources("military");
    const pieces = {},
      spots = {};
    for (const n of Object.keys(RESOURCE_PIECES)) {
      const p = piece(n),
        mn = [1e9, 1e9, 1e9],
        mx = [-1e9, -1e9, -1e9];
      for (const part of [p.solid, p.fx])
        for (let q = 0; q < part.v.length; q += 8)
          for (let a = 0; a < 3; a++) {
            mn[a] = Math.min(mn[a], part.v[q + a]);
            mx[a] = Math.max(mx[a], part.v[q + a]);
          }
      pieces[n] = {
        ...RESOURCE_PIECES[n],
        size: mx.map((v, a) => Math.round((v - mn[a]) * 10) / 10),
        tris: p.tris,
      };
    }
    for (const [k, s] of Object.entries({
      "metal-poor": { kind: "metal", amt: 1 },
      "metal-normal": { kind: "metal", amt: 2 },
      "metal-rich": { kind: "metal", amt: 3 },
      vent: { kind: "vent", plume: false },
    })) {
      const b = spotBatch([{ ...s, x: 0, z: 0 }]);
      spots[k] = {
        features: b.count,
        tris: Math.round(b.tris),
        pieces: Object.fromEntries(
          Object.entries(b.byPiece).map(([n, v]) => [n, v.n]),
        ),
      };
    }
    const saved = await fetch("put/resource-pieces.json", {
      method: "PUT",
      body: JSON.stringify(
        {
          note: "Generated from resource-pieces.js by the resource-pieces shot. Sizes and triangles are measured. A spot is its apron, four clamps and its lode heads or stacks.",
          clear: CLEAR,
          clampAt: CLAMP_AT,
          heads: HEADS,
          stacks: STACKS,
          spots,
          pieces,
        },
        null,
        1,
      ),
    });
    if (!saved.ok) throw new Error("the server did not save the pieces");
    const rows = [
      ...Object.entries(pieces).map(
        ([n, p]) => `${n.padEnd(18)}${p.tris} triangles, ${p.size.join(" x ")}`,
      ),
      "",
      ...Object.entries(spots).map(
        ([n, s]) =>
          `${n.padEnd(18)}${s.features} features, ${s.tris} triangles`,
      ),
    ];
    label(`<pre>${rows.join("\n")}</pre>`, 16, 16);
  },
};
