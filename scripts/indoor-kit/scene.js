// Assembles a layout in a style into a three.js scene: ground, features, effects, units, light.
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { hex, rng } from "./field.mjs";
import { buildGround, DEPTH, detailNormal } from "./ground.js";
import { LOOKS, levelPieces, placeRamps, roofPieces } from "./level-pieces.js";
import { lightsOf } from "./lights.js";
import { Batch, buildPiece, setLibrary, setPanels } from "./parts.js";
import { MASS_H, PIECES, PROFS } from "./pieces.js";
import { STYLES } from "./styles.mjs";
import { BUILDING_SIZES, UNIT_SIZES } from "./units.js";
import { CELL, findChains, makeGrid, placeChains, ST } from "./world.js";

const loader = new THREE.TextureLoader();
export const loadTex = (url, srgb) =>
  new Promise((res, rej) =>
    loader.load(
      url,
      (t) => {
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.anisotropy = 8;
        t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
        res(t);
      },
      undefined,
      rej,
    ),
  );

let panelsLoaded = null;
export async function loadKit() {
  if (!panelsLoaded) {
    panelsLoaded = await (await fetch("data/panels.json")).json();
    setPanels(panelsLoaded);
    if (new URLSearchParams(location.search).get("library") === "1")
      setLibrary(await (await fetch("data/library-pieces.json")).json());
  }
  return panelsLoaded;
}
// The second texture brings its own smaller pictures, in one file: the largest on the left, the others in a column on its right.
// WebGL would make them itself, but then the bumps that they lose would sparkle.
const loadTex2 = async (style) => {
  const image = async (url) =>
    createImageBitmap(await (await fetch(url)).blob(), {
      premultiplyAlpha: "none",
      colorSpaceConversion: "none",
    });
  const full = await image(`data/indoor-${style}-tex2.png`),
    small = await image(`data/indoor-${style}-tex2-mips.png`);
  const part = (from, x, y, size) => {
    const c = document.createElement("canvas");
    c.width = c.height = size;
    c.getContext("2d").drawImage(from, x, y, size, size, 0, 0, size, size);
    return c;
  };
  const t = new THREE.CanvasTexture(part(full, 0, 0, full.width));
  t.mipmaps = [t.image];
  for (let size = full.width / 2, y = 0; size >= 1; size /= 2) {
    const first = size === small.height;
    t.mipmaps.push(part(small, first ? 0 : small.height, y, size));
    if (!first) y += size;
  }
  t.generateMipmaps = new URLSearchParams(location.search).get("mips") === "0";
  if (t.generateMipmaps) t.mipmaps = [];
  t.anisotropy = 8;
  return t;
};
const sheetCache = {};
export async function loadSheet(style) {
  if (!sheetCache[style])
    sheetCache[style] = {
      color: await loadTex(`data/indoor-${style}.png`, true),
      mat: await loadTex2(style),
      normal: await loadTex("data/indoor-normal.png"),
    };
  return sheetCache[style];
}
// &ledge= picks one of the ways to show the edge of a floor.
const LOOK =
  LOOKS[new URLSearchParams(location.search).get("ledge")] || LOOKS.design;
const ALL = { ...PIECES, ...levelPieces(LOOK), ...roofPieces() };
export const piece = (name) => buildPiece(name, ALL, PROFS);

// Feature material. tex2 is read as the engine reads it: red glow, green metal. Blue is roughness, for games with a PBR shader.
export function featureMaterial(sheet, o = {}) {
  const pbr = o.pbr !== false;
  const m = new THREE.MeshStandardMaterial({
    map: sheet.color,
    normalMap: pbr ? sheet.normal : null,
    roughness: 1,
    metalness: 1,
    envMapIntensity: o.env ?? 1,
  });
  if (pbr) m.normalScale.set(o.ns ?? 1.1, o.ns ?? 1.1);
  const uni = {
    matTex: { value: sheet.mat },
    // The sheet holds a fifth of the glow, for games.
    glowK: { value: (o.glow ?? 3.2) * 5 },
    pbr: { value: pbr ? 1 : 0 },
  };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uni);
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nuniform sampler2D matTex; uniform float glowK; uniform float pbr;",
      )
      .replace(
        "#include <roughnessmap_fragment>",
        "#include <roughnessmap_fragment>\nvec3 mt = texture2D(matTex, vMapUv).rgb; roughnessFactor = mix(0.6, clamp(mt.b, 0.06, 1.0), pbr);",
      )
      .replace(
        "#include <metalnessmap_fragment>",
        "#include <metalnessmap_fragment>\nmetalnessFactor = mt.g * mix(0.4, 1.0, pbr);",
      )
      .replace(
        "#include <emissivemap_fragment>",
        // The tone mapping turns a strong pure red into orange, which no game does. So red is held back.
        "totalEmissiveRadiance = diffuseColor.rgb * mt.r * glowK; float other = max(diffuseColor.g, diffuseColor.b) / max(diffuseColor.r, 0.001); totalEmissiveRadiance *= mix(0.2, 1.0, smoothstep(0.06, 0.2, other));",
      );
  };
  m.customProgramCacheKey = () => `feat${pbr}`;
  return m;
}
export function fxMaterial(sheet, k = 2.2) {
  return new THREE.ShaderMaterial({
    uniforms: {
      map: { value: sheet.color },
      matTex: { value: sheet.mat },
      k: { value: k * 5 },
    },
    vertexShader:
      "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
    fragmentShader:
      "uniform sampler2D map; uniform sampler2D matTex; uniform float k; varying vec2 vUv; void main(){ vec3 c = texture2D(map, vUv).rgb; float g = texture2D(matTex, vUv).r; gl_FragColor = vec4(c * g * k, 1.0); }",
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    transparent: true,
  });
}
const glowOf = (style, o = {}) =>
  (o.emissive ?? 2.2) * (style.scene.poolK ?? 1);
export function groundMaterial(maps, style, o = {}) {
  const m = new THREE.MeshStandardMaterial({
    map: maps.color,
    normalMap: maps.normal,
    roughnessMap: maps.orm,
    metalnessMap: maps.orm,
    emissiveMap: maps.emissive,
    emissive: 0xffffff,
    emissiveIntensity: glowOf(style, o),
    roughness: 1,
    metalness: 1,
    envMapIntensity: o.env ?? 1,
  });
  m.normalScale.set(1, -1);
  const uni = {
    detailN: { value: detailNormal() },
    detailK: { value: o.detail ?? 0.045 },
  };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uni);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWPos;")
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvWPos = (modelMatrix * vec4(position, 1.0)).xyz;",
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying vec3 vWPos; uniform sampler2D detailN; uniform float detailK;",
      )
      .replace(
        "#include <normal_fragment_maps>",
        "#include <normal_fragment_maps>\nvec3 dn = texture2D(detailN, vWPos.xz / 18.0).xyz * 2.0 - 1.0; normal = normalize(normal + (viewMatrix * vec4(dn.x, 0.0, -dn.y, 0.0)).xyz * detailK);",
      );
  };
  m.customProgramCacheKey = () => "ground";
  return m;
}

// A sky for reflections, painted on a canvas: a dim dome with a few large soft lights. kind picks the colours.
const ENVS = {
  warm: {
    top: "#2a2f45",
    mid: "#6b4a2e",
    low: "#120c08",
    lights: [
      [0.2, 0.3, 0.2, "#fff0d0", 1],
      [0.62, 0.36, 0.26, "#ffb465", 0.7],
      [0.85, 0.3, 0.16, "#7fb4ff", 0.5],
      [0.42, 0.15, 0.3, "#ffe9c4", 0.45],
    ],
  },
  dusk: {
    top: "#4a5566",
    mid: "#8f7a66",
    low: "#1a1612",
    lights: [
      [0.7, 0.33, 0.22, "#ffe0b0", 1],
      [0.25, 0.3, 0.24, "#9fb8d8", 0.6],
      [0.48, 0.14, 0.3, "#d8dde6", 0.5],
    ],
  },
  cool: {
    top: "#52718a",
    mid: "#9cc4d8",
    low: "#0f2028",
    lights: [
      [0.3, 0.3, 0.24, "#ffffff", 1],
      [0.75, 0.32, 0.22, "#bfefff", 0.8],
      [0.52, 0.12, 0.34, "#e8f6ff", 0.6],
    ],
  },
  night: {
    top: "#1a2230",
    mid: "#2c3644",
    low: "#060606",
    lights: [
      [0.7, 0.3, 0.2, "#a9bcdc", 0.9],
      [0.25, 0.34, 0.14, "#ff5030", 0.6],
      [0.5, 0.12, 0.26, "#6c7d96", 0.6],
    ],
  },
};
export function makeEnv(renderer, kind) {
  const e = ENVS[kind],
    c = document.createElement("canvas");
  c.width = 1024;
  c.height = 512;
  const x = c.getContext("2d"),
    g = x.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, e.top);
  g.addColorStop(0.48, e.mid);
  g.addColorStop(0.56, e.low);
  g.addColorStop(1, e.low);
  x.fillStyle = g;
  x.fillRect(0, 0, 1024, 512);
  x.globalCompositeOperation = "lighter";
  for (const [u, v, r, colr, a] of e.lights)
    for (const du of [-1, 0, 1]) {
      const rg = x.createRadialGradient(
        (u + du) * 1024,
        v * 512,
        0,
        (u + du) * 1024,
        v * 512,
        r * 512,
      );
      rg.addColorStop(0, colr);
      rg.addColorStop(0.35, colr);
      rg.addColorStop(1, "#000");
      x.globalAlpha = a;
      x.fillStyle = rg;
      x.fillRect(0, 0, 1024, 512);
    }
  const t = new THREE.CanvasTexture(c);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  const pm = new THREE.PMREMGenerator(renderer),
    rt = pm.fromEquirectangular(t);
  pm.dispose();
  return rt.texture;
}
// Our own backdrop for a ship in space: a dim dust band and stars.
function spaceBackdrop(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const x = c.getContext("2d");
  x.fillStyle = "#030305";
  x.fillRect(0, 0, w, h);
  x.globalCompositeOperation = "lighter";
  const r = rng(5);
  for (const [u, v, rad, colr, a] of [
    [0.12, 0.2, 0.55, "#4a2a12", 0.6],
    [0.5, 0.05, 0.5, "#3a2410", 0.5],
    [0.95, 0.35, 0.45, "#2a1810", 0.5],
    [0.3, 0.85, 0.4, "#1c1018", 0.5],
    [0.8, 0.9, 0.5, "#0c1630", 0.7],
    [0.62, 0.5, 0.35, "#1a120c", 0.5],
  ]) {
    const g = x.createRadialGradient(u * w, v * h, 0, u * w, v * h, rad * w);
    g.addColorStop(0, colr);
    g.addColorStop(1, "#000");
    x.globalAlpha = a;
    x.fillStyle = g;
    x.fillRect(0, 0, w, h);
  }
  for (let i = 0; i < 1500; i++) {
    const s = r() ** 3;
    x.globalAlpha = 0.25 + s * 0.75;
    x.fillStyle = r() > 0.7 ? "#ffd9b0" : r() > 0.5 ? "#b0c8ff" : "#ffffff";
    const rad = 0.5 + s * 1.5;
    x.beginPath();
    x.arc(r() * w, r() * h, rad, 0, 6.3);
    x.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// What lies behind the map: space, or a haze in the colour of the style's depths.
export function backdrop(style, w, h) {
  if (style.scene.void === "space") return spaceBackdrop(w, h);
  const c = document.createElement("canvas");
  c.width = 4;
  c.height = 256;
  const x = c.getContext("2d"),
    g = x.createLinearGradient(0, 0, 0, 256),
    col = new THREE.Color(style.scene.haze);
  g.addColorStop(0, `#${col.clone().multiplyScalar(0.35).getHexString()}`);
  g.addColorStop(0.45, `#${col.clone().multiplyScalar(1.15).getHexString()}`);
  g.addColorStop(1, `#${col.getHexString()}`);
  x.fillStyle = g;
  x.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const PICK = {
  flagship: {
    wall: [
      "plain-a",
      "light",
      "conduit",
      "plain-b",
      "light",
      "vent",
      "screen",
      "light",
    ],
    wallD: ["d-plain", "d-light"],
    edge: ["rail", "barrier", "rail", "low"],
    edgeD: ["d-rail", "d-low"],
    hull: ["rib", "plain", "rib", "light"],
  },
  military: {
    wall: [
      "plain-b",
      "locker",
      "vent",
      "light",
      "conduit",
      "plain-a",
      "screen",
      "vent",
      "light",
    ],
    wallD: ["d-plain", "d-light"],
    edgeD: ["d-machine", "d-rail", "d-window", "d-machine", "d-low"],
    edge: [
      "machine",
      "window",
      "pipes",
      "machine",
      "rail",
      "crates",
      "mast",
      "console",
      "machine",
      "window",
      "rail",
    ],
    hull: ["rib", "plain", "plain", "light"],
  },
  research: {
    wall: ["plain-a", "light", "screen", "light", "vent", "plain-b", "conduit"],
    wallD: ["d-plain", "d-light"],
    edgeD: ["d-window", "d-machine", "d-window", "d-rail"],
    edge: [
      "window",
      "window",
      "machine",
      "tanks",
      "window",
      "rail",
      "console",
      "window",
      "machine",
      "window",
      "tanks",
    ],
    hull: ["rib", "plain", "light", "plain"],
  },
};
PICK.dim = PICK.military;
for (const pick of new Set(Object.values(PICK)))
  Object.assign(pick, {
    ledge: ["light", "plain"],
    ledgeD: ["d-light", "d-plain"],
    roof: ["plain"],
    roofD: ["d-plain"],
  });

export async function buildWorld(layout, styleName, o = {}) {
  await loadKit();
  const style = STYLES[styleName],
    sheet = await loadSheet(styleName);
  const grid = makeGrid(layout),
    chains = findChains(grid),
    batch = new Batch(),
    placed = [];
  const sets = layout.pick?.[styleName] || PICK[styleName];
  const emit = (name, x, z, rot, info = {}) => {
    placed.push([name, x, z, rot, info.y]);
    batch.add(piece(name), name, [x, info.y || 0, z], rot);
  };
  placeChains(chains, emit, (cat, kind, serial, x, z, info) => {
    const forced = layout.bay?.(cat, kind, x / CELL, z / CELL, info, styleName);
    if (forced) return `${cat}-${forced}`;
    const list = kind === "d" ? sets[`${cat}D`] || [`d-plain`] : sets[cat];
    return `${cat}-${list[serial % list.length]}`;
  });
  placeRamps(grid.ramps, CELL, emit);
  const place = (name, cx, cz, rot = 0, up = 0, tilt) => {
    const y = up + grid.heightAt(cx * CELL, cz * CELL);
    placed.push([name, cx * CELL, cz * CELL, rot, y]);
    batch.add(piece(name), name, [cx * CELL, y, cz * CELL], rot, tilt);
  };
  if (layout.props) layout.props(place, styleName);
  const ground = buildGround(
    grid,
    layout,
    style,
    lightsOf(placed),
    glowOf(style, o.ground),
    LOOK,
  );
  // dress the mass tops: raised plates and plant, kept clear of the rims
  if (layout.topDress !== false) {
    const r = rng((layout.seed || 1) + 40),
      names = [
        "hull-plate-a",
        "hull-plate-b",
        "hull-plate-c",
        "hull-plate-d",
        "hull-plate-e",
        "hull-plate-f",
        "roof-fan",
        "roof-hatch",
        "roof-duct",
        "roof-fins",
        "roof-antenna",
        "roof-pipes",
        "roof-hatch",
        "hull-plate-d",
        "hull-plate-g",
        "hull-plate-h",
        "hull-plate-g",
        "hull-plate-h",
        "roof-hatch",
        "roof-antenna",
      ];
    const need = {
      "hull-plate-a": 150,
      "hull-plate-b": 120,
      "hull-plate-c": 80,
      "hull-plate-d": 75,
      "hull-plate-e": 120,
      "hull-plate-f": 100,
      "roof-fan": 52,
      "roof-hatch": 46,
      "roof-duct": 50,
      "roof-fins": 60,
      "roof-antenna": 20,
      "roof-pipes": 46,
      "hull-plate-g": 40,
      "hull-plate-h": 34,
    };
    const placed = [];
    for (let t = 0; t < (layout.topTries || 900); t++) {
      const x = r() * ground.W,
        z = r() * ground.H,
        k = (z | 0) * ground.W + (x | 0);
      if (ground.S[k] !== ST.mass) continue;
      const nm = names[(r() * names.length) | 0],
        rad = need[nm];
      const long =
        nm === "roof-duct" || nm === "roof-pipes" || nm === "hull-plate-c";
      if (ground.Dt[k] < (long ? rad * 0.5 : rad * 0.8) + 18) continue;
      if (
        placed.some(
          (p) =>
            Math.hypot(p[0] - x, p[1] - z) <
            (p[2] + rad) * (nm.startsWith("hull-plate") && p[3] ? 0.55 : 0.8),
        )
      )
        continue;
      placed.push([x, z, rad, nm.startsWith("hull-plate")]);
      batch.add(
        piece(nm),
        nm,
        [
          x,
          grid.heightAt(x, z) +
            MASS_H +
            (nm.startsWith("hull-plate") ? 0 : 0.2),
          z,
        ],
        ((r() * 8) | 0) * 45,
      );
    }
  }
  const group = new THREE.Group();
  const gm = groundMaterial(ground.maps, style, o.ground || {});
  const gmesh = new THREE.Mesh(ground.geo, gm);
  gmesh.receiveShadow = true;
  gmesh.castShadow = true;
  group.add(gmesh);
  const fm = featureMaterial(sheet, { pbr: o.pbr, glow: o.glow });
  const solid = new THREE.Mesh(batch.geometry("solid"), fm);
  solid.castShadow = true;
  solid.receiveShadow = true;
  group.add(solid);
  const fx = new THREE.Mesh(batch.geometry("fx"), fxMaterial(sheet, o.fxK));
  fx.renderOrder = 5;
  group.add(fx);
  if (style.scene.void !== "space") {
    const far = new THREE.Mesh(
      new THREE.PlaneGeometry(40000, 40000),
      // As the ground of a drop is far from any deck.
      new THREE.MeshStandardMaterial({
        color: `rgb(${hex(style.ground.deep).map((v) => Math.round(v * 0.15))})`,
        emissive: style.scene.haze,
        roughness: 0.85,
        metalness: 0,
      }),
    );
    far.rotation.x = -Math.PI / 2;
    far.position.set(ground.W / 2, -DEPTH - 4, ground.H / 2);
    far.receiveShadow = true;
    group.add(far);
  }
  return {
    group,
    ground,
    batch,
    style,
    sheet,
    grid,
    stats: {
      features: batch.count,
      featureTris: Math.round(batch.tris),
      groundTris: ground.tris,
      byPiece: batch.byPiece,
    },
  };
}

export function lightScene(scene, renderer, world, o = {}) {
  const sc = world.style.scene,
    W = world.ground.W,
    H = world.ground.H;
  scene.environment = makeEnv(renderer, sc.env);
  scene.environmentIntensity = o.envK ?? 1;
  const sun = new THREE.DirectionalLight(sc.sun[0], sc.sun[1] * (o.sunK ?? 1));
  const d = new THREE.Vector3(...(o.sunDir || sc.sunDir)).normalize();
  sun.position.set(W / 2 + d.x * 3000, d.y * 3000, H / 2 + d.z * 3000);
  sun.target.position.set(W / 2, 0, H / 2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  const ext = Math.max(W, H) * 0.62;
  Object.assign(sun.shadow.camera, {
    left: -ext,
    right: ext,
    top: ext,
    bottom: -ext,
    near: 200,
    far: 7000,
  });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 1.2;
  sun.shadow.radius = 3;
  if (o.shadowBox) {
    const [cx, cz, e] = o.shadowBox;
    sun.position.set(cx + d.x * 3000, d.y * 3000, cz + d.z * 3000);
    sun.target.position.set(cx, 0, cz);
    Object.assign(sun.shadow.camera, {
      left: -e,
      right: e,
      top: e,
      bottom: -e,
    });
  }
  scene.add(sun, sun.target);
  scene.add(
    new THREE.HemisphereLight(
      sc.hemi[0],
      sc.hemi[1],
      sc.hemi[2] * (o.hemiK ?? 1),
    ),
  );
  return sun;
}

export function makeRenderer(w, h, pr = 2) {
  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    preserveDrawingBuffer: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(pr);
  renderer.setSize(w, h);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  return renderer;
}
export function render(renderer, scene, camera, o = {}) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rt = new THREE.WebGLRenderTarget(size.x, size.y, {
    type: THREE.HalfFloatType,
    samples: 4,
  });
  const comp = new EffectComposer(renderer, rt);
  comp.setPixelRatio(1);
  comp.setSize(size.x, size.y);
  comp.addPass(new RenderPass(scene, camera));
  if (o.ao !== false) {
    const ao = new GTAOPass(scene, camera, size.x, size.y);
    ao.updateGtaoMaterial({
      radius: o.aoRadius ?? 26,
      distanceExponent: 1.4,
      thickness: 2.2,
      scale: 1.25,
      samples: 16,
      distanceFallOff: 1,
      screenSpaceRadius: false,
    });
    ao.updatePdMaterial({
      lumaPhi: 10,
      depthPhi: 2,
      normalPhi: 3,
      radius: 6,
      rings: 2,
      samples: 16,
    });
    ao.blendIntensity = o.aoK ?? 0.9;
    comp.addPass(ao);
  }
  comp.addPass(
    new UnrealBloomPass(
      size,
      o.bloom ?? 0.26,
      o.bloomR ?? 0.5,
      o.bloomT ?? 1.0,
    ),
  );
  comp.addPass(new OutputPass());
  comp.render();
}

// Plain blocks in place of units, to show the scale.
// heightAt gives the ground under them. A unit on a ramp leans with it.
export function addUnits(scene, list, heightAt = () => 0) {
  for (const u of list) {
    const [w, h, d] = UNIT_SIZES[u.name];
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({
        color: u.team || "#2f7dff",
        envMapIntensity: 0.25,
        roughness: 0.7,
        metalness: 0.05,
      }),
    );
    const x = u.x * CELL,
      z = u.z * CELL,
      up = new THREE.Vector3(
        (heightAt(x - 8, z) - heightAt(x + 8, z)) / 16,
        1,
        (heightAt(x, z - 8) - heightAt(x, z + 8)) / 16,
      ).normalize(),
      turn = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        ((u.rot || 0) * Math.PI) / 180,
      );
    m.quaternion
      .setFromUnitVectors(new THREE.Vector3(0, 1, 0), up)
      .multiply(turn);
    m.position
      .set(x, (u.y || 0) + heightAt(x, z), z)
      .addScaledVector(up, h / 2);
    m.castShadow = true;
    m.receiveShadow = true;
    scene.add(m);
  }
}

// Plain shapes in place of buildings: a base, a band in the team colour and a round top. x and z are in elmos.
export function addBuildings(scene, list) {
  for (const b of list) {
    const [w, h, d] = BUILDING_SIZES[b.name],
      g = new THREE.Group();
    const body = new THREE.MeshStandardMaterial({
        color: "#59636e",
        roughness: 0.6,
        metalness: 0.3,
        envMapIntensity: 0.4,
      }),
      band = new THREE.MeshStandardMaterial({
        color: b.team || "#2f7dff",
        roughness: 0.6,
        metalness: 0.1,
        envMapIntensity: 0.3,
      });
    const add = (geo, mat, y) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.y = y;
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    };
    add(new THREE.BoxGeometry(w, h * 0.3, d), body, h * 0.15);
    add(new THREE.BoxGeometry(w * 0.76, h * 0.06, d * 0.76), band, h * 0.33);
    add(
      new THREE.CylinderGeometry(w * 0.26, w * 0.36, h * 0.44, 8),
      body,
      h * 0.58,
    );
    add(
      new THREE.CylinderGeometry(w * 0.12, w * 0.2, h * 0.2, 8),
      body,
      h * 0.9,
    );
    g.position.set(b.x, 0, b.z);
    scene.add(g);
  }
}
