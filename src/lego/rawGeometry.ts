/**
 * The meshes of a unit imported from somebody else's `.s3o`.
 *
 * They live in a sidecar, `lego/geometry/<projectId>.bin.gz`, rather than in
 * the document, because a document is one JSON file rewritten whole on every
 * autosave and undo keeps sixty copies of it. The largest model measured is
 * 15.0 MB as JSON against 3.1 MiB packed, so raw floats in the document would
 * be a gigabyte of live objects after a session's worth of edits. The document
 * keeps a piece's name, its place in the tree and its transform, plus a key
 * into this, and undo stays as cheap as it already is.
 *
 * The blob is the parts pack's format with a directory in it and 32-bit
 * indices, which is blob version 2. `crates/tauri-plugin-coilbox-lego/src/
 * import.rs` writes it and documents the layout, and this reads it. The vertex
 * record is the same 32 bytes, so a mesh uploads as one interleaved buffer
 * exactly as a part does.
 */

import { plural, t } from "@lingui/core/macro";
import { gunzipSync } from "fflate";
import * as THREE from "three";

import { legoGeometryUrl } from "../lib/assetUrl";
import { computeSmoothedNormals, fixUv, hasMeshFix } from "./meshFix";
import type { LegoPiece } from "./model";
import { type Problem, problem } from "./problems";

const BLOB_MAGIC = "CBLEGO\0\0";
/** Raw imported geometry. The parts pack is version 1 and is a different shape. */
const SUPPORTED_BLOB_VERSION = 2;
/** x, y, z, nx, ny, nz, u, v as float32, the s3o vertex record. */
export const FLOATS_PER_VERTEX = 8;
/** Magic, version, mesh count, and four block offsets with their lengths. */
const BLOB_HEADER_SIZE = 40;

/** One mesh's slice of the blob, and the box around it. */
export interface RawMesh {
  id: string;
  vFirst: number;
  vCount: number;
  iFirst: number;
  iCount: number;
  bbox: { min: [number, number, number]; max: [number, number, number] };
}

/** One imported unit's meshes, as the viewport and the exporter read them. */
export interface RawGeometry {
  byId: Map<string, RawMesh>;
  /** Every mesh's vertices, back to back. Shared by every geometry. */
  vertices: Float32Array;
  /** Per-mesh runs, addressing the mesh's own vertices. */
  indices: Uint32Array;
}

/**
 * Parse an inflated geometry blob, or throw saying what is wrong with it.
 *
 * Refusing loudly matters more here than anywhere else in the builder. The blob
 * is the only copy of an imported unit's geometry, so a unit drawn with half
 * its meshes missing would look like the import lost them.
 */
export function parseRawGeometry(blob: Uint8Array): RawGeometry {
  if (blob.length < BLOB_HEADER_SIZE) {
    throw new Error(t`the geometry file is too short to be one`);
  }
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const magic = String.fromCharCode(...blob.subarray(0, 8));
  if (magic !== BLOB_MAGIC) {
    throw new Error(
      t`the geometry file does not start with the expected magic`,
    );
  }
  const version = view.getUint32(8, true);
  if (version !== SUPPORTED_BLOB_VERSION) {
    const supported = SUPPORTED_BLOB_VERSION;
    throw new Error(
      t`the geometry file is version ${version}, this build understands ${supported}`,
    );
  }

  const vertexOffset = view.getUint32(16, true);
  const vertexBytes = view.getUint32(20, true);
  const indexOffset = view.getUint32(24, true);
  const indexBytes = view.getUint32(28, true);
  const directoryOffset = view.getUint32(32, true);
  const directoryBytes = view.getUint32(36, true);
  if (directoryOffset + directoryBytes > blob.length) {
    throw new Error(t`the geometry file is truncated`);
  }

  // Copy rather than view: the blob comes out of gunzip at an arbitrary byte
  // offset, and a Float32Array needs 4-byte alignment. Same as the pack.
  const vertices = new Float32Array(
    blob.slice(vertexOffset, vertexOffset + vertexBytes).buffer,
  );
  const indices = new Uint32Array(
    blob.slice(indexOffset, indexOffset + indexBytes).buffer,
  );

  const directory = new TextDecoder().decode(
    blob.subarray(directoryOffset, directoryOffset + directoryBytes),
  );
  let meshes: RawMesh[];
  try {
    meshes = JSON.parse(directory) as RawMesh[];
  } catch {
    throw new Error(t`the geometry file's index is not readable`);
  }

  return {
    byId: new Map(meshes.map((mesh) => [mesh.id, mesh])),
    vertices,
    indices,
  };
}

/**
 * Whether a mesh's directory entry stays inside the blob's arrays, its indices
 * stay inside its own vertices, and its box is six numbers. A blob coilbox
 * wrote always passes. One that arrived in a shared code (#4360) is checked
 * with this before anything draws it.
 */
export function rawMeshFits(raw: RawGeometry, mesh: RawMesh): boolean {
  const { vFirst, vCount, iFirst, iCount, bbox } = mesh;
  const counts = [vFirst, vCount, iFirst, iCount];
  if (!counts.every((n) => Number.isInteger(n) && n >= 0)) return false;
  if ((vFirst + vCount) * FLOATS_PER_VERTEX > raw.vertices.length) return false;
  if (iFirst + iCount > raw.indices.length) return false;
  for (let i = iFirst; i < iFirst + iCount; i++) {
    if (raw.indices[i] >= vCount) return false;
  }
  const corner = (v: unknown) =>
    Array.isArray(v) &&
    v.length === 3 &&
    v.every((n) => typeof n === "number" && Number.isFinite(n));
  return (
    typeof bbox === "object" &&
    bbox !== null &&
    corner(bbox.min) &&
    corner(bbox.max)
  );
}

/**
 * The inflated blob for some meshes, in the layout `parseRawGeometry` reads and
 * `import.rs` writes.
 */
export function encodeRawGeometry(raw: RawGeometry): Uint8Array {
  const meshes = [...raw.byId.values()].map(
    ({ id, vFirst, vCount, iFirst, iCount, bbox }) => ({
      id,
      vFirst,
      vCount,
      iFirst,
      iCount,
      bbox,
    }),
  );
  const directory = new TextEncoder().encode(JSON.stringify(meshes));
  const vertexBytes = raw.vertices.byteLength;
  const indexBytes = raw.indices.byteLength;
  const indexOffset = BLOB_HEADER_SIZE + vertexBytes;
  const directoryOffset = indexOffset + indexBytes;
  const out = new Uint8Array(directoryOffset + directory.length);
  const view = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) out[i] = BLOB_MAGIC.charCodeAt(i);
  view.setUint32(8, SUPPORTED_BLOB_VERSION, true);
  view.setUint32(12, meshes.length, true);
  view.setUint32(16, BLOB_HEADER_SIZE, true);
  view.setUint32(20, vertexBytes, true);
  view.setUint32(24, indexOffset, true);
  view.setUint32(28, indexBytes, true);
  view.setUint32(32, directoryOffset, true);
  view.setUint32(36, directory.length, true);
  raw.vertices.forEach((value, i) => {
    view.setFloat32(BLOB_HEADER_SIZE + i * 4, value, true);
  });
  raw.indices.forEach((value, i) => {
    view.setUint32(indexOffset + i * 4, value, true);
  });
  out.set(directory, directoryOffset);
  return out;
}

/**
 * `into` with meshes copied in from `from`, each under a new key (#3259).
 *
 * This is how a unit takes in the meshes of a piece lifted from a game: they
 * are copied into the unit's own sidecar, so the unit owns its geometry the way
 * an imported unit does and deleting the module from the inventory takes
 * nothing from it. `keys` maps a mesh's key in `from` to its key in the result.
 * A key the result already holds is left as it is, which makes taking in the
 * same module twice add nothing, and a key `from` does not hold is skipped.
 * Everything in `into` stays, so undoing an insert and redoing it finds the
 * meshes still there. `clearUnusedMeshes` takes out the ones nothing names when
 * the unit is next opened.
 */
export function mergeRawGeometry(
  into: RawGeometry | null,
  from: RawGeometry,
  keys: ReadonlyMap<string, string>,
): RawGeometry {
  const kept = into ? [...into.byId.values()] : [];
  const taken = new Set(kept.map((mesh) => mesh.id));
  const copies: { mesh: RawMesh; id: string }[] = [];
  for (const [fromKey, toKey] of keys) {
    const mesh = from.byId.get(fromKey);
    if (!mesh || taken.has(toKey)) continue;
    taken.add(toKey);
    copies.push({ mesh, id: toKey });
  }

  const baseVertices = into?.vertices.length ?? 0;
  const baseIndices = into?.indices.length ?? 0;
  const vertices = new Float32Array(
    baseVertices +
      copies.reduce((n, { mesh }) => n + mesh.vCount * FLOATS_PER_VERTEX, 0),
  );
  const indices = new Uint32Array(
    baseIndices + copies.reduce((n, { mesh }) => n + mesh.iCount, 0),
  );
  if (into) {
    vertices.set(into.vertices);
    indices.set(into.indices);
  }

  const byId = new Map(kept.map((mesh) => [mesh.id, mesh]));
  let vAt = baseVertices / FLOATS_PER_VERTEX;
  let iAt = baseIndices;
  for (const { mesh, id } of copies) {
    vertices.set(
      from.vertices.subarray(
        mesh.vFirst * FLOATS_PER_VERTEX,
        (mesh.vFirst + mesh.vCount) * FLOATS_PER_VERTEX,
      ),
      vAt * FLOATS_PER_VERTEX,
    );
    // Indices address the mesh's own vertices, so they copy unchanged.
    indices.set(
      from.indices.subarray(mesh.iFirst, mesh.iFirst + mesh.iCount),
      iAt,
    );
    byId.set(id, { ...mesh, id, vFirst: vAt, iFirst: iAt });
    vAt += mesh.vCount;
    iAt += mesh.iCount;
  }
  return { byId, vertices, indices };
}

/** One new mesh as a geometry of its own, measured, ready to merge into a
 *  unit's. */
export function rawGeometryOf(
  id: string,
  vertices: Float32Array,
  indices: Uint32Array,
): RawGeometry {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let at = 0; at < vertices.length; at += FLOATS_PER_VERTEX) {
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], vertices[at + axis]);
      max[axis] = Math.max(max[axis], vertices[at + axis]);
    }
  }
  const mesh: RawMesh = {
    id,
    vFirst: 0,
    vCount: vertices.length / FLOATS_PER_VERTEX,
    iFirst: 0,
    iCount: indices.length,
    bbox: { min, max },
  };
  return { byId: new Map([[id, mesh]]), vertices, indices };
}

/** Read one project's geometry sidecar, or throw saying why it could not be. */
export async function loadRawGeometry(projectId: string): Promise<RawGeometry> {
  const raw = await loadRawGeometryIfAny(projectId);
  if (!raw) {
    throw new Error(
      t`this unit's geometry file is missing (404). It was written when the model was imported, and it is the only copy of the meshes.`,
    );
  }
  return raw;
}

/**
 * Read one project's geometry sidecar, or null when it has none. A unit built
 * from parts has none until a lifted piece first goes into it.
 */
export async function loadRawGeometryIfAny(
  projectId: string,
): Promise<RawGeometry | null> {
  const response = await fetch(legoGeometryUrl(projectId));
  if (response.status === 404) return null;
  if (!response.ok) {
    const status = response.status;
    throw new Error(
      t`this unit's geometry file could not be read (${status}). It is the only copy of the meshes.`,
    );
  }
  const packed = new Uint8Array(await response.arrayBuffer());
  return parseRawGeometry(gunzipSync(packed));
}

/**
 * Geometry for one mesh, cached the way a part's is, and for the same reason.
 * Every mesh shares one interleaved buffer so the GPU gets a single upload
 * however many pieces are on screen.
 *
 * Three's interleaved attributes cannot carry a base offset past the stride, so
 * the mesh's own offset goes into the indices instead, which is the small array.
 */
const geometryCache = new WeakMap<
  RawGeometry,
  Map<string, THREE.BufferGeometry>
>();
const bufferCache = new WeakMap<RawGeometry, THREE.InterleavedBuffer>();

export function getMeshGeometry(
  raw: RawGeometry,
  meshId: string,
): THREE.BufferGeometry | null {
  const mesh = raw.byId.get(meshId);
  if (!mesh) return null;

  let cache = geometryCache.get(raw);
  if (!cache) {
    cache = new Map();
    geometryCache.set(raw, cache);
  }
  const cached = cache.get(meshId);
  if (cached) return cached;

  let buffer = bufferCache.get(raw);
  if (!buffer) {
    buffer = new THREE.InterleavedBuffer(raw.vertices, FLOATS_PER_VERTEX);
    bufferCache.set(raw, buffer);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.InterleavedBufferAttribute(buffer, 3, 0),
  );
  geometry.setAttribute(
    "normal",
    new THREE.InterleavedBufferAttribute(buffer, 3, 3),
  );
  geometry.setAttribute(
    "uv",
    new THREE.InterleavedBufferAttribute(buffer, 2, 6),
  );

  const indices = new Uint32Array(mesh.iCount);
  for (let i = 0; i < mesh.iCount; i++) {
    indices[i] = raw.indices[mesh.iFirst + i] + mesh.vFirst;
  }
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));

  // From the directory, not computed: computing would run over the whole shared
  // buffer and give every mesh the bounds of the entire model.
  geometry.boundingBox = new THREE.Box3(
    new THREE.Vector3(...mesh.bbox.min),
    new THREE.Vector3(...mesh.bbox.max),
  );
  geometry.boundingSphere = new THREE.Sphere();
  geometry.boundingBox.getBoundingSphere(geometry.boundingSphere);

  cache.set(meshId, geometry);
  return geometry;
}

/**
 * Geometry with a piece's own UV and normal fixes from `meshFix.ts` baked in.
 *
 * Keyed by piece id rather than mesh id: two pieces can name the same mesh (a
 * duplicate keeps the original's `meshId`), and each carries its own fixes, so
 * mutating the mesh's shared, interleaved buffer would leak a fix from one
 * piece onto every other piece pointing at it. A piece with no fix at all
 * skips this and shares `getMeshGeometry`'s own cache, same as before this
 * existed.
 *
 * Cached against the piece's mesh and fix fields, so dragging a slider elsewhere
 * in the builder does not recompute a mesh's normals on every sync.
 */
const fixedGeometryCache = new WeakMap<
  RawGeometry,
  Map<string, { sig: string; geometry: THREE.BufferGeometry }>
>();

/** A cache key for a piece's mesh and its own fix fields, so a change to any of
 *  them invalidates the cached geometry built from the one before it. A split
 *  or an undo of one gives a piece another mesh. */
function fixSignature(piece: LegoPiece): string {
  return `${piece.meshId}|${piece.uvFlip ?? false}|${piece.uvMirror ?? false}|${piece.normalsAngle ?? ""}`;
}

/** The geometry a piece draws, after whichever of its own fixes apply. Null
 *  for a piece with no mesh or one the sidecar does not hold. */
export function getFixedPieceGeometry(
  raw: RawGeometry,
  piece: LegoPiece,
): THREE.BufferGeometry | null {
  if (!piece.meshId) return null;
  if (!hasMeshFix(piece)) return getMeshGeometry(raw, piece.meshId);

  const mesh = raw.byId.get(piece.meshId);
  if (!mesh) return null;

  const sig = fixSignature(piece);
  let cache = fixedGeometryCache.get(raw);
  if (!cache) {
    cache = new Map();
    fixedGeometryCache.set(raw, cache);
  }
  const cached = cache.get(piece.id);
  if (cached && cached.sig === sig) return cached.geometry;
  cached?.geometry.dispose();

  // Recalculating first, since a hard edge can split a vertex and every
  // array below has to be sized for the split count rather than `vCount`.
  const split =
    piece.normalsAngle !== undefined
      ? computeSmoothedNormals(
          raw.vertices,
          raw.indices,
          mesh.vFirst,
          mesh.vCount,
          mesh.iFirst,
          mesh.iCount,
          piece.normalsAngle,
        )
      : null;
  const vertexCount = split ? split.vertexCount : mesh.vCount;

  // Standalone attributes, local to this piece alone, rather than a slice of
  // the shared interleaved buffer: the whole point of keying this on the
  // piece is that its fix must never touch what another piece reads. A
  // split vertex past `mesh.vCount` copies the position and UV of the
  // vertex it was split from and carries only a different normal.
  const position = new Float32Array(vertexCount * 3);
  const uv = new Float32Array(vertexCount * 2);
  for (let i = 0; i < vertexCount; i++) {
    const local =
      split && i >= mesh.vCount ? split.splitFrom[i - mesh.vCount] : i;
    const at = (mesh.vFirst + local) * FLOATS_PER_VERTEX;
    position[i * 3] = raw.vertices[at];
    position[i * 3 + 1] = raw.vertices[at + 1];
    position[i * 3 + 2] = raw.vertices[at + 2];
    const [u, v] = fixUv(raw.vertices[at + 6], raw.vertices[at + 7], piece);
    uv[i * 2] = u;
    uv[i * 2 + 1] = v;
  }

  let normal: Float32Array;
  if (split) {
    normal = split.normals;
  } else {
    normal = new Float32Array(mesh.vCount * 3);
    for (let i = 0; i < mesh.vCount; i++) {
      const at = (mesh.vFirst + i) * FLOATS_PER_VERTEX;
      normal[i * 3] = raw.vertices[at + 3];
      normal[i * 3 + 1] = raw.vertices[at + 4];
      normal[i * 3 + 2] = raw.vertices[at + 5];
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));

  // Local to this standalone buffer, unlike `getMeshGeometry`'s, which adds
  // `vFirst` to address the shared one: these indices are already the raw
  // mesh's own local numbering (see `computeSmoothedNormals`'s own note on
  // the same point), and this buffer holds nothing but this mesh's vertices.
  const indices = new Uint32Array(mesh.iCount);
  for (let i = 0; i < mesh.iCount; i++) {
    indices[i] = split ? split.indices[i] : raw.indices[mesh.iFirst + i];
  }
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));

  geometry.boundingBox = new THREE.Box3(
    new THREE.Vector3(...mesh.bbox.min),
    new THREE.Vector3(...mesh.bbox.max),
  );
  geometry.boundingSphere = new THREE.Sphere();
  geometry.boundingBox.getBoundingSphere(geometry.boundingSphere);

  cache.set(piece.id, { sig, geometry });
  return geometry;
}

/** Free every geometry built from an imported unit. Call on teardown. */
export function disposeRawGeometry(raw: RawGeometry): void {
  const cache = geometryCache.get(raw);
  if (cache) {
    for (const geometry of cache.values()) geometry.dispose();
    cache.clear();
  }
  const fixedCache = fixedGeometryCache.get(raw);
  if (fixedCache) {
    for (const entry of fixedCache.values()) entry.geometry.dispose();
    fixedCache.clear();
  }
}

/**
 * The mesh a piece draws, if it has one and the geometry holds it.
 *
 * Null covers three cases the caller treats alike: a piece with no geometry by
 * design, a unit that is not an import, and a mesh key the sidecar does not
 * have. The last is reported separately by `rawGeometryProblems`.
 */
export function pieceMesh(
  raw: RawGeometry | null,
  piece: LegoPiece,
): RawMesh | null {
  if (!raw || !piece.meshId) return null;
  return raw.byId.get(piece.meshId) ?? null;
}

/**
 * Pieces naming a mesh the sidecar does not hold, as sentences meant to be
 * shown.
 *
 * The same call `projectPackProblems` makes for a missing part: keep the piece,
 * report the gap. A piece pasted out of another imported unit is the way to get
 * one, since a mesh key only means anything inside the unit it came from.
 */
export function rawGeometryProblems(
  pieces: LegoPiece[],
  raw: RawGeometry | null,
): Problem[] {
  const lost = pieces.filter(
    (piece) => piece.meshId !== undefined && !pieceMesh(raw, piece),
  );
  const missing = lost.length;
  if (missing === 0) return [];
  return [
    problem(
      "geometry",
      "warning",
      plural(missing, {
        one: "# piece names geometry this unit does not have, so it shows nothing. Geometry belongs to the unit it was imported into.",
        other:
          "# pieces name geometry this unit does not have, so they show nothing. Geometry belongs to the unit it was imported into.",
      }),
      lost.map((piece) => piece.id),
    ),
  ];
}
