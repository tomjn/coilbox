import { createHash } from "node:crypto";
import {
  copyFileSync,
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
import { dirname } from "node:path";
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
import { previewPaint, previewShape } from "./preview";
import {
  AO_RAYS,
  AO_REACH,
  AO_STRENGTH,
  aoImage,
  bakeAo,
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
  type ShapeBake,
  s3o,
  stl,
  unwrap,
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
/** Preview pictures' side in pixels, and how wide a README shows them in its grid. */
const PREVIEW = 256;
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

/** Elmos per world unit in the .s3o files: Persepolis's scale, where an open-town lot is 128 elmos. */
const S3O_SCALE = 512;
/** The package is written here, to be copied into the coilbox-town-assets repo. */
const PACKAGE = `${OUT}coilbox-town-models/`;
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
    "./preview.ts",
    "./bake.test.ts",
    "../../src/conquest/galaxy3d/landmarks/material.ts",
  ].map((f) =>
    createHash("sha256")
      .update(readFileSync(new URL(f, import.meta.url).pathname))
      .digest("hex"),
  ),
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
    const u = unwrap(g);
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
    this.spent.set(
      phase,
      (this.spent.get(phase) ?? 0) + (performance.now() - start) / 1000,
    );
    return out;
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
function bakeModel(
  job: Job,
  geometries: THREE.BufferGeometry[],
  entry: string,
  t: Phases,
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
  const u = t.time("unwrap", () => unwrap(first));
  t.time("stl", () => writeFileSync(`${dir}${job.name}.stl`, stl(first)));
  // Colourways share the shape, so one AO map and one preview layout serve them all.
  first.computeBoundingBox();
  const box = first.boundingBox as THREE.Box3;
  const ao = BAKE ? t.time("ao", () => bakeAo(first, u, box.min.y)) : undefined;
  if (ao)
    t.time("png", () =>
      writeFileSync(`${dir}${job.name}_ao.png`, png(aoImage(ao), u.w, u.h)),
    );
  const pictures = BAKE
    ? t.time("preview", () => previewShape(first, u, PREVIEW))
    : undefined;
  /** Each shape's bake and its second texture's PNG, as colourways that differ only in colour share them. */
  const shapes = new Map<string, { shape: ShapeBake; pbr: Buffer }>();
  job.variants.forEach((v, k) => {
    const g = geometries[k];
    t.time("obj", () => {
      const o = obj(`${job.name}-${v.id}`, first, u, v.id);
      writeFileSync(`${dir}colourways/${job.name}-${v.id}.obj`, o.obj);
      writeFileSync(
        `${dir}colourways/${job.name}-${v.id}.mtl`,
        o.mtl.replace("map_Kd textures/", "map_Kd ../textures/"),
      );
    });
    if (!BAKE || !ao || !pictures) return;
    const key = t.time("hash", () => attributesHash(g, "color"));
    let shaped = shapes.get(key);
    if (!shaped) {
      const shape = t.time("shape", () =>
        bakeShape(g, u, job.outpost, true, ao),
      );
      const pbr = shape.pbr as Uint8Array;
      for (let i = 3; i < pbr.length; i += 4) pbr[i] = 255;
      shaped = { shape, pbr: t.time("png", () => png(pbr, u.w, u.h, true)) };
      shapes.set(key, shaped);
    }
    const colour = t.time("paint", () => paint(shaped.shape, g));
    const picture = t.time("preview", () => previewPaint(pictures, colour));
    t.time("png", () => {
      writeFileSync(`${dir}textures/${v.id}.png`, png(colour, u.w, u.h));
      writeFileSync(
        `${dir}previews/${v.id}.png`,
        png(picture, PREVIEW, PREVIEW, true),
      );
    });
    // Recoil reads tex1's alpha as the team colour mask, 0 keeping the building's own colour,
    // and cuts out any texel whose tex2 alpha is 0.
    const name = `${job.folder}-${job.name}-${v.id}`;
    for (let i = 3; i < colour.length; i += 4) colour[i] = 0;
    t.time("png", () =>
      writeFileSync(
        `${recoil}unittextures/${name}.png`,
        png(colour, u.w, u.h, true),
      ),
    );
    writeFileSync(`${recoil}unittextures/${name}_2.png`, shaped.pbr);
    t.time("s3o", () =>
      writeFileSync(
        `${recoil}objects3d/${name}.s3o`,
        s3o(first, u, `${name}.png`, `${name}_2.png`, S3O_SCALE).bytes,
      ),
    );
  });
  const size = box.getSize(new THREE.Vector3());
  const at = (scale: number, unit: string) =>
    `${Math.round(size.x * scale)} by ${Math.round(size.z * scale)} ${unit}, ${Math.round(size.y * scale)} ${unit} tall`;
  const ids = job.variants.map((v) => v.id);
  writeFileSync(
    `${dir}README.md`,
    [
      `# ${job.name}`,
      "",
      `${ids.length} ${ids.length === 1 ? "colourway" : "colourways"}. ${at(MM, "mm")} in the STL and OBJ files, and ${at(S3O_SCALE, "elmos")} as a Recoil model. The [package README](../../README.md) says what each file is.`,
      "",
      BAKE
        ? grid(
            ids.map(
              (id) =>
                `<img src="previews/${id}.png" width="${PREVIEW_SHOWN}" alt="${job.name} in ${id}"><br>\`${id}\``,
            ),
          )
        : ids.map((id) => `- \`${id}\``).join("\n"),
    ].join("\n"),
  );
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

test("export town models", () => {
  const all = jobs().filter(
    (j) => !process.env.ONLY || j.name === process.env.ONLY,
  );
  const mine = SHARD ? deal(all, SHARD) : new Set(all);
  if (!process.env.ONLY && !SHARD)
    rmSync(PACKAGE, { recursive: true, force: true });
  mkdirSync(CACHE, { recursive: true });
  const lines: string[] = [];
  const timing: string[] = [];
  let texels = 0;
  let files = 0;
  let lowest = Infinity;
  /** Each folder's models, with the colourway its README shows. */
  const shown = new Map<
    string,
    { name: string; first: string; count: number }[]
  >();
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
    const entry = `${CACHE}${job.folder}__${job.name}__${key}/`;
    const cached = existsSync(entry);
    if (!cached) bakeModel(job, geometries, entry, t);
    timing.push(
      `${job.folder}/${job.name} ${cached ? "cached" : "baked"} ${t.line()}`,
    );
    if (SHARD) continue;
    t.time("place", () => place(job, entry));
    const meta: Meta = JSON.parse(readFileSync(`${entry}meta.json`, "utf8"));
    lines.push(meta.plan);
    texels += meta.texels;
    files += job.variants.length;
    lowest = Math.min(lowest, meta.density);
  }
  writeFileSync(
    `${OUT}timing${SHARD ? `-${SHARD[0]}` : ""}.txt`,
    `${timing.join("\n")}\n`,
  );
  if (SHARD) return;
  if (!process.env.ONLY) {
    copyFileSync(
      new URL("./package-README.md", import.meta.url).pathname,
      `${PACKAGE}README.md`,
    );
    for (const [folder, models] of shown)
      writeFileSync(
        `${PACKAGE}${folder}/README.md`,
        [
          `# ${folder}`,
          "",
          FOLDERS[folder],
          "",
          grid(
            models.map(
              (m) =>
                `${BAKE ? `[<img src="${m.name}/previews/${m.first}.png" width="${PREVIEW_SHOWN}" alt="${m.name}">](${m.name}/)<br>` : ""}[\`${m.name}\`](${m.name}/), ${m.count} ${m.count === 1 ? "colourway" : "colourways"}`,
            ),
          ),
        ].join("\n"),
      );
  }
  lines.push(
    `total colourways=${files} texels=${texels} lowestDensity=${lowest.toFixed(0)}`,
  );
  writeFileSync(`${OUT}plan.txt`, `${lines.join("\n")}\n`);
});
