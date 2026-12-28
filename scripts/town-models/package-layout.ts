/**
 * How a model's cached bake is laid out in the package. Every image is stored
 * once. The colour texture lives only in recoil/unittextures/, with its alpha
 * at 0 as Recoil needs, and each OBJ's .mtl points there. Colourways that share
 * a shape share one second texture and one normal map, named after the first
 * colourway that has them. Kept out of bake.test.ts, whose source is part of
 * every bake's cache key, so changing the layout never rebakes a model.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

/** The shared Recoil textures one colourway uses, as names in unittextures/. */
export interface Shared {
  texture2: string;
  normals: string;
}

/** An .s3o with its second texture renamed. That name is the last thing in the file. */
export function withTexture2(s3o: Buffer, name: string): Buffer {
  const at = s3o.readUInt32LE(48);
  return Buffer.concat([s3o.subarray(0, at), Buffer.from(`${name}\0`)]);
}

const filesUnder = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => `${d.parentPath}/${d.name}`.slice(dir.length));

/** Make `to` a hard link to `from`, or write `body` there, over whatever was there. */
function put(to: string, from: string | Buffer) {
  mkdirSync(dirname(to), { recursive: true });
  if (existsSync(to)) unlinkSync(to);
  if (typeof from === "string") linkSync(from, to);
  else writeFileSync(to, from);
}

/**
 * The files in the package's recoil/ folder that can be a colourway's own.
 * `name` is the folder, model and colourway, joined with hyphens.
 */
export function recoilFiles(name: string): string[] {
  return [
    `recoil/objects3d/${name}.s3o`,
    `recoil/unittextures/${name}.png`,
    `recoil/unittextures/${name}_2.png`,
    `recoil/unittextures/${name}_normals.png`,
  ];
}

/**
 * Lay the cache entry `entry` of model `model` in `folder` into the package
 * at `pkg`, and return the shared textures each of its colourways `ids` uses.
 * A bake without textures has no Recoil files, and returns no colourways.
 */
export function placeEntry(
  entry: string,
  pkg: string,
  folder: string,
  model: string,
  ids: readonly string[],
): Record<string, Shared> {
  const here = `${pkg}${folder}/${model}/`;
  const units = `${pkg}recoil/unittextures/`;
  const fromModel = `${entry}model/`;
  const fromRecoil = `${entry}recoil/`;
  const shared: Record<string, Shared> = {};
  // The first colourway with each image gives it its name.
  const first = new Map<string, string>();
  const once = (file: string, own: string): string => {
    const hash = createHash("sha256").update(readFileSync(file)).digest("hex");
    const name = first.get(hash);
    if (name) return name;
    first.set(hash, own);
    put(`${units}${own}`, file);
    return own;
  };
  for (const id of ids) {
    const name = `${folder}-${model}-${id}`;
    const s3o = `${fromRecoil}objects3d/${name}.s3o`;
    if (!existsSync(s3o)) continue;
    put(`${units}${name}.png`, `${fromRecoil}unittextures/${name}.png`);
    const texture2 = once(
      `${fromRecoil}unittextures/${name}_2.png`,
      `${name}_2.png`,
    );
    const normals = once(
      `${fromRecoil}unittextures/${name}_normals.png`,
      `${name}_normals.png`,
    );
    shared[id] = { texture2, normals };
    put(
      `${pkg}recoil/objects3d/${name}.s3o`,
      texture2 === `${name}_2.png`
        ? s3o
        : withTexture2(readFileSync(s3o), texture2),
    );
  }
  const up = "../../../recoil/unittextures/";
  for (const f of filesUnder(fromModel)) {
    if (f.startsWith("textures/")) continue;
    const id = ids.find((i) => f === `colourways/${model}-${i}.mtl`);
    if (id === undefined || !shared[id]) {
      put(`${here}${f}`, `${fromModel}${f}`);
      continue;
    }
    const mtl = readFileSync(`${fromModel}${f}`, "utf8")
      .replace(/^map_Kd .*$/m, `map_Kd ${up}${folder}-${model}-${id}.png`)
      .replace(/^map_Bump .*$/m, `map_Bump ${up}${shared[id].normals}`);
    put(`${here}${f}`, Buffer.from(mtl));
  }
  return shared;
}
