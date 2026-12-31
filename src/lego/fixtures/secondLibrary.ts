/**
 * A second parts library, for tests of what several of them do (#7490). Two
 * parts, one swatch and one style, under the names the indoor library is to
 * have. None of it is that library.
 */

import {
  assembleLibraries,
  type FoundPack,
  groupPacks,
  type LegoLibraries,
  type LegoPackManifest,
  type LegoPartInfo,
  mergeLibrary,
  type PackSource,
  type RawAtlasManifest,
} from "../pack";
import { bundledSource } from "../testPack";

const CORNERS = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];

/** A box round the origin, four vertices to a side, each on the whole of `uv`. */
function box(
  size: [number, number, number],
  uv: LegoPartInfo["uvBox"],
): { vertices: number[]; indices: number[] } {
  const vertices: number[] = [];
  const indices: number[] = [];
  for (const axis of [0, 1, 2]) {
    for (const sign of [1, -1]) {
      const first = vertices.length / 8;
      for (const [a, b] of CORNERS) {
        const at = [0, 0, 0];
        at[axis] = (sign * size[axis]) / 2;
        at[(axis + 1) % 3] = (a * size[(axis + 1) % 3]) / 2;
        at[(axis + 2) % 3] = (b * size[(axis + 2) % 3]) / 2;
        const normal = [0, 0, 0];
        normal[axis] = sign;
        vertices.push(...at, ...normal);
        vertices.push(a < 0 ? uv.min[0] : uv.max[0]);
        vertices.push(b < 0 ? uv.min[1] : uv.max[1]);
      }
      const order = sign > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      indices.push(...order.map((i) => first + i));
    }
  }
  return { vertices, indices };
}

const PARTS: Pick<
  LegoPartInfo,
  "id" | "name" | "category" | "colourway" | "shape" | "tags" | "uvBox"
>[] = [
  {
    id: "wall-panel-64",
    name: "hull wall panel 64",
    category: "wall",
    colourway: "hull",
    shape: "wall-panel",
    tags: ["panel"],
    uvBox: { min: [0.1, 0.1], max: [0.2, 0.2] },
  },
  {
    id: "lens-8-glow",
    name: "glow lens 8",
    category: "light",
    colourway: "glow",
    shape: "lens",
    tags: ["lamp"],
    uvBox: { min: [0.3, 0.3], max: [0.4, 0.4] },
  },
];
const SIZES: [number, number, number][] = [
  [64, 32, 4],
  [8, 8, 2],
];

/** The library's own pack, as the loader reads it. */
export function secondSource(): PackSource {
  const vertices: number[] = [];
  const indices: number[] = [];
  const parts = PARTS.map((part, i): LegoPartInfo => {
    const made = box(SIZES[i], part.uvBox);
    const half = SIZES[i].map((side) => side / 2);
    const [x, y, z] = half;
    const info: LegoPartInfo = {
      ...part,
      packId: "",
      shapeId: part.shape,
      material: "default",
      vFirst: vertices.length / 8,
      vCount: made.vertices.length / 8,
      iFirst: indices.length,
      iCount: made.indices.length,
      bbox: { min: [-x, -y, -z], max: [x, y, z] },
      pivot: [0, 0, 0],
      sourceNames: [],
      aliasCount: 0,
    };
    vertices.push(...made.vertices);
    indices.push(...made.indices);
    return info;
  });
  const manifest: LegoPackManifest = {
    schemaVersion: 1,
    id: "coilbox-indoor",
    name: "Indoor",
    version: "1",
    licence: "CC0",
    atlas: { width: 1024, height: 1024 },
    textures: { tex1: "indoor.png" },
    unit: 1,
    swatches: [
      { id: "hull", uv: { min: [0.5, 0.5], max: [0.6, 0.6] }, tile: 28 },
    ],
    roundPanels: [{ id: "hull", centre: [0.8, 0.8], radius: 0.05 }],
    geometry: {
      file: "parts.bin",
      encoding: "none",
      bytes: 32 + vertices.length * 4 + indices.length * 2,
      vertexStride: 32,
    },
    categories: [
      { id: "wall", label: "Walls" },
      { id: "light", label: "Lamps" },
    ],
    colourways: [
      { id: "hull", label: "Hull" },
      { id: "glow", label: "White light" },
    ],
    parts,
  };
  return {
    manifest,
    vertices: new Float32Array(vertices),
    indices: new Uint16Array(indices),
  };
}

/** A pack's geometry as its blob file holds it. */
export function packBlob({
  manifest,
  vertices,
  indices,
}: PackSource): Uint8Array {
  const start = 32;
  const blob = new Uint8Array(start + vertices.byteLength + indices.byteLength);
  blob.set(new TextEncoder().encode("CBLEGO\0\0"));
  const view = new DataView(blob.buffer);
  const header = [
    1,
    manifest.parts.length,
    start,
    vertices.byteLength,
    start + vertices.byteLength,
    indices.byteLength,
  ];
  for (const [i, value] of header.entries()) {
    view.setUint32(8 + i * 4, value, true);
  }
  const bytes = ({ buffer, byteOffset, byteLength }: ArrayBufferView) =>
    new Uint8Array(buffer, byteOffset, byteLength);
  blob.set(bytes(vertices), start);
  blob.set(bytes(indices), start + vertices.byteLength);
  return blob;
}

/** A style of the library. */
export const SECOND_STYLE: RawAtlasManifest = {
  schemaVersion: 1,
  id: "indoor-rust",
  version: "1",
  reskins: "coilbox-indoor",
  atlas: { width: 1024, height: 1024 },
  textures: { tex1: "indoor-rust.png" },
};

/** The folders that ship with coilbox: the style's name sorts first. */
export const SECOND_FOLDERS = {
  "a-rust": SECOND_STYLE,
  indoor: secondSource().manifest,
};

/** The bundled library and this one, as the loader puts them together. */
export function twoLibraries(): LegoLibraries {
  const first = bundledSource();
  const found = Object.entries(SECOND_FOLDERS).map(
    ([folder, raw]): FoundPack => ({ place: { folder, shipped: true }, raw }),
  );
  const { libraries } = groupPacks(first.manifest, found);
  return assembleLibraries(
    [
      mergeLibrary([first], libraries[0].atlases),
      mergeLibrary([secondSource()], libraries[1].atlases),
    ],
    { dir: "/packs", problems: [] },
  );
}
