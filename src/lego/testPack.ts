import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import {
  type LegoPackManifest,
  type LoadedPack,
  mergePacks,
  type PackSource,
} from "./pack";

/** The first library's own pack, as the loader reads it off disk. */
export function bundledSource(): PackSource {
  // From where the tests run, because a DOM test has no file URL to start at.
  const dir = `${process.cwd()}/src-tauri/legoparts/`;
  const manifest = JSON.parse(
    readFileSync(`${dir}pack.json`, "utf8"),
  ) as LegoPackManifest;
  const blob = new Uint8Array(gunzipSync(readFileSync(`${dir}parts.bin.gz`)));
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const vo = view.getUint32(16, true),
    vb = view.getUint32(20, true),
    io = view.getUint32(24, true),
    ib = view.getUint32(28, true);
  const vertices = new Float32Array(blob.slice(vo, vo + vb).buffer);
  const indices = new Uint16Array(blob.slice(io, io + ib).buffer);
  return { manifest, vertices, indices };
}

export function bundledPack(): LoadedPack {
  const source = bundledSource();
  const { manifest, vertices, indices } = source;
  const merged = mergePacks([source]);
  return {
    ...merged,
    vertices,
    indices,
    library: { packs: [manifest], atlases: [], dir: "", problems: [] },
  };
}
