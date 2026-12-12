/**
 * The bake tool in crates/coilbox-town-bake: built with cargo, started once,
 * and sent one model at a time. It traces the light on the GPU and bakes the
 * textures on every core. Its README in main.rs lists the command.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface, type Interface } from "node:readline";
import type * as THREE from "three";
import type { Unwrap } from "./townkit";

const ROOT = new URL("../../", import.meta.url).pathname;
/**
 * The tool's source, which every model's cache key hashes. Not `window.rs`,
 * which only models with windows run: `packageWindowsKey` in bake-keys.ts adds it.
 */
export const GPU_SOURCES = [
  "crates/coilbox-town-bake/Cargo.toml",
  "crates/coilbox-town-bake/src/main.rs",
  "crates/coilbox-town-bake/src/bake.rs",
  "crates/coilbox-town-bake/src/bakemath.rs",
  "crates/coilbox-town-bake/src/mesh.rs",
  "crates/coilbox-town-bake/src/pattern.rs",
  "crates/coilbox-town-bake/src/pngout.rs",
  "crates/coilbox-town-bake/src/texels.rs",
  "crates/coilbox-town-bake/src/v8math.rs",
  "crates/coilbox-town-bake/src/gpu.rs",
  "crates/coilbox-town-bake/src/trace.wgsl",
  "crates/coilbox-town-bake/src/shape.wgsl",
  "crates/coilbox-town-bake/src/light.wgsl",
  "crates/coilbox-town-bake/src/preview.wgsl",
].map((f) => `${ROOT}${f}`);

/** Build the tool in release and return its path. Cargo does nothing when it is current. */
function build(): string {
  execFileSync(
    "cargo",
    ["build", "--release", "--quiet", "-p", "coilbox-town-bake"],
    { cwd: ROOT, stdio: ["ignore", "inherit", "inherit"] },
  );
  // Cargo reads a relative target folder from the cwd it was given, ROOT.
  const target = resolve(ROOT, process.env.CARGO_TARGET_DIR ?? "target");
  return `${target}/release/coilbox-town-bake`;
}

export class GpuBake {
  private child: ChildProcess;
  private lines: Interface;
  private waiting: ((line: string) => void)[] = [];
  private stderr = "";
  /** Why the tool stopped, once it has. */
  private dead?: string;
  /** Where files for the tool go, one set at a time. */
  private dir: string;

  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
    this.child = spawn(build(), [], { stdio: ["pipe", "pipe", "pipe"] });
    this.child.stderr?.on("data", (d) => {
      this.stderr += d;
    });
    this.lines = createInterface({ input: this.child.stdout as never });
    this.lines.on("line", (line) => this.waiting.shift()?.(line));
    const stop = (why: string) => {
      this.dead ??= why;
      for (const w of this.waiting.splice(0)) w(`error ${this.dead}`);
    };
    this.child.on("error", (e) => stop(`GPU bake could not run: ${e.message}`));
    this.child.on("exit", (code) =>
      stop(`GPU bake exited with ${code}: ${this.stderr.trim()}`),
    );
    this.child.stdin?.on("error", (e) => stop(`GPU bake input: ${e.message}`));
  }

  /** Send a command and answer what follows the tool's `ok`. */
  private send(fields: (string | number)[]): Promise<string> {
    if (this.dead) return Promise.reject(new Error(this.dead));
    return new Promise((done, reject) => {
      this.waiting.push((line) =>
        line === "ok" || line.startsWith("ok ")
          ? done(line.slice(3))
          : reject(new Error(`GPU bake: ${line.replace(/^error /, "")}`)),
      );
      this.child.stdin?.write(`${fields.join("\t")}\n`);
    });
  }

  close() {
    this.child.stdin?.end();
    rmSync(this.dir, { recursive: true, force: true });
  }

  /**
   * Bake a whole model and write its PNG files. Answers the seconds each
   * phase took, by name.
   */
  async bake(job: BakeJob, model: Buffer): Promise<Record<string, number>> {
    const meshFile = `${this.dir}model.bin`;
    const jobFile = `${this.dir}job.json`;
    writeFileSync(meshFile, model);
    writeFileSync(jobFile, JSON.stringify({ ...job, mesh: meshFile }));
    const reply = await this.send(["bake", jobFile]);
    return Object.fromEntries(
      reply
        .trim()
        .split(" ")
        .map((kv) => {
          const [k, v] = kv.split("=");
          return [k, Number(v)];
        }),
    );
  }
}

/** The names of what a model's bake writes, as the tool is told them. */
export interface BakeJob {
  outpost: boolean;
  /** Texels per world unit as the unwrap computed it. */
  density: number;
  ground: number;
  samples: number;
  edgeStrength: number;
  edgeWidth: number;
  aoStrength: number;
  levels: { grime: number; streak: number; bleach: number; scuff: number };
  trace: {
    aoRays: number;
    aoReach: number;
    skyRays: number;
    skyReach: number;
    overReach: number;
  };
  light: {
    bounceRays: number;
    reach: number;
    groundAlbedo: number;
    lampSamples: number;
    lampPower: number;
  };
  /** The preview pictures. Left out, none is drawn. */
  picture?: {
    size: number;
    samples: number;
    sun: [number, number, number];
    sunRadius: number;
    contactRays: number;
    contactReach: number;
  };
  /** The numbers the patterns read from facade.ts and material.ts. */
  facade: object;
  /** Where the AO picture goes, if anything reads it. */
  ao?: string;
  /** Write each colourway's `recoil` file as raw RGBA bytes, not a PNG. */
  rawColour?: boolean;
  /** Per shape group, where its normal map goes: the same file in each place. */
  groups: { normals: string[] }[];
  /** Per colourway, its group and where its files go. */
  colourways: {
    group: number;
    texture?: string;
    preview?: string;
    recoil: string;
    recoil2: string;
  }[];
}

/**
 * The model file the tool reads: "CTB2", the vertex count, atlas size,
 * density and ground height, the number of groups and colourways, the first
 * colourway's positions, normals, texel coordinates and kinds, each shape
 * group's attributes and each colourway's colours. See `Model::read` in
 * crates/coilbox-town-bake/src/bake.rs.
 */
export function modelFile(
  first: THREE.BufferGeometry,
  u: Unwrap,
  ground: number,
  groups: THREE.BufferGeometry[],
  colourways: { group: number; geometry: THREE.BufferGeometry }[],
): Buffer {
  const n = first.getAttribute("position").count;
  const head = new DataView(new ArrayBuffer(32));
  "CTB2".split("").forEach((c, i) => {
    head.setUint8(i, c.charCodeAt(0));
  });
  head.setUint32(4, n, true);
  head.setUint32(8, u.w, true);
  head.setUint32(12, u.h, true);
  head.setFloat32(16, u.density, true);
  head.setFloat32(20, ground, true);
  head.setUint32(24, groups.length, true);
  head.setUint32(28, colourways.length, true);
  const parts: Buffer[] = [Buffer.from(head.buffer)];
  const floats = (a: ArrayLike<number>) => {
    const f = new Float32Array(a);
    parts.push(Buffer.from(f.buffer, f.byteOffset, f.byteLength));
  };
  const word = (v: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v);
    parts.push(b);
  };
  /** An attribute's values, a flat list of its components. */
  const values = (g: THREE.BufferGeometry, name: string, size: number) => {
    const a = g.getAttribute(name);
    const out = new Float32Array(a.count * size);
    for (let i = 0; i < a.count; i++)
      for (let c = 0; c < size; c++) out[i * size + c] = a.getComponent(i, c);
    return out;
  };
  floats(values(first, "position", 3));
  floats(values(first, "normal", 3));
  floats(u.uv);
  floats(values(first, "kind", 1));
  const extras = ["openings", "faceU", "faceW", "faceRise"];
  for (const g of groups) {
    word(
      extras.reduce((f, name, i) => f | (g.hasAttribute(name) ? 1 << i : 0), 0),
    );
    floats(values(g, "position", 3));
    floats(values(g, "normal", 3));
    floats(values(g, "kind", 1));
    for (const name of extras)
      if (g.hasAttribute(name)) floats(values(g, name, 1));
  }
  for (const c of colourways) {
    word(c.group);
    floats(values(c.geometry, "color", 3));
  }
  return Buffer.concat(parts);
}
