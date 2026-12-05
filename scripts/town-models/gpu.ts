/**
 * The GPU bake in crates/coilbox-town-bake: built with cargo, started once,
 * and sent one command at a time. Its README in main.rs lists the commands.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface, type Interface } from "node:readline";
import type * as THREE from "three";
import type { Unwrap } from "./townkit";

const ROOT = new URL("../../", import.meta.url).pathname;
/** The tool's source, which the bake cache keys on. */
export const GPU_SOURCES = [
  "crates/coilbox-town-bake/Cargo.toml",
  "crates/coilbox-town-bake/src/main.rs",
  "crates/coilbox-town-bake/src/mesh.rs",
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

  private send(fields: (string | number)[]): Promise<void> {
    if (this.dead) return Promise.reject(new Error(this.dead));
    return new Promise((done, reject) => {
      this.waiting.push((line) =>
        line === "ok"
          ? done()
          : reject(new Error(`GPU bake: ${line.replace(/^error /, "")}`)),
      );
      this.child.stdin?.write(`${fields.join("\t")}\n`);
    });
  }

  close() {
    this.child.stdin?.end();
    rmSync(this.dir, { recursive: true, force: true });
  }

  /** Put a model on the GPU: its triangles, normals, kinds and unwrap. */
  async load(g: THREE.BufferGeometry, u: Unwrap, ground: number) {
    const pos = g.getAttribute("position");
    const nor = g.getAttribute("normal");
    const kind = g.getAttribute("kind");
    const n = pos.count;
    const head = new DataView(new ArrayBuffer(24));
    head.setUint8(0, 0x43);
    head.setUint8(1, 0x54);
    head.setUint8(2, 0x42);
    head.setUint8(3, 0x31);
    head.setUint32(4, n, true);
    head.setUint32(8, u.w, true);
    head.setUint32(12, u.h, true);
    head.setFloat32(16, u.density, true);
    head.setFloat32(20, ground, true);
    const body = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) {
      body[i * 3] = pos.getX(i);
      body[i * 3 + 1] = pos.getY(i);
      body[i * 3 + 2] = pos.getZ(i);
      body[n * 3 + i * 3] = nor.getX(i);
      body[n * 3 + i * 3 + 1] = nor.getY(i);
      body[n * 3 + i * 3 + 2] = nor.getZ(i);
      body[n * 8 + i] = kind.getX(i);
    }
    body.set(u.uv, n * 6);
    const file = `${this.dir}model.bin`;
    writeFileSync(
      file,
      Buffer.concat([Buffer.from(head.buffer), Buffer.from(body.buffer)]),
    );
    await this.send(["load", file]);
  }

  /** The loaded model's AO, open sky above and overhang distance, a float per texel each. */
  async shape(s: {
    aoRays: number;
    aoReach: number;
    skyRays: number;
    skyReach: number;
    overReach: number;
  }): Promise<{ ao: Float32Array; sky: Float32Array; over: Float32Array }> {
    const out = `${this.dir}shape.bin`;
    await this.send([
      "shape",
      out,
      s.aoRays,
      s.aoReach,
      s.skyRays,
      s.skyReach,
      s.overReach,
    ]);
    const all = floats(out);
    const k = all.length / 3;
    return {
      ao: all.subarray(0, k),
      sky: all.subarray(k, 2 * k),
      over: all.subarray(2 * k),
    };
  }

  /** The emission map `light` uses, written once per shape. */
  private emission = "-";

  /** Set the light surfaces give off, RGB per texel, for every `light` until the next call. */
  setEmission(map: Float32Array | undefined) {
    this.emission = "-";
    if (!map) return;
    this.emission = `${this.dir}emission.bin`;
    writeFileSync(
      this.emission,
      Buffer.from(map.buffer, map.byteOffset, map.byteLength),
    );
  }

  /** One colourway's sky light with one bounce and its lamp light, RGB per texel each. */
  async light(
    g: THREE.BufferGeometry,
    s: {
      bounceRays: number;
      reach: number;
      groundAlbedo: number;
      lampSamples: number;
      lampPower: number;
    },
  ): Promise<{ sky: Float32Array; lamp: Float32Array }> {
    const col = g.getAttribute("color");
    const colours = new Float32Array(col.count * 3);
    for (let i = 0; i < col.count; i++)
      for (let c = 0; c < 3; c++) colours[i * 3 + c] = col.getComponent(i, c);
    const file = `${this.dir}colours.bin`;
    const out = `${this.dir}light.bin`;
    writeFileSync(file, Buffer.from(colours.buffer));
    await this.send([
      "light",
      file,
      out,
      s.bounceRays,
      s.reach,
      s.groundAlbedo,
      s.lampSamples,
      s.lampPower,
      this.emission,
    ]);
    const all = floats(out);
    const k = all.length / 2;
    return { sky: all.subarray(0, k), lamp: all.subarray(k) };
  }

  /** A preview picture of the loaded model wearing `texture`, RGBA. */
  async preview(
    texture: Uint8Array,
    s: {
      size: number;
      samples: number;
      sun: [number, number, number];
      sunRadius: number;
      contactRays: number;
      contactReach: number;
    },
  ): Promise<Uint8Array> {
    const file = `${this.dir}texture.bin`;
    const out = `${this.dir}preview.bin`;
    writeFileSync(file, texture);
    await this.send([
      "preview",
      file,
      out,
      s.size,
      s.samples,
      ...s.sun,
      s.sunRadius,
      s.contactRays,
      s.contactReach,
    ]);
    return new Uint8Array(readFileSync(out));
  }
}

function floats(path: string): Float32Array {
  const b = readFileSync(path);
  const out = new Float32Array(b.length / 4);
  new Uint8Array(out.buffer).set(b);
  return out;
}
