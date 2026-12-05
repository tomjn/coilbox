import {
  copyFileSync,
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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
import { preview } from "./preview";
import {
  aoImage,
  bake,
  bakeAo,
  built,
  MM,
  OPEN_PLANETS,
  OUT,
  obj,
  png,
  s3o,
  stl,
  unwrap,
} from "./townkit";

const BAKE = process.env.BAKE === "1";
/**
 * Carry on a run that stopped part way: keep the package and skip every model
 * whose README is written, as that is the last file a model gets. plan.txt
 * then lists only the models this run baked.
 */
const RESUME = process.env.RESUME === "1";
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

test("export town models", () => {
  if (!process.env.ONLY && !RESUME)
    rmSync(PACKAGE, { recursive: true, force: true });
  const recoil = `${PACKAGE}recoil/`;
  mkdirSync(`${recoil}objects3d`, { recursive: true });
  mkdirSync(`${recoil}unittextures`, { recursive: true });
  const lines: string[] = [];
  let texels = 0;
  let files = 0;
  let lowest = Infinity;
  /** Each folder's models, with the colourway its README shows. */
  const shown = new Map<
    string,
    { name: string; first: string; count: number }[]
  >();
  for (const job of jobs().filter(
    (j) => !process.env.ONLY || j.name === process.env.ONLY,
  )) {
    const dir = `${PACKAGE}${job.folder}/${job.name}/`;
    const folder = shown.get(job.folder) ?? [];
    shown.set(job.folder, folder);
    folder.push({
      name: job.name,
      first: job.variants[0].id,
      count: job.variants.length,
    });
    if (RESUME && existsSync(`${dir}README.md`)) continue;
    mkdirSync(`${dir}textures`, { recursive: true });
    mkdirSync(`${dir}colourways`, { recursive: true });
    if (BAKE) mkdirSync(`${dir}previews`, { recursive: true });
    const first = job.variants[0].geometry();
    const u = unwrap(first);
    lowest = Math.min(lowest, u.density);
    writeFileSync(`${dir}${job.name}.stl`, stl(first));
    texels += u.w * u.h * job.variants.length;
    files += job.variants.length;
    lines.push(
      `${job.folder}/${job.name} atlas=${u.w}x${u.h} density=${u.density.toFixed(0)} variants=${job.variants.length}`,
    );
    // Colourways share the shape, so one AO map serves them all.
    first.computeBoundingBox();
    const ao = BAKE
      ? bakeAo(first, u, (first.boundingBox as THREE.Box3).min.y)
      : undefined;
    if (ao)
      writeFileSync(`${dir}${job.name}_ao.png`, png(aoImage(ao), u.w, u.h));
    for (const v of job.variants) {
      const o = obj(`${job.name}-${v.id}`, first, u, v.id);
      writeFileSync(`${dir}colourways/${job.name}-${v.id}.obj`, o.obj);
      writeFileSync(
        `${dir}colourways/${job.name}-${v.id}.mtl`,
        o.mtl.replace("map_Kd textures/", "map_Kd ../textures/"),
      );
      if (!BAKE) continue;
      const pbr = new Uint8Array(u.w * u.h * 4);
      const colour = bake(v.geometry(), u, job.outpost, pbr, ao);
      writeFileSync(`${dir}textures/${v.id}.png`, png(colour, u.w, u.h));
      writeFileSync(
        `${dir}previews/${v.id}.png`,
        png(preview(first, u, colour, PREVIEW), PREVIEW, PREVIEW, true),
      );
      // Recoil reads tex1's alpha as the team colour mask, 0 keeping the building's own colour,
      // and cuts out any texel whose tex2 alpha is 0.
      const name = `${job.folder}-${job.name}-${v.id}`;
      for (let i = 3; i < colour.length; i += 4) colour[i] = 0;
      for (let i = 3; i < pbr.length; i += 4) pbr[i] = 255;
      writeFileSync(
        `${recoil}unittextures/${name}.png`,
        png(colour, u.w, u.h, true),
      );
      writeFileSync(
        `${recoil}unittextures/${name}_2.png`,
        png(pbr, u.w, u.h, true),
      );
      writeFileSync(
        `${recoil}objects3d/${name}.s3o`,
        s3o(first, u, `${name}.png`, `${name}_2.png`, S3O_SCALE).bytes,
      );
    }
    const size = (first.boundingBox as THREE.Box3).getSize(new THREE.Vector3());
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
  }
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
