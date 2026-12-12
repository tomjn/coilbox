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
import {
  BLIND_SHADE,
  COVER,
  ELMO,
  FACADE,
  GLASS_LEAN,
  GLASS_LIFT,
  SPANDREL_SHADE,
  STOREY,
  STOREY_ELMOS,
  WINDOW_LEAN,
  WINDOW_SHADE,
  WINDOWS,
} from "../../src/conquest/galaxy3d/landmarks/facade";
import {
  GROOVE_DEPTH,
  RECESS_DEPTH,
  SEAM_DEPTH,
} from "../../src/conquest/galaxy3d/landmarks/material";
import { type BakeJob, type GpuBake, modelFile } from "./gpu";
import {
  AO_RAYS,
  AO_REACH,
  AO_STRENGTH,
  EDGE_STRENGTH,
  EDGE_WIDTH,
  obj,
  s3o,
  stl,
  unwrap,
  WEATHER_OPEN,
  WEATHER_OUTPOST,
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
export const SAMPLES = 2;
/** What the GPU traces. Reaches are in world units, where an open-town lot is 0.25. */
export const SHAPE = {
  aoRays: AO_RAYS,
  aoReach: AO_REACH,
  skyRays: 64,
  skyReach: 2,
  overReach: 0.5,
};
export const LIGHT = {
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
 * The numbers the bake tool's patterns read from facade.ts and material.ts,
 * so those files stay the one place they are set.
 */
export const FACADE_JOB = {
  elmo: ELMO,
  storey: STOREY,
  storeyElmos: STOREY_ELMOS,
  facade: FACADE,
  windows: WINDOWS,
  cover: COVER,
  windowLean: WINDOW_LEAN,
  glassLean: GLASS_LEAN,
  windowShade: WINDOW_SHADE,
  spandrelShade: SPANDREL_SHADE,
  blindShade: BLIND_SHADE,
  glassLift: GLASS_LIFT,
  seamDepth: SEAM_DEPTH,
  grooveDepth: GROOVE_DEPTH,
  recessDepth: RECESS_DEPTH,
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
    this.record(phase, (performance.now() - start) / 1000);
  }
  /** Add seconds spent elsewhere, such as the bake tool's own count. */
  record(phase: string, seconds: number) {
    this.spent.set(phase, (this.spent.get(phase) ?? 0) + seconds);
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
  first.computeBoundingBox();
  const box = first.boundingBox as THREE.Box3;
  // Colourways that differ only in colour share a shape: its bake, its
  // second texture and its normal map, which is written once and linked.
  const groups = new Map<string, number[]>();
  job.variants.forEach((_, k) => {
    const key = BAKE
      ? t.time("hash", () => attributesHash(geometries[k], "color"))
      : "";
    groups.set(key, [...(groups.get(key) ?? []), k]);
  });
  const shapes = [...groups.values()];
  const named = (k: number) =>
    `${job.folder}-${job.name}-${job.variants[k].id}`;
  for (const members of shapes)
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
  if (BAKE) {
    // The tool traces the light and bakes every texture of the model, and
    // writes its PNG files.
    const colourways = shapes.flatMap((members, group) =>
      members.map((k) => ({
        group,
        geometry: geometries[k],
        texture: `${dir}textures/${job.variants[k].id}.png`,
        preview: `${dir}previews/${job.variants[k].id}.png`,
        recoil: `${recoil}unittextures/${named(k)}.png`,
        recoil2: `${recoil}unittextures/${named(k)}_2.png`,
      })),
    );
    const bake: BakeJob = {
      outpost: job.outpost,
      density: u.density,
      ground: box.min.y,
      samples: SAMPLES,
      edgeStrength: EDGE_STRENGTH,
      edgeWidth: EDGE_WIDTH,
      aoStrength: AO_STRENGTH,
      levels: job.outpost ? WEATHER_OUTPOST : WEATHER_OPEN,
      trace: SHAPE,
      light: LIGHT,
      picture: PICTURE,
      facade: FACADE_JOB,
      ao: `${dir}${job.name}_ao.png`,
      groups: shapes.map((members) => ({
        normals: [
          `${dir}textures/${job.variants[members[0]].id}_normals.png`,
          `${recoil}unittextures/${named(members[0])}_normals.png`,
        ],
      })),
      colourways: colourways.map(({ geometry, ...files }) => files),
    };
    const model = t.time("model", () =>
      modelFile(
        first,
        u,
        box.min.y,
        shapes.map((members) => geometries[members[0]]),
        colourways,
      ),
    );
    const spent = await gpu().bake(bake, model);
    for (const [phase, seconds] of Object.entries(spent))
      t.record(phase, seconds);
    for (const members of shapes) {
      const lead = job.variants[members[0]].id;
      for (const k of members) {
        const v = job.variants[k];
        if (v.id !== lead) {
          linkSync(
            `${dir}textures/${lead}_normals.png`,
            `${dir}textures/${v.id}_normals.png`,
          );
          linkSync(
            `${recoil}unittextures/${named(members[0])}_normals.png`,
            `${recoil}unittextures/${named(k)}_normals.png`,
          );
        }
        // Recoil reads tex1's alpha as the team colour mask, 0 keeping the building's own colour,
        // and cuts out any texel whose tex2 alpha is 0.
        t.time("s3o", () =>
          writeFileSync(
            `${recoil}objects3d/${named(k)}.s3o`,
            s3o(first, u, `${named(k)}.png`, `${named(k)}_2.png`, S3O_SCALE)
              .bytes,
          ),
        );
      }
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
