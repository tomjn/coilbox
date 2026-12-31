/**
 * Emits the parts pack: a manifest, a geometry blob and the atlas.
 *
 * The blob has no directory of its own. `pack.json` carries the index, so
 * search and filtering never touch the geometry, and the app can show a full
 * picker before the blob has finished arriving.
 *
 * It ships gzipped because that is what both the repository and the installer
 * pay for it. The frontend inflates it once with fflate, already a dependency.
 *
 * The vertex record is deliberately the same 32 bytes as the s3o vertex record,
 * so exporting a part is a transform and a copy rather than a conversion.
 */

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

export const PACK_SCHEMA_VERSION = 1;
export const BLOB_MAGIC = "CBLEGO\0\0";
export const BLOB_VERSION = 1;
export const VERTEX_STRIDE = 32;
/** The step most of the bundled parts sit on: 295 of 373 have all three sides on it. */
export const PART_UNIT = 0.25;
/**
 * The plain rectangles of the atlas a generated shape tiles, one per colourway,
 * in the pack's UVs with v up from the bottom. Measured in #3326: each is a 64
 * pixel square of even surface with an 8 pixel margin of the same surface, and
 * `tile` is 64 pixels over the pack's 41.1 atlas pixels per pack unit.
 */
export const SWATCHES = [
  {
    id: "green",
    uv: { min: [0.168, 0.9492], max: [0.1992, 0.9805] },
    tile: 1.56,
  },
  {
    id: "tan",
    uv: { min: [0.5796, 0.9492], max: [0.6108, 0.9805] },
    tile: 1.56,
  },
  {
    id: "grey",
    uv: { min: [0.9639, 0.2813], max: [0.9951, 0.3125] },
    tile: 1.56,
  },
];
/**
 * The round panels of the atlas a generated shape can show on its flat ends,
 * one per colourway, in the pack's UVs with v up from the bottom (#4398). Each
 * is the seven spoked wheel drawn in that colourway's column. Measured on the
 * 2048 pixel atlas: centres at pixels (125, 1490), (808, 1490) and (1489,
 * 1490), with the background starting 68 pixels out. The radius is 66 pixels,
 * which keeps the rim and stops short of its soft edge.
 */
export const ROUND_PANELS = [
  { id: "green", centre: [0.061035, 0.272461], radius: 0.032227 },
  { id: "tan", centre: [0.394531, 0.272461], radius: 0.032227 },
  { id: "grey", centre: [0.727051, 0.272461], radius: 0.032227 },
];

const BLOB_HEADER_SIZE = 32;

/**
 * @param {object} options
 * @param {string} options.outDir
 * @param {string} options.packId
 * @param {string} options.name what coilbox calls the pack on screen
 * @param {string} options.version
 * @param {object} options.source provenance: file names and hashes
 * @param {string} options.licence
 * @param {Array<{ mesh: import("./mesh.mjs").PartMesh, meta: object }>} options.parts
 * @param {{ width: number, height: number }} options.atlas
 * @param {Array<{ id: string, label: string }>} options.categories
 * @param {Array<{ id: string, label: string }>} [options.colourways] when they are not the categories
 * @param {{ tex1: string, tex2?: string, normal?: string }} [options.textures]
 * @param {number} [options.unit]
 * @param {number} [options.shapeSize]
 * @param {object[]} [options.swatches]
 * @param {object[]} [options.roundPanels]
 */
export function writePack({
  outDir,
  packId,
  name,
  version,
  source,
  licence,
  parts,
  atlas,
  categories,
  colourways,
  textures = { tex1: "atlas.png" },
  unit = PART_UNIT,
  shapeSize,
  swatches = SWATCHES,
  roundPanels = ROUND_PANELS,
}) {
  mkdirSync(outDir, { recursive: true });

  const vertexChunks = [];
  const indexChunks = [];
  let vertexCursor = 0;
  let indexCursor = 0;
  const index = [];

  for (const { mesh, meta } of parts) {
    const indexBytes = mesh.indices.byteLength;
    // Keep every run 4-byte aligned so a Uint16Array view never straddles.
    const padding = (4 - (indexBytes % 4)) % 4;

    vertexChunks.push(
      Buffer.from(
        mesh.vertices.buffer,
        mesh.vertices.byteOffset,
        mesh.vertices.byteLength,
      ),
    );
    indexChunks.push(
      Buffer.from(mesh.indices.buffer, mesh.indices.byteOffset, indexBytes),
    );
    if (padding) indexChunks.push(Buffer.alloc(padding));

    index.push({
      ...meta,
      shapeId: mesh.shapeId,
      vFirst: vertexCursor / VERTEX_STRIDE,
      vCount: mesh.vertices.length / 8,
      iFirst: indexCursor / 2,
      iCount: mesh.indices.length,
      bbox: { min: trim(mesh.bbox.min), max: trim(mesh.bbox.max) },
      uvBox: { min: trim(mesh.uvBox.min), max: trim(mesh.uvBox.max) },
      pivot: meta.pivot ?? [0, 0, 0],
      uvIncomplete:
        mesh.stats.cornersWithoutUv > 0
          ? mesh.stats.cornersWithoutUv
          : undefined,
    });

    vertexCursor += mesh.vertices.byteLength;
    indexCursor += indexBytes + padding;
  }

  const header = Buffer.alloc(BLOB_HEADER_SIZE);
  header.write(BLOB_MAGIC, 0, "latin1");
  header.writeUInt32LE(BLOB_VERSION, 8);
  header.writeUInt32LE(parts.length, 12);
  header.writeUInt32LE(BLOB_HEADER_SIZE, 16);
  header.writeUInt32LE(vertexCursor, 20);
  header.writeUInt32LE(BLOB_HEADER_SIZE + vertexCursor, 24);
  header.writeUInt32LE(indexCursor, 28);

  const blob = Buffer.concat([header, ...vertexChunks, ...indexChunks]);
  const gzipped = gzipSync(blob, { level: 9 });

  writeFileSync(join(outDir, "parts.bin.gz"), gzipped);

  const manifest = {
    schemaVersion: PACK_SCHEMA_VERSION,
    id: packId,
    name,
    version,
    source,
    licence,
    atlas,
    textures,
    unit,
    shapeSize,
    swatches,
    roundPanels,
    geometry: {
      file: "parts.bin.gz",
      encoding: "gzip",
      bytes: blob.length,
      sha256: createHash("sha256").update(blob).digest("hex"),
      vertexStride: VERTEX_STRIDE,
    },
    categories,
    colourways,
    parts: index,
  };
  // Pretty printed on purpose. It is the file a curation change shows up in, so
  // it should produce a readable diff rather than one enormous line.
  const json = `${JSON.stringify(manifest, null, 2)}\n`;
  writeFileSync(join(outDir, "pack.json"), json);

  return {
    parts: parts.length,
    blobBytes: blob.length,
    gzippedBytes: gzipped.length,
    manifestBytes: Buffer.byteLength(json),
  };
}

/** Four decimals is well under float32 precision and keeps the manifest small. */
function trim(values) {
  return values.map((v) => Math.round(v * 10000) / 10000);
}
