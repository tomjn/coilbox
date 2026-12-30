// One function per picture. render.html?shot=<name> runs one. final.mjs lists the names and sizes.
import * as THREE from "three";
import { LAYOUTS } from "./layouts.js";
import { Batch } from "./parts.js";
import { PIECES, PROFS } from "./pieces.js";
import {
  addUnits,
  buildWorld,
  featureMaterial,
  fxMaterial,
  lightScene,
  loadKit,
  loadSheet,
  makeEnv,
  makeRenderer,
  piece,
  render,
  spaceBackdrop,
} from "./scene.js";
import { STYLES } from "./styles.mjs";
import { CELL } from "./world.js";

const stage = () => document.getElementById("stage");
const Q = new URLSearchParams(location.search);
function label(text, x, y, cls = "") {
  const d = document.createElement("div");
  d.className = `label ${cls}`;
  d.style.left = `${x}px`;
  d.style.top = `${y}px`;
  d.innerHTML = text;
  stage().appendChild(d);
  return d;
}
const setStage = (w, h) => {
  stage().style.width = `${w}px`;
  stage().style.height = `${h}px`;
};
const allStats = {};
const stats = (name, s) => {
  allStats[name] = s;
  let d = document.getElementById("stats");
  if (!d) {
    d = document.createElement("pre");
    d.id = "stats";
    d.style.display = "none";
    document.body.appendChild(d);
  }
  d.textContent = JSON.stringify(allStats);
};

// camera helper: looks at (cx,cz) in cells from a distance at a pitch (degrees above the horizon) and heading (0 = from the south)
const orbit = (cx, cz, dist, pitch, heading = 0, ty = 0) => {
  const p = (pitch * Math.PI) / 180,
    a = (heading * Math.PI) / 180;
  return {
    target: [cx, ty, cz],
    pos: [
      cx + (Math.sin(a) * Math.cos(p) * dist) / CELL,
      ty + Math.sin(p) * dist,
      cz + (Math.cos(a) * Math.cos(p) * dist) / CELL,
    ],
  };
};

async function view(o) {
  const w = o.w || 1920,
    h = o.h || 1080;
  const renderer = makeRenderer(w, h, Number(Q.get("pr")) || o.pr || 2);
  const world = await buildWorld(LAYOUTS[o.layout], o.style, o.world || {});
  renderer.toneMappingExposure = (o.exposure ?? 1) * world.style.scene.exposure;
  const scene = new THREE.Scene();
  scene.add(world.group);
  lightScene(scene, renderer, world, o.light || {});
  const sc = world.style.scene;
  if (sc.void === "space") scene.background = spaceBackdrop(w, h);
  else {
    const c = document.createElement("canvas");
    c.width = 4;
    c.height = 256;
    const x = c.getContext("2d"),
      g = x.createLinearGradient(0, 0, 0, 256),
      col = new THREE.Color(world.style.ground.deep);
    g.addColorStop(0, `#${col.clone().multiplyScalar(0.35).getHexString()}`);
    g.addColorStop(0.45, `#${col.clone().multiplyScalar(1.15).getHexString()}`);
    g.addColorStop(1, `#${col.getHexString()}`);
    x.fillStyle = g;
    x.fillRect(0, 0, 4, 256);
    scene.background = new THREE.CanvasTexture(c);
    scene.background.colorSpace = THREE.SRGBColorSpace;
  }
  if (o.units !== false)
    addUnits(scene, o.units || LAYOUTS[o.layout].units || []);
  const cam = new THREE.PerspectiveCamera(o.fov || 35, w / h, 20, 30000);
  const t = o.target,
    p = o.pos;
  cam.position.set(p[0] * CELL, p[1], p[2] * CELL);
  cam.lookAt(t[0] * CELL, t[1] || 0, t[2] * CELL);
  render(renderer, scene, cam, {
    ...(o.post || {}),
    ...(Q.get("ao") === "0" ? { ao: false } : {}),
  });
  const el = renderer.domElement;
  el.style.left = `${o.left || 0}px`;
  el.style.top = `${o.top || 0}px`;
  stage().appendChild(el);
  window.__world = world;
  return world;
}
const num = (k, d) => Number(Q.get(k) || d);

const SHOTS = {
  async flagship() {
    const w = await view({
      layout: "flagship",
      style: Q.get("style") || "flagship",
      ...orbit(
        num("x", 36.5),
        num("z", 24),
        num("dist", 4900),
        num("pitch", 64),
        num("head", 0),
      ),
      fov: 34,
    });
    stats("flagship", w.stats);
  },
  async military() {
    const w = await view({
      layout: "military",
      style: Q.get("style") || "military",
      ...orbit(
        num("x", 36),
        num("z", 23.5),
        num("dist", 3750),
        num("pitch", 58),
        num("head", 0),
      ),
      fov: 34,
    });
    stats("military", w.stats);
  },
  async research() {
    await view({
      layout: "military",
      style: "research",
      ...orbit(
        num("x", 47),
        num("z", 24),
        num("dist", 2500),
        num("pitch", 52),
        num("head", 20),
      ),
      fov: 34,
    });
    label(
      "Research outpost: the same layout and kit, its own sheet, light and signature pieces",
      16,
      16,
      "big",
    );
  },
  async dim() {
    await view({
      layout: "military",
      style: "dim",
      ...orbit(
        num("x", 36),
        num("z", 23),
        num("dist", 2500),
        num("pitch", 54),
        num("head", -15),
      ),
      fov: 34,
      post: { bloom: 0.36, bloomT: 0.9 },
    });
    label(
      "Dim: lockdown. Wet dark floors, emergency lamps, wear and grime in the sheet",
      16,
      16,
      "big",
    );
  },
  async zoom() {
    const w = await view({
      layout: Q.get("layout") || "flagship",
      style: Q.get("style") || Q.get("layout") || "flagship",
      ...orbit(
        num("x", 31),
        num("z", 22),
        num("dist", 1400),
        num("pitch", 60),
        num("head", 0),
        num("ty", 0),
      ),
      fov: num("fov", 35),
      world: { pbr: Q.get("pbr") !== "0" },
    });
    stats("zoom", w.stats);
  },
  async "play-military"() {
    await view({
      layout: "military",
      style: "military",
      ...orbit(27.2, 22.4, 1350, 60, 0),
      fov: 35,
    });
  },
  async "play-flagship"() {
    await view({
      layout: "flagship",
      style: "flagship",
      ...orbit(31, 22.3, 1400, 60, 0),
      fov: 35,
    });
  },
  async closeup() {
    const L = LAYOUTS.military;
    await view({
      layout: "military",
      style: "military",
      target: [18.8, 22, 22],
      pos: [13.2, 96, 24.8],
      fov: 40,
      units: [
        ...L.units,
        { name: "commander", x: 16.6, z: 23.1, rot: -70 },
        { name: "long-vehicle", x: 16.2, z: 21.2, rot: -90 },
        { name: "light-walker", x: 15.6, z: 22.4, rot: -80 },
      ],
      light: { shadowBox: [18 * CELL, 22 * CELL, 700] },
      post: { aoRadius: 14 },
    });
  },
  async floors() {
    setStage(1920, 1080);
    const cams = [
      ["Light floor", orbit(31, 22, 1050, 50, 0)],
      ["Dark floor", orbit(31.2, 37, 900, 50, 0)],
    ];
    const suns = [
      ["sun high from the north-west", [-0.5, 1, -0.22]],
      ["sun low from the east", [0.9, 0.45, 0.2]],
    ];
    for (let j = 0; j < 2; j++)
      for (let i = 0; i < 2; i++) {
        await view({
          layout: "flagship",
          style: "flagship",
          ...cams[j][1],
          fov: 35,
          w: 960,
          h: 540,
          left: i * 960,
          top: j * 540,
          light: { sunDir: suns[i][1] },
        });
        label(
          `${cams[j][0]}, ${suns[i][0]}`,
          i * 960 + 12,
          j * 540 + 12,
          "big",
        );
      }
    label(
      "The floor is ground: one plain metal, large slabs with soft seams, sheen from the specular map. Medallion, pads and hex field mark places.",
      12,
      1044,
    );
  },
  async engine() {
    setStage(1920, 1080);
    const cam = orbit(30.6, 14.2, 430, 27, 0);
    for (const [i, pbr, txt] of [
      [0, true, "Normal map and PBR metal on, for a game with such a shader"],
      [1, false, "The engine's own feature shader: no normal map"],
    ]) {
      await view({
        layout: "flagship",
        style: "flagship",
        ...cam,
        fov: 40,
        w: 960,
        h: 1080,
        left: i * 960,
        world: { pbr },
      });
      label(txt, i * 960 + 12, 12, "big");
    }
  },
  async kit() {
    const style = Q.get("style") || "military",
      W = 2560,
      H = 1700,
      COLS = 13,
      CW = W / COLS,
      CH = 150;
    setStage(W, H);
    await loadKit();
    const sheet = await loadSheet(style);
    const names = Object.keys(PIECES).filter(
      (n) =>
        !/corner/.test(n) ||
        /-(in|out)-o90$/.test(n) ||
        /wall-corner-(in|out)-od45/.test(n),
    );
    const order = [
      "wall",
      "edge",
      "hull",
      "door",
      "floor",
      "prop",
      "top",
      "outside",
    ];
    names.sort(
      (a, b) => order.indexOf(PIECES[a].group) - order.indexOf(PIECES[b].group),
    );
    const renderer = makeRenderer(W, H, 1);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#1d2126");
    scene.environment = makeEnv(renderer, "dusk");
    const sun = new THREE.DirectionalLight("#fff1dc", 3);
    sun.position.set(-600, 1000, 500);
    scene.add(sun);
    scene.add(new THREE.HemisphereLight("#c8d4e6", "#30281f", 0.7));
    const out = {},
      info = [];
    const measure = (n) => {
      const p = piece(n),
        mn = [1e9, 1e9, 1e9],
        mx = [-1e9, -1e9, -1e9];
      for (const part of [p.solid, p.fx])
        for (let q = 0; q < part.v.length; q += 8)
          for (let a = 0; a < 3; a++) {
            mn[a] = Math.min(mn[a], part.v[q + a]);
            mx[a] = Math.max(mx[a], part.v[q + a]);
          }
      return { p, mn, mx, size: mx.map((v, a) => Math.round(v - mn[a])) };
    };
    for (const n of Object.keys(PIECES)) {
      const m = measure(n);
      out[n] = { ...PIECES[n], size: m.size, tris: m.p.tris };
    }
    for (const n of names) {
      const m = measure(n);
      info.push({
        n,
        def: PIECES[n],
        tris: m.p.tris,
        size: m.size,
        mid: m.mn.map((v, a) => (v + m.mx[a]) / 2),
        big: Math.max(m.size[0], m.size[2], m.size[1] * 1.3),
      });
    }
    const cam = new THREE.OrthographicCamera(
      -W / 2,
      W / 2,
      H / 2,
      -H / 2,
      -5000,
      9000,
    );
    cam.position.copy(
      new THREE.Vector3(0.55, 0.62, 0.8).normalize().multiplyScalar(2000),
    );
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0),
      up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    const fm = featureMaterial(sheet, {}),
      xm = fxMaterial(sheet, 1.6);
    info.forEach((it, k) => {
      const b = new Batch();
      b.add(piece(it.n), it.n, [-it.mid[0], -it.mid[1], -it.mid[2]], 0);
      const g = new THREE.Group();
      g.add(new THREE.Mesh(b.geometry("solid"), fm));
      if (b.fx.i.length) g.add(new THREE.Mesh(b.geometry("fx"), xm));
      it.scale = Math.min(1.7, 158 / it.big);
      g.scale.setScalar(it.scale);
      it.sx = (k % COLS) * CW + CW / 2;
      it.sy = 80 + Math.floor(k / COLS) * (CH + 36) + CH / 2;
      g.position.copy(
        right
          .clone()
          .multiplyScalar(it.sx - W / 2)
          .add(up.clone().multiplyScalar(H / 2 - it.sy)),
      );
      scene.add(g);
    });
    render(renderer, scene, cam, { ao: false, bloom: 0.15 });
    stage().appendChild(renderer.domElement);
    let last = "";
    for (const it of info) {
      const core = it.def.core
        ? '<b style="color:#9fe39f">core</b>'
        : '<span style="color:#e3c58f">later</span>';
      const d = label(
        `${it.n}<br><small>${it.tris} tris, ${it.size[0]}x${it.size[1]}x${it.size[2]}${Math.abs(it.scale - 1) > 0.05 ? `, shown at ${Math.round(it.scale * 100)}%` : ""} ${core}${it.def.handed ? ", handed" : ""}</small>`,
        it.sx - CW / 2 + 6,
        it.sy + CH / 2 - 6,
        "plain",
      );
      d.style.fontSize = "11px";
      d.style.width = `${CW - 10}px`;
      d.style.whiteSpace = "normal";
      if (it.def.group !== last) {
        last = it.def.group;
        const t = label(
          last.toUpperCase(),
          it.sx - CW / 2 + 6,
          it.sy - CH / 2 - 14,
          "plain",
        );
        t.style.color = "#f2b400";
        t.style.fontWeight = "700";
      }
    }
    label(
      `Interior kit: ${Object.keys(PIECES).length} pieces, all on one sheet. Most corner pieces are left out of this picture. Shown in the ${STYLES[style].label} style.`,
      12,
      12,
      "big",
    );
    await fetch("put/pieces.json", {
      method: "PUT",
      body: JSON.stringify(
        {
          note: "Generated from pieces.js by the kit shot. Sizes and triangles are measured.",
          profiles: PROFS,
          pieces: out,
        },
        null,
        1,
      ),
    });
    stats("kit", {
      pieces: Object.keys(PIECES).length,
      core: Object.values(PIECES).filter((p) => p.core).length,
    });
  },
  async sheet() {
    const W = 1920,
      H = 1250;
    setStage(W, H);
    const load = (u) =>
      new Promise((res) => {
        const i = new Image();
        i.onload = () => res(i);
        i.src = u;
      });
    const put = (img, x, y, s, fn) => {
      const c = document.createElement("canvas");
      c.width = s;
      c.height = s;
      c.style.left = `${x}px`;
      c.style.top = `${y}px`;
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0, s, s);
      if (fn) {
        const d = g.getImageData(0, 0, s, s);
        fn(d.data);
        g.putImageData(d, 0, 0);
      }
      stage().appendChild(c);
      return g;
    };
    const S = 600,
      mat = await load("data/sheet-flagship-mat.png"),
      colImg = await load("data/sheet-flagship-color.png");
    put(colImg, 10, 40, S);
    label("Colour (texture 1), flagship", 14, 44);
    put(await load("data/sheet-normal.png"), 620, 40, S);
    label("Normal map, shared by every style", 624, 44);
    put(mat, 1230, 40, S, (d) => {
      for (let k = 0; k < d.length; k += 4) {
        const g = d[k + 1];
        d[k] = g;
        d[k + 1] = g;
      }
    });
    label(
      "Reflection (texture 2 green) as yellow, gloss (blue) as blue",
      1234,
      44,
    );
    const G = 580,
      cg = document.createElement("canvas");
    cg.width = G;
    cg.height = G;
    const cx = cg.getContext("2d");
    cx.drawImage(colImg, 0, 0, G, G);
    const cd = cx.getImageData(0, 0, G, G).data;
    put(mat, 10, 650, G, (d) => {
      for (let k = 0; k < d.length; k += 4) {
        const r = d[k] / 255;
        d[k] = cd[k] * r;
        d[k + 1] = cd[k + 1] * r;
        d[k + 2] = cd[k + 2] * r;
      }
    });
    label("Glow (texture 2 red) times colour", 14, 654);
    let x = 610;
    for (const s of ["military", "research", "dim"]) {
      put(await load(`data/sheet-${s}-color.png`), x, 650, 425);
      label(`Colour, ${STYLES[s].label}`, x + 4, 654);
      x += 435;
    }
    put(await load("data/sheet-height.png"), 610, 1085, 150);
    label("Height, the one source", 770, 1095);
    label(
      "Interior sheet, 4096 x 4096, 4 pixels per elmo. Every map is derived from one height field, so they agree. No line is drawn in the colour.",
      10,
      8,
      "big",
    );
  },
};

export async function run(q) {
  await SHOTS[q.get("shot") || "flagship"]();
}
