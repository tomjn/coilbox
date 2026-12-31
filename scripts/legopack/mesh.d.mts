export interface PartMesh {
  id: string;
  shapeId: string;
  vertices: Float32Array;
  indices: Uint16Array;
  material: string;
  bbox: { min: number[]; max: number[] };
  uvBox: { min: number[]; max: number[] };
  plateOrigin: number[];
  stats: Record<string, number>;
}

export function mergeTriangles(
  triangles: { vertices: number[][]; outward: readonly number[] }[],
): {
  packed: number[][];
  indices: number[];
  flipped: number;
  degenerate: number;
  bbox: { min: number[]; max: number[] };
  centre: number[];
} | null;

export function bounds(
  rows: number[][],
  offset: number,
  width: number,
): { min: number[]; max: number[] };
