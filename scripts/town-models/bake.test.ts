import { createHash } from "node:crypto";
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute } from "node:path";
import * as THREE from "three";
import { test } from "vitest";
import { townPalette } from "../../src/conquest/galaxy3d/landmarks/palettes";
import { BUILDINGS } from "../../src/conquest/galaxy3d/towns3d/buildings";
import {
  footprint,
  OPEN_GRID,
  OUTPOST_GRID,
} from "../../src/conquest/galaxy3d/towns3d/layout";
import { dress, LIVERIES } from "../../src/conquest/galaxy3d/towns3d/liveries";
import {
  OUTPOST_COLOURWAYS,
  outpostPaint,
  type SealedPlanetId,
} from "../../src/conquest/galaxy3d/towns3d/outpostColourways";
import { OUTPOSTS } from "../../src/conquest/galaxy3d/towns3d/outposts";
import {
  lampModel,
  postsAlong,
  type RowStyle,
  rowModel,
  signalModel,
  treeModel,
} from "./furniture";
import { GPU_SOURCES, GpuBake } from "./gpu";
import {
  AO_RAYS,
  AO_REACH,
  AO_STRENGTH,
  aoImage,
  bakeNormals,
  bakeShape,
  built,
  DENSITY,
  EDGE_STRENGTH,
  EDGE_WIDTH,
  MM,
  OPEN_PLANETS,
  OUT,
  obj,
  paint,
  png,
  s3o,
  stl,
  unwrap,
  WEATHER_OPEN,
  WEATHER_OUTPOST,
  windowEmission,
} from "./townkit";

const BAKE = process.env.BAKE === "1";
interface Job {
  folder: string;
  name: string;
  outpost: boolean;
  /** Each colourway's name and its geometry. */
  variants: { id: string; geometry: () => THREE.BufferGeometry }[];
}

function jobs(): Job[] {
  const list: Job[] = [];
  for (const m of BUILDINGS) {
    const [w, d] = footprint(m, OPEN_GRID);
    const variants: Job["variants"] = [];
    for (const planet of OPEN_PLANETS) {
      const make = () => built((b) => m.build(b, w, d, townPalette(planet)));
      if (m.filler) {
        variants.push({ id: planet, geometry: make });
        continue;
      }
      for (const l of LIVERIES) {
        if (
          (l.from !== undefined && m.height < l.from) ||
          (l.to !== undefined && m.height > l.to)
        )
          continue;
        variants.push({
          id: `${planet}-${l.id}`,
          geometry: () => {
            const g = make();
            dress(g, 1, l);
            return g;
          },
        });
      }
    }
    list.push({
      folder: m.filler ? "open-town-fillers" : "open-town",
      name: m.id,
      outpost: false,
      variants,
    });
  }
  for (const m of OUTPOSTS) {
    const [w, d] = footprint(m, OUTPOST_GRID);
    const variants: Job["variants"] = [];
    for (const [planet, all] of Object.entries(OUTPOST_COLOURWAYS) as [
      SealedPlanetId,
      typeof OUTPOST_COLOURWAYS.red,
    ][]) {
      const suited = all.filter(
        (c) => !c.families || c.families.includes(m.family),
      );
      for (const c of suited.length > 0 ? suited : all)
        variants.push({
          id: `${planet}-${c.id}`,
          geometry: () =>
            built((b) => m.build(b, w, d, outpostPaint(planet, c))),
        });
    }
    list.push({
      folder: "outpost",
      name: m.id.replace(/^outpost-/, ""),
      outpost: true,
      variants,
    });
  }
  // Persepolis's street furniture. Each row style is one short row along x,
  // grey and in the yellow it takes beside a start square.
  const furniture = (name: string, variants: Job["variants"]) =>
    list.push({ folder: "street-furniture", name, outpost: false, variants });
  const styles: RowStyle[] = [
    "bollards",
    "railing",
    "cabinet",
    "mailbox",
    "shelter",
  ];
  for (const style of styles)
    furniture(
      style,
      [false, true].map((yellow) => ({
        id: yellow ? "yellow" : "grey",
        geometry: () =>
          rowModel(
            { alongX: true, len: FURNITURE_ROW, style, yellow },
            postsAlong(FURNITURE_ROW, false),
          ),
      })),
    );
  furniture("kiosk", [
    {
      id: "standard",
      geometry: () =>
        rowModel({ alongX: true, len: KIOSK, style: "kiosk" }, []),
    },
  ]);
  furniture("street-lamp", [
    { id: "standard", geometry: () => lampModel(1, 0) },
  ]);
  furniture("traffic-signal", [
    { id: "standard", geometry: () => signalModel(1) },
  ]);
  furniture(
    "tree",
    OPEN_PLANETS.map((planet) => ({
      id: planet,
      geometry: () => treeModel(townPalette(planet).tree),
    })),
  );
  return list;
}

/** A street furniture row's length in elmos, and a kiosk's, as Persepolis has them. */
const FURNITURE_ROW = 256;
const KIOSK = 48;

/** Each folder's line in its README. */
const FOLDERS: Record<string, string> = {
  "open-town":
    "Buildings from the open towns on temperate, desert and ice planets.",
  "open-town-fillers":
    "Lot fillers from the open towns: parks, courts, car parks and squares.",
  outpost:
    "Structures from the sealed outposts on red, moon, volcanic and acid planets.",
  "street-furniture":
    "Street furniture from the Persepolis map: rows of bollards and railings, a utility cabinet, a mailbox and a bus shelter in a bollard row, a kiosk, a street lamp, a traffic signal and a tree.",
};
/** How wide a README shows preview pictures in its grid. */
const PREVIEW_SHOWN = 200;
const COLUMNS = 4;
/** A markdown table of `cells`, COLUMNS to a row, under an empty header row. */
function grid(cells: string[]): string {
  const rows = [`|${" |".repeat(COLUMNS)}`, `|${"---|".repeat(COLUMNS)}`];
  for (let i = 0; i < cells.length; i += COLUMNS) {
    const row = cells.slice(i, i + COLUMNS);
    while (row.length < COLUMNS) row.push(" ");
    rows.push(`| ${row.join(" | ")} |`);
  }
  return `${rows.join("\n")}\n`;
}

/** A model as its folder's README and the catalogue list it. */
interface Listed {
  name: string;
  first: string;
  count: number;
}
const colourways = (n: number) =>
  `${n} ${n === 1 ? "colourway" : "colourways"}`;
/** A model's cell in a grid of models, linking to its page under `path`. */
function modelCell(m: Listed, path: string): string {
  const picture = BAKE
    ? `[<img src="${path}previews/${m.first}.png" width="${PREVIEW_SHOWN}" alt="${m.name}">](${path})<br>`
    : "";
  return `${picture}[\`${m.name}\`](${path}), ${colourways(m.count)}`;
}
/** The line at the top of a page that links back up to the pages above it. */
function breadcrumbs(...links: [string, string][]): string {
  return links
    .map(([text, to]) => (to ? `[${text}](${to})` : text))
    .join(" / ");
}
/** The package README's title, which every page links back to. */
const TOP = "Coilbox conquest town models";

/** A model's page: every colourway, with links to its files here and in recoil/. */
function modelReadme(job: Job, size: THREE.Vector3): string {
  const at = (scale: number, unit: string) =>
    `${Math.round(size.x * scale)} by ${Math.round(size.z * scale)} ${unit}, ${Math.round(size.y * scale)} ${unit} tall`;
  const ids = job.variants.map((v) => v.id);
  const files = [
    `[STL](${job.name}.stl)`,
    ...(BAKE ? [`[ambient occlusion map](${job.name}_ao.png)`] : []),
  ];
  const cell = (id: string) => {
    const s3o = `../../recoil/objects3d/${job.folder}-${job.name}-${id}.s3o`;
    const links = [
      `[OBJ](colourways/${job.name}-${id}.obj)`,
      `[texture](textures/${id}.png)`,
      ...(BAKE ? [`[normals](textures/${id}_normals.png)`] : []),
      `[s3o](${s3o})`,
    ];
    const picture = BAKE
      ? `<img src="previews/${id}.png" width="${PREVIEW_SHOWN}" alt="${job.name} in ${id}"><br>`
      : "";
    return `${picture}\`${id}\`<br>${links.join(", ")}`;
  };
  return [
    breadcrumbs(
      [TOP, "../../README.md"],
      [job.folder, "../README.md"],
      [job.name, ""],
    ),
    "",
    `# ${job.name}`,
    "",
    `${colourways(ids.length)}. ${at(MM, "mm")} in the STL and OBJ files, and ${at(S3O_SCALE, "elmos")} as a Recoil model. The [package README](../../README.md) says what each file is.`,
    "",
    `Shared by every colourway: ${files.join(", ")}.`,
    "",
    grid(ids.map(cell)),
  ].join("\n");
}

/** The line in package-README.md that the catalogue replaces. */
const CATALOGUE = "<!-- catalogue -->";
/** Every model in the package, by folder, for the package README. */
function catalogue(shown: Map<string, Listed[]>): string {
  const sections = [...shown].map(([folder, models]) =>
    [
      `### [${folder}](${folder}/)`,
      "",
      FOLDERS[folder],
      "",
      grid(models.map((m) => modelCell(m, `${folder}/${m.name}/`))),
    ].join("\n"),
  );
  return [
    ...sections,
    "### [recoil](recoil/)",
    "",
    "Every model and colourway above as a Recoil `.s3o` model with its textures, ready to copy into a game or map archive.",
    "",
  ].join("\n");
}

/**
 * recoil/'s README. GitHub cannot list a folder with as many files as
 * objects3d/ and unittextures/ hold, so this links to each model's page,
 * whose colourways link to their .s3o files.
 */
function recoilReadme(shown: Map<string, Listed[]>): string {
  return [
    breadcrumbs([TOP, "../README.md"], ["recoil", ""]),
    "",
    "# recoil",
    "",
    "Every model and colourway as a Recoil `.s3o` model in `objects3d/`, with its textures in `unittextures/`. These folders are too large for GitHub to list, so find a model below. Its page links to the `.s3o` of each colourway. The [package README](../README.md) says what each file is.",
    "",
    ...[...shown].flatMap(([folder, models]) => [
      `## [${folder}](../${folder}/)`,
      "",
      ...models.map(
        (m) =>
          `- [\`${m.name}\`](../${folder}/${m.name}/), ${colourways(m.count)}`,
      ),
      "",
    ]),
  ].join("\n");
}

/** Elmos per world unit in the .s3o files: Persepolis's scale, where an open-town lot is 128 elmos. */
const S3O_SCALE = 512;
/**
 * The largest atlas side. Twice townkit's, so the models that fill 2048 at
 * 256 texels per world unit still get twice the detail at 512.
 */
const MAX_SIDE = 4096;
/**
 * The smallest atlas side. A street lamp is 64 texels square at 512 texels
 * per world unit, so small models are baked denser until they fill this.
 */
const MIN_SIDE = 1024;
/** Pattern samples per texel along each side, averaged so fine patterns do not alias. */
const SAMPLES = 2;
/** What the GPU traces. Reaches are in world units, where an open-town lot is 0.25. */
const SHAPE = {
  aoRays: AO_RAYS,
  aoReach: AO_REACH,
  skyRays: 64,
  skyReach: 2,
  overReach: 0.5,
};
const LIGHT = {
  /** Rays per texel for the colour the bounce brings. How much is blocked comes from the AO's rays. */
  bounceRays: 16,
  reach: AO_REACH,
  /** The ground's colour under the model, a mid grey, as the planet under it varies. */
  groundAlbedo: 0.25,
  lampSamples: 512,
  /** A lamp shines 4 times as bright as its colour, where the open sky is 1, so its light shows by day. */
  lampPower: 4,
};
const PICTURE = {
  size: 256,
  /** Samples per pixel along each side. */
  samples: 4,
  /** Towards the sun: low, from the upper left of the picture. */
  sun: [-0.6, 0.55, 0.55] as [number, number, number],
  sunRadius: 0.03,
  contactRays: 8,
  contactReach: AO_REACH,
};
/**
 * Where the package is written. PACKAGE_DIR, an absolute path to a clone of
 * the coilbox-town-assets repo, has it written in place, so git shows what
 * changed and no second copy of the package is kept.
 */
const PACKAGE = process.env.PACKAGE_DIR
  ? `${process.env.PACKAGE_DIR.replace(/\/$/, "")}/`
  : `${OUT}coilbox-town-models/`;
/** The first line of the package's README, which marks a folder as holding the package. */
const PACKAGE_TITLE = `# ${TOP}`;

/**
 * Empty the package folder for a full run, keeping its dotfiles, such as a
 * clone's .git. It refuses a folder that is not empty and does not hold the
 * package, so a mistyped PACKAGE_DIR cannot delete anything else.
 */
function clearPackage() {
  if (process.env.PACKAGE_DIR && !isAbsolute(process.env.PACKAGE_DIR))
    throw new Error("PACKAGE_DIR must be an absolute path");
  if (!existsSync(PACKAGE)) return;
  const names = readdirSync(PACKAGE).filter((n) => !n.startsWith("."));
  if (names.length === 0) return;
  const readme = `${PACKAGE}README.md`;
  if (
    !existsSync(readme) ||
    !readFileSync(readme, "utf8").startsWith(PACKAGE_TITLE)
  )
    throw new Error(
      `${PACKAGE} is not empty and is not the town model package, so it was left alone`,
    );
  for (const n of names) rmSync(`${PACKAGE}${n}`, { recursive: true });
}
/**
 * Baked models kept between runs, outside the package, which a full run
 * deletes. An entry holds one model's files, keyed on every colourway's
 * geometry, the bake code and its settings, and the package hard-links them
 * in, so an unchanged model is never baked twice and takes no extra disk.
 */
const CACHE = new URL(
  "../../docs/reports/town-models/package-bake-cache/",
  import.meta.url,
).pathname;
/**
 * "i/n", as bake-package.sh sets it: bake only this shard's share of the
 * models into the cache, and write no package. A run without SHARD afterwards
 * finds every model in the cache.
 */
const SHARD = process.env.SHARD
  ? (process.env.SHARD.split("/").map(Number) as [number, number])
  : undefined;

/** The bake code and every setting that changes its output. */
const SETTINGS = JSON.stringify([
  ...[
    "./townkit.ts",
    "./gpu.ts",
    "./bake.test.ts",
    "../../src/conquest/galaxy3d/landmarks/material.ts",
  ]
    .map((f) => new URL(f, import.meta.url).pathname)
    .concat(GPU_SOURCES)
    .map((f) => createHash("sha256").update(readFileSync(f)).digest("hex")),
  BAKE,
  DENSITY,
  AO_RAYS,
  AO_REACH,
  AO_STRENGTH,
  EDGE_STRENGTH,
  EDGE_WIDTH,
]);

/** A hash of a geometry's attributes, all of them or all but `skip`. */
function attributesHash(g: THREE.BufferGeometry, skip?: string): string {
  const h = createHash("sha256");
  for (const name of Object.keys(g.attributes).sort()) {
    if (name === skip) continue;
    const a = g.getAttribute(name) as THREE.BufferAttribute;
    h.update(name).update(
      new Uint8Array(a.array.buffer, a.array.byteOffset, a.array.byteLength),
    );
  }
  return h.digest("hex");
}

/** Every file under `dir`, as paths relative to it. */
const filesUnder = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => `${d.parentPath}/${d.name}`.slice(dir.length));

/**
 * Which models shard `i` of `n` bakes. Models are dealt largest first to the
 * shard with the least so far, by atlas texels times triangles, as one model's
 * AO can take as long as dozens of others. Every shard deals the same hand.
 */
function deal(all: Job[], [i, n]: [number, number]): Set<Job> {
  const cost = all.map((j) => {
    const g = j.variants[0].geometry();
    const u = unwrap(g, MAX_SIDE, MIN_SIDE);
    return u.w * u.h * (g.getAttribute("position").count / 3);
  });
  const load = new Array<number>(n).fill(0);
  const mine = new Set<Job>();
  for (const k of Array.from(all.keys()).sort((a, b) => cost[b] - cost[a])) {
    const least = load.indexOf(Math.min(...load));
    load[least] += cost[k];
    if (least === i) mine.add(all[k]);
  }
  return mine;
}

/** Seconds spent per phase of one model's bake. */
class Phases {
  private spent = new Map<string, number>();
  time<T>(phase: string, run: () => T): T {
    const start = performance.now();
    const out = run();
    this.add(phase, start);
    return out;
  }
  async wait<T>(phase: string, run: () => Promise<T>): Promise<T> {
    const start = performance.now();
    const out = await run();
    this.add(phase, start);
    return out;
  }
  private add(phase: string, start: number) {
    this.spent.set(
      phase,
      (this.spent.get(phase) ?? 0) + (performance.now() - start) / 1000,
    );
  }
  line(): string {
    let total = 0;
    const parts: string[] = [];
    for (const [phase, s] of this.spent) {
      total += s;
      parts.push(`${phase}=${s.toFixed(2)}`);
    }
    return `total=${total.toFixed(2)} ${parts.join(" ")}`;
  }
}

interface Meta {
  plan: string;
  texels: number;
  density: number;
}

/**
 * Bake one model into a new cache entry at `entry`: its folder's files under
 * model/, and its Recoil files under recoil/. Written to a side folder and
 * renamed into place last, so a run stopped part way leaves no entry that
 * looks whole.
 */
async function bakeModel(
  job: Job,
  geometries: THREE.BufferGeometry[],
  entry: string,
  t: Phases,
  gpu: () => GpuBake,
) {
  const work = `${entry.slice(0, -1)}.partial/`;
  rmSync(work, { recursive: true, force: true });
  const dir = `${work}model/`;
  const recoil = `${work}recoil/`;
  for (const d of [
    `${dir}textures`,
    `${dir}colourways`,
    `${dir}previews`,
    `${recoil}objects3d`,
    `${recoil}unittextures`,
  ])
    mkdirSync(d, { recursive: true });
  const [first] = geometries;
  const u = t.time("unwrap", () => unwrap(first, MAX_SIDE, MIN_SIDE));
  t.time("stl", () => writeFileSync(`${dir}${job.name}.stl`, stl(first)));
  // Colourways share the shape, so one AO map serves them all.
  first.computeBoundingBox();
  const box = first.boundingBox as THREE.Box3;
  const traced = BAKE
    ? await t.wait("ao", async () => {
        await gpu().load(first, u, box.min.y);
        return gpu().shape(SHAPE);
      })
    : undefined;
  const ao = traced?.ao;
  if (ao)
    t.time("png", () =>
      writeFileSync(`${dir}${job.name}_ao.png`, png(aoImage(ao), u.w, u.h)),
    );
  // Colourways that differ only in colour share a shape: its bake, its
  // second texture and its normal map, which is written once and linked.
  const groups = new Map<string, number[]>();
  job.variants.forEach((_, k) => {
    const key = BAKE
      ? t.time("hash", () => attributesHash(geometries[k], "color"))
      : "";
    groups.set(key, [...(groups.get(key) ?? []), k]);
  });
  for (const members of groups.values()) {
    const lead = job.variants[members[0]].id;
    for (const k of members) {
      const v = job.variants[k];
      t.time("obj", () => {
        const o = obj(`${job.name}-${v.id}`, first, u, v.id);
        writeFileSync(`${dir}colourways/${job.name}-${v.id}.obj`, o.obj);
        writeFileSync(
          `${dir}colourways/${job.name}-${v.id}.mtl`,
          o.mtl.replace("map_Kd textures/", "map_Kd ../textures/") +
            (BAKE ? `map_Bump ../textures/${v.id}_normals.png\n` : ""),
        );
      });
    }
    if (!BAKE || !ao || !traced) continue;
    const g0 = geometries[members[0]];
    const shape = t.time("shape", () =>
      bakeShape(g0, u, job.outpost, true, ao, EDGE_STRENGTH, {
        samples: SAMPLES,
        windows: true,
        weather: {
          sky: traced.sky,
          over: traced.over,
          ground: box.min.y,
          levels: job.outpost ? WEATHER_OUTPOST : WEATHER_OPEN,
        },
      }),
    );
    const pbr = shape.pbr as Uint8Array;
    for (let i = 3; i < pbr.length; i += 4) pbr[i] = 255;
    const pbrPng = t.time("png", () => png(pbr, u.w, u.h, true));
    gpu().setEmission(windowEmission(shape));
    const normals = t.time("normals", () =>
      bakeNormals(g0, u, ao, job.outpost),
    );
    const normalsPng = t.time("png", () => png(normals, u.w, u.h));
    const leadName = `${job.folder}-${job.name}-${lead}`;
    writeFileSync(`${dir}textures/${lead}_normals.png`, normalsPng);
    writeFileSync(`${recoil}unittextures/${leadName}_normals.png`, normalsPng);
    for (const k of members) {
      const v = job.variants[k];
      const g = geometries[k];
      const light = await t.wait("light", () => gpu().light(g, LIGHT));
      const colour = t.time("paint", () => paint(shape, g, light));
      const picture = await t.wait("preview", () =>
        gpu().preview(colour, PICTURE),
      );
      t.time("png", () => {
        writeFileSync(`${dir}textures/${v.id}.png`, png(colour, u.w, u.h));
        writeFileSync(
          `${dir}previews/${v.id}.png`,
          png(picture, PICTURE.size, PICTURE.size, true),
        );
      });
      // Recoil reads tex1's alpha as the team colour mask, 0 keeping the building's own colour,
      // and cuts out any texel whose tex2 alpha is 0.
      const name = `${job.folder}-${job.name}-${v.id}`;
      if (v.id !== lead) {
        linkSync(
          `${dir}textures/${lead}_normals.png`,
          `${dir}textures/${v.id}_normals.png`,
        );
        linkSync(
          `${recoil}unittextures/${leadName}_normals.png`,
          `${recoil}unittextures/${name}_normals.png`,
        );
      }
      for (let i = 3; i < colour.length; i += 4) colour[i] = 0;
      t.time("png", () =>
        writeFileSync(
          `${recoil}unittextures/${name}.png`,
          png(colour, u.w, u.h, true),
        ),
      );
      writeFileSync(`${recoil}unittextures/${name}_2.png`, pbrPng);
      t.time("s3o", () =>
        writeFileSync(
          `${recoil}objects3d/${name}.s3o`,
          s3o(first, u, `${name}.png`, `${name}_2.png`, S3O_SCALE).bytes,
        ),
      );
    }
  }
  const meta: Meta = {
    plan: `${job.folder}/${job.name} atlas=${u.w}x${u.h} density=${u.density.toFixed(0)} variants=${job.variants.length}`,
    texels: u.w * u.h * job.variants.length,
    density: u.density,
  };
  writeFileSync(`${work}meta.json`, JSON.stringify(meta));
  // One entry per model: an older bake of it goes.
  const prefix = `${job.folder}__${job.name}__`;
  for (const old of readdirSync(CACHE))
    if (old.startsWith(prefix) && !old.endsWith(".partial"))
      rmSync(`${CACHE}${old}`, { recursive: true });
  renameSync(work, entry);
}

/** Hard-link a cache entry's files into the package. */
function place(job: Job, entry: string) {
  const links: [string, string][] = [
    ...filesUnder(`${entry}model/`).map((f): [string, string] => [
      `${entry}model/${f}`,
      `${PACKAGE}${job.folder}/${job.name}/${f}`,
    ]),
    ...filesUnder(`${entry}recoil/`).map((f): [string, string] => [
      `${entry}recoil/${f}`,
      `${PACKAGE}recoil/${f}`,
    ]),
  ];
  for (const [from, to] of links) {
    mkdirSync(dirname(to), { recursive: true });
    if (existsSync(to)) unlinkSync(to);
    linkSync(from, to);
  }
}

test("export town models", async () => {
  const all = jobs().filter(
    (j) => !process.env.ONLY || j.name === process.env.ONLY,
  );
  const mine = SHARD ? deal(all, SHARD) : new Set(all);
  if (!process.env.ONLY && !SHARD) clearPackage();
  mkdirSync(CACHE, { recursive: true });
  const lines: string[] = [];
  const timing: string[] = [];
  let texels = 0;
  let files = 0;
  let lowest = Infinity;
  // The GPU bake starts only if a model needs baking, and each shard has its own files.
  let tool: GpuBake | undefined;
  const gpu = () => {
    tool ??= new GpuBake(
      `${CACHE}../gpu-work-${SHARD ? SHARD[0] : "main"}-${process.pid}/`,
    );
    return tool;
  };
  /** Each folder's models, with the colourway its README shows. */
  const shown = new Map<string, Listed[]>();
  try {
    for (const job of all) {
      const folder = shown.get(job.folder) ?? [];
      shown.set(job.folder, folder);
      folder.push({
        name: job.name,
        first: job.variants[0].id,
        count: job.variants.length,
      });
      if (!mine.has(job)) continue;
      const t = new Phases();
      const geometries = t.time("geometry", () =>
        job.variants.map((v) => v.geometry()),
      );
      const key = t.time("hash", () =>
        createHash("sha256")
          .update(SETTINGS)
          .update(job.folder)
          .update(job.name)
          .update(job.outpost ? "outpost" : "open")
          .update(JSON.stringify(job.variants.map((v) => v.id)))
          .update(JSON.stringify(geometries.map((g) => attributesHash(g))))
          .digest("hex")
          .slice(0, 16),
      );
      geometries[0].computeBoundingBox();
      const size = (geometries[0].boundingBox as THREE.Box3).getSize(
        new THREE.Vector3(),
      );
      const entry = `${CACHE}${job.folder}__${job.name}__${key}/`;
      const cached = existsSync(entry);
      if (!cached) await bakeModel(job, geometries, entry, t, gpu);
      timing.push(
        `${job.folder}/${job.name} ${cached ? "cached" : "baked"} ${t.line()}`,
      );
      if (SHARD) continue;
      t.time("place", () => place(job, entry));
      // Written here rather than cached, so a change to the pages needs no
      // rebake. The bounding box is taken before the bake unwraps the shape.
      const readme = `${PACKAGE}${job.folder}/${job.name}/README.md`;
      if (existsSync(readme)) unlinkSync(readme);
      writeFileSync(readme, modelReadme(job, size));
      const meta: Meta = JSON.parse(readFileSync(`${entry}meta.json`, "utf8"));
      lines.push(meta.plan);
      texels += meta.texels;
      files += job.variants.length;
      lowest = Math.min(lowest, meta.density);
    }
  } finally {
    // The tool and its files go however the run ends.
    tool?.close();
  }
  writeFileSync(
    `${OUT}timing${SHARD ? `-${SHARD[0]}` : ""}.txt`,
    `${timing.join("\n")}\n`,
  );
  if (SHARD) return;
  if (!process.env.ONLY) {
    const template = readFileSync(
      new URL("./package-README.md", import.meta.url).pathname,
      "utf8",
    );
    if (!template.includes(CATALOGUE))
      throw new Error(`package-README.md has no ${CATALOGUE} line`);
    writeFileSync(
      `${PACKAGE}README.md`,
      template.replace(CATALOGUE, catalogue(shown)),
    );
    writeFileSync(`${PACKAGE}recoil/README.md`, recoilReadme(shown));
    for (const [folder, models] of shown)
      writeFileSync(
        `${PACKAGE}${folder}/README.md`,
        [
          breadcrumbs([TOP, "../README.md"], [folder, ""]),
          "",
          `# ${folder}`,
          "",
          FOLDERS[folder],
          "",
          grid(models.map((m) => modelCell(m, `${m.name}/`))),
        ].join("\n"),
      );
  }
  lines.push(
    `total colourways=${files} texels=${texels} lowestDensity=${lowest.toFixed(0)}`,
  );
  writeFileSync(`${OUT}plan.txt`, `${lines.join("\n")}\n`);
});
