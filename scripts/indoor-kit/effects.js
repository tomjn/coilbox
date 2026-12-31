// The moving energy of an indoor map, drawn by the shader of the gadget itself over pictures of the kit.
//
// effects.html?views=barrier,open draws those side by side, and window.drawAt(seconds) draws them at a time of the match. The light of the kit goes through a camera's curve and a bloom, and a game has neither for what a gadget draws. So the effects come last, straight onto the finished picture, as the engine adds them.
import * as THREE from "three";
import sheet from "../../src/lego/indoor/styles.json" with { type: "json" };
import { LAYOUTS } from "./layouts.js";
import { label, stage } from "./page.js";
import { Batch, buildPiece } from "./parts.js";
import { PIECES, PROFS } from "./pieces.js";
import {
  addUnits,
  backdrop,
  buildWorld,
  lightScene,
  loadKit,
  makeRenderer,
  render,
} from "./scene.js";
import { CELL } from "./world.js";

const KINDS = ["barrier", "plume", "beam", "hologram", "steam", "rim"];
const RED = "#d8261c",
  BLUE = "#2f7dff";

let data;
/** Everything that is placed, with its place and its turn. */
let placed = [];
const add = Batch.prototype.add;
Batch.prototype.add = function (piece, name, pos, rotY = 0, rot) {
  placed.push({ name, pos, rot: rotY });
  add.call(this, piece, name, pos, rotY, rot);
};

/** The names of the library's pieces that stand where the kit has its own. */
const DOORS = {
  open: ["frame", "lamp-open"],
  barrier: ["frame", "bar", "lamp-shut"],
  shut: ["frame", "leaf", "lamp-shut"],
};
const own = (name) => `own-${name}`;

/** A layout with the library's pieces for all that has an effect. `states` gives another state to the doors. */
function withOwn(layout, state, all, more = []) {
  return {
    ...layout,
    props(place, style) {
      layout.props((name, x, z, rot = 0, y = 0, tilt) => {
        const [, width, was] = name.match(/^door-(\d+)-(\w+)/) || [];
        if (width) {
          const is = all || (was === "barrier" ? state : was);
          for (const part of DOORS[is] || DOORS.shut)
            place(own(`door-${width}-${part}`), x, z, rot, y);
        } else if (name === "engine")
          place(own("engine"), x, z, rot, y + 54, tilt);
        else if (name === "core") place(own("core"), x - 136 / CELL, z, 0, 0);
        else if (name === "holo-table") place(own(name), x, z, rot, y);
        else place(name, x, z, rot, y, tilt);
      }, style);
      for (const [name, x, z] of more) place(own(name), x, z);
    },
  };
}

/** One row of the gadget's buffer for each effect of what was placed. */
function rowsOf(list) {
  const rows = [];
  for (const { name, pos, rot } of list) {
    const piece = data.pieces[name.replace(/^own-/, "")];
    if (!piece?.effects.length) continue;
    const a = (rot * Math.PI) / 180,
      [c, s] = [Math.cos(a), Math.sin(a)];
    for (const { name: kind, at, size, foot } of piece.effects) {
      const x = pos[0] + at[0] * c + at[2] * s,
        z = pos[2] - at[0] * s + at[2] * c;
      const flat = kind === "barrier" || kind === "plume";
      const row = (y, own, across, along, low) =>
        rows.push([
          ...[x, pos[1] + y, z, KINDS.indexOf(own)],
          ...(flat ? [c, 0, -s] : [0, 1, 0]),
          ...[1, across, along],
          ...[((((x * 0.013 + z * 0.029) % 1) + 1) % 1) * 17, low],
          ...[pos[0], pos[1], pos[2], 1],
        ]);
      if (kind === "barrier") {
        row(at[1], kind, size[0], size[1], foot);
        row(at[1] + size[1] / 2, "rim", 16, size[0], 0);
      } else row(at[1], kind, size[2], size[kind === "plume" ? 0 : 1], 0);
    }
  }
  return rows;
}

const HEAD = `precision highp float;
precision highp int;
uniform mat4 cameraViewProj; uniform mat4 cameraViewInv; uniform mat4 cameraProj; uniform vec4 viewGeometry;
uniform vec4 timeInfo; uniform vec4 fogParams; uniform vec4 sunAmbientModel; uniform vec4 sunDiffuseModel;
${KINDS.map((kind, n) => `const int ${kind.toUpperCase()} = ${n};`).join("\n")}
`;

function effectsMesh(rows, camera, energy, [w, h]) {
  const geometry = new THREE.InstancedBufferGeometry();
  const quad = [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1];
  geometry.setAttribute(
    "corner",
    new THREE.BufferAttribute(new Float32Array(quad), 2),
  );
  // three.js wants one with this name.
  geometry.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array(18), 3),
  );
  const all = new THREE.InstancedInterleavedBuffer(
    new Float32Array(rows.flat()),
    16,
  );
  for (const [n, name] of ["place", "axis", "size", "piece"].entries())
    geometry.setAttribute(
      name,
      new THREE.InterleavedBufferAttribute(all, 4, n * 4),
    );
  geometry.instanceCount = rows.length;
  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    // three.js numbers the attributes itself.
    vertexShader: `${HEAD}#define NOT_CLIPPED\n${data.vertex.replace(/layout \(location = \d\) /g, "")}`,
    fragmentShader: `${HEAD}${data.fragment}`,
    uniforms: {
      cameraViewProj: {
        value: camera.projectionMatrix
          .clone()
          .multiply(camera.matrixWorldInverse),
      },
      cameraViewInv: { value: camera.matrixWorld },
      cameraProj: { value: camera.projectionMatrix },
      viewGeometry: { value: new THREE.Vector4(w, h, 0, 0) },
      timeInfo: { value: new THREE.Vector4() },
      fogParams: { value: new THREE.Vector4(1e6, 2e6, 0, 1e-6) },
      sunAmbientModel: { value: new THREE.Vector4(0.45, 0.45, 0.5, 1) },
      sunDiffuseModel: { value: new THREE.Vector4(0.8, 0.75, 0.7, 1) },
      fades: { value: new THREE.Vector2(4000, 5000) },
      pieceFades: { value: new THREE.Vector2(4500, 6000) },
      energy: { value: energy },
    },
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    depthWrite: false,
    side: THREE.DoubleSide,
    transparent: true,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

const energyOf = (style) => {
  const hex = sheet[style].materials.energy.colour;
  return new THREE.Vector3(
    ...[1, 3, 5].map((k) => Number.parseInt(hex.slice(k, k + 2), 16) / 255),
  );
};

/** Draws one view, and gives what draws it again at another time. */
async function view(o, left, w, h) {
  placed = [];
  const renderer = makeRenderer(w, h, 2);
  const world = await buildWorld(
    withOwn(LAYOUTS[o.layout], o.state || "barrier", o.all, o.more),
    o.style,
    {},
  );
  // The kit's own still ones.
  world.group.children.find((child) => child.renderOrder === 5).visible = false;
  renderer.toneMappingExposure = world.style.scene.exposure;
  const scene = new THREE.Scene();
  scene.add(world.group);
  lightScene(scene, renderer, world, {});
  scene.background = backdrop(world.style, w, h);
  addUnits(scene, o.units || []);
  const camera = new THREE.PerspectiveCamera(o.fov || 35, w / h, 20, 30000);
  const [p, a] = [o.pitch, o.head || 0].map((v) => (v * Math.PI) / 180);
  const target = new THREE.Vector3(o.x * CELL, o.y || 0, o.z * CELL);
  camera.position
    .set(Math.sin(a) * Math.cos(p), Math.sin(p), Math.cos(a) * Math.cos(p))
    .multiplyScalar(o.dist)
    .add(target);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  render(renderer, scene, camera);

  const still = document.createElement("canvas");
  still.width = renderer.domElement.width;
  still.height = renderer.domElement.height;
  still.getContext("2d").drawImage(renderer.domElement, 0, 0);
  const picture = new THREE.CanvasTexture(still);
  const back = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader:
        "in vec3 position; in vec2 uv; out vec2 at; void main(){ at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader:
        "precision highp float; uniform sampler2D map; in vec2 at; out vec4 c; void main(){ c = vec4(texture(map, at).rgb, 1.0); }",
      uniforms: { map: { value: picture } },
      depthTest: false,
      depthWrite: false,
    }),
  );
  back.frustumCulled = false;
  const mesh = effectsMesh(rowsOf(placed), camera, energyOf(o.style), [w, h]);
  scene.background = null;
  scene.overrideMaterial = new THREE.MeshBasicMaterial({ colorWrite: false });
  renderer.shadowMap.autoUpdate = false;
  renderer.autoClear = false;
  stage().appendChild(renderer.domElement);
  renderer.domElement.style.left = `${left}px`;
  if (o.label) label(o.label, left + 12, 12);
  return (seconds, bare) => {
    renderer.clear();
    renderer.render(back, camera);
    renderer.render(scene, camera);
    mesh.material.uniforms.timeInfo.value.z = seconds;
    if (!o.without && !bare) renderer.render(mesh, camera);
  };
}

// Where the flagship's own places start in its layout.
const [OX, OY] = [7, 3];
/** Units on both sides of a door, which is across the way of z, or across that of x with `turned`. */
const atDoor = (x, z, turned = false) =>
  [
    ["commander", -0.45, 0.95, 10, RED],
    ["vehicle", 0.5, 1.3, 170, BLUE],
    ["commander", 0.38, -0.62, 0, RED],
    ["vehicle", -0.36, -0.8, 95, BLUE],
  ].map(([name, a, b, rot, team]) => ({
    ...{ name, team, rot: turned ? rot + 90 : rot },
    ...(turned ? { x: x + b, z: z - a } : { x: x + a, z: z + b }),
  }));
const DOOR = [24 + OX, 28 + OY];
const VIEWS = {
  barrier: {
    ...{ layout: "flagship", style: "flagship", label: "A barrier" },
    ...{ x: DOOR[0], z: DOOR[1], dist: 620, pitch: 52, units: atDoor(...DOOR) },
  },
  open: {
    ...{ layout: "flagship", style: "flagship", label: "The same door, open" },
    ...{ x: DOOR[0], z: DOOR[1], dist: 620, pitch: 52, units: atDoor(...DOOR) },
    state: "open",
  },
  low: {
    ...{ layout: "flagship", style: "flagship", label: "A barrier, from low" },
    ...{ x: DOOR[0], z: DOOR[1], dist: 330, pitch: 27, head: 14 },
    units: atDoor(...DOOR),
  },
  // These two are 540 high with as many pixels to an elmo as a screen of 1080 has.
  play: {
    ...{ layout: "flagship", style: "flagship", label: "Playing height" },
    ...{ x: DOOR[0], z: DOOR[1], dist: 1400, pitch: 60, fov: 17.9 },
    units: atDoor(...DOOR),
  },
  "play-engines": {
    ...{ layout: "flagship", style: "flagship", label: "Engines" },
    ...{ x: 4.5, z: 35, dist: 1700, pitch: 60, fov: 17.9 },
  },
  engines: {
    ...{ layout: "flagship", style: "flagship", label: "Engines" },
    ...{ x: -0.5 + OX, z: 31 + OY, dist: 1700, pitch: 60 },
  },
  "wide-barrier": {
    ...{ layout: "military", style: "military", label: "A wide barrier" },
    ...{ x: 18, z: 22, dist: 700, pitch: 52, head: 40 },
    units: [
      { name: "commander", x: 17.2, z: 22.6, rot: 60, team: RED },
      { name: "vehicle", x: 17, z: 21.4, rot: 90, team: BLUE },
      { name: "commander", x: 19, z: 21.4, rot: 60, team: RED },
      { name: "vehicle", x: 19.2, z: 22.7, rot: 80, team: BLUE },
    ],
    all: "barrier",
  },
  small: {
    ...{ layout: "military", style: "research", x: 47, z: 11.4 },
    ...{ dist: 420, pitch: 45, label: "Projection table and vent stack" },
    more: [["metal-vent-stack", 48.2, 11.6]],
    units: [
      { name: "light-walker", x: 45.8, z: 10.2, rot: 0, team: RED },
      { name: "light-walker", x: 46.6, z: 10.3, rot: 0, team: BLUE },
    ],
  },
  edge: {
    ...{ layout: "flagship", style: "flagship", label: "Deck edge" },
    ...{ x: 56, z: 35.5, dist: 620, pitch: 45, head: -30 },
  },
  core: {
    ...{ layout: "flagship", style: "flagship", label: "Crystal core" },
    ...{ x: 41 + OX, z: 19 + OY, dist: 800, pitch: 55 },
  },
};

/** How much an effect moves, over the pixels that it changes at all: the share of them that differ by 10 or more of 255 from the first picture, the largest difference, and how bright they are. The columns `from` to `to` count, for a view with two effects. */
function motionOf(draw, w, h, [from, to]) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext("2d", { willReadFrequently: true });
  const shot = (seconds, bare) => {
    draw(seconds, bare);
    c.drawImage(document.querySelector("#stage canvas"), 0, 0, w, h);
    return c.getImageData(0, 0, w, h).data;
  };
  const differs = (a, b, k) =>
    Math.max(...[0, 1, 2].map((n) => Math.abs(a[k + n] - b[k + n])));
  const bare = shot(20, true);
  // Six seconds, a fifth of a second apart.
  const shots = Array.from({ length: 31 }, (_, n) => shot(20 + n / 5));
  const area = [];
  for (let k = 0; k < bare.length; k += 4) {
    const x = (k / 4) % w;
    if (x < from || x >= to) continue;
    if (shots.some((one) => differs(one, bare, k) >= 10)) area.push(k);
  }
  const changed = shots.map((one) =>
    area.map((k) => differs(one, shots[0], k)),
  );
  const share = (n) =>
    (100 * changed[n].filter((by) => by >= 10).length) / area.length;
  const bright = shots.map(
    (one) =>
      area.reduce((sum, k) => sum + one[k] + one[k + 1] + one[k + 2], 0) /
      (3 * area.length),
  );
  let step = 0;
  for (let n = 1; n < shots.length; n++)
    for (const k of area)
      step = Math.max(step, differs(shots[n], shots[n - 1], k));
  return {
    step,
    pixels: area.length,
    after: { 0.2: share(1), 0.4: share(2), 1: share(5) },
    most: Math.max(...shots.map((_, n) => share(n))),
    largest: Math.max(
      ...changed.map((one) => one.reduce((a, b) => Math.max(a, b), 0)),
    ),
    bright: [Math.min(...bright), Math.max(...bright)],
    mean: bright.reduce((a, b) => a + b) / bright.length,
  };
}

export async function run(q) {
  await loadKit();
  data = await (await fetch("data/effects.json")).json();
  for (const [name, mesh] of Object.entries(data.pieces)) {
    PIECES[own(name)] = { parts: [] };
    buildPiece(own(name), PIECES, PROFS).solid = { v: mesh.v, i: mesh.i };
  }
  const names = (q.get("views") || "barrier").split(",");
  const across = Number(q.get("across") || names.length);
  const w = Number(q.get("w") || 960),
    h = Number(q.get("h") || 540);
  stage().style.width = `${w * across}px`;
  stage().style.height = `${h * Math.ceil(names.length / across)}px`;
  const all = [];
  for (const [n, name] of names.entries()) {
    const own = {};
    for (const key of ["x", "z", "dist", "pitch", "head", "fov"])
      if (q.get(key)) own[key] = Number(q.get(key));
    for (const key of ["style", "layout", "label"])
      if (q.get(key)) own[key] = q.get(key);
    // Every door of the layout in the state of the view, with units at the one that is looked at.
    if (q.get("all")) {
      own.all = VIEWS[name].state || "barrier";
      own.units = atDoor(own.x, own.z, q.get("all") === "turned");
    }
    if (q.get("without")) own.without = true;
    all.push(await view({ ...VIEWS[name], ...own }, (n % across) * w, w, h));
    stage().lastElementChild.style.top = `${Math.floor(n / across) * h + 12}px`;
    stage().querySelectorAll("canvas")[n].style.top =
      `${Math.floor(n / across) * h}px`;
  }
  window.drawAt = (seconds, bare = false) => {
    for (const draw of all) draw(seconds, bare);
  };
  window.motion = (from, to) => motionOf(all[0], w, h, [from ?? 0, to ?? w]);
  window.drawAt(Number(q.get("at") || 20));
}
