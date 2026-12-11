/**
 * One model's bake for the town model package, and every setting that changes
 * what it makes. The package's cache keys on this file, so editing the job
 * list or the run in bake.test.ts bakes nothing again.
 */

import { createHash } from "node:crypto";
import {
  linkSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type * as THREE from "three";
import type { GpuBake } from "./gpu";
import {
  AO_RAYS,
  AO_REACH,
  aoImage,
  bakeNormals,
  bakeShape,
  EDGE_STRENGTH,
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

export const BAKE = process.env.BAKE === "1";
export interface Job {
  folder: string;
  name: string;
  outpost: boolean;
  /** Each colourway's name and its geometry. */
  variants: { id: string; geometry: () => THREE.BufferGeometry }[];
}

/** Elmos per world unit in the .s3o files: Persepolis's scale, where an open-town lot is 128 elmos. */
export const S3O_SCALE = 512;
/**
 * The largest atlas side. Twice townkit's, so the models that fill 2048 at
 * 256 texels per world unit still get twice the detail at 512.
 */
export const MAX_SIDE = 4096;
/**
 * The smallest atlas side. A street lamp is 64 texels square at 512 texels
 * per world unit, so small models are baked denser until they fill this.
 */
export const MIN_SIDE = 1024;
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
/** A hash of a geometry's attributes, all of them or all but `skip`. */
export function attributesHash(g: THREE.BufferGeometry, skip?: string): string {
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

/** Seconds spent per phase of one model's bake. */
export class Phases {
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

export interface Meta {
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
export async function bakeModel(
  job: Job,
  geometries: THREE.BufferGeometry[],
  entry: string,
  t: Phases,
  gpu: () => GpuBake,
  /** The bake cache, from which this model's older entries go. */
  cache: string,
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
  for (const old of readdirSync(cache))
    if (old.startsWith(prefix) && !old.endsWith(".partial"))
      rmSync(`${cache}${old}`, { recursive: true });
  renameSync(work, entry);
}
