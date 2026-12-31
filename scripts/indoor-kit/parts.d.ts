/** The mockup's own generators, for `scripts/indoor-library/mockup.ts`. */
export interface RawMesh {
  /** x, y, z, nx, ny, nz, u, v for each vertex. */
  v: number[];
  i: number[];
}
export function setPanels(sheet: {
  elmos: number;
  panels: Record<string, { x: number; y: number; w: number; h: number }>;
}): void;
export function strip(args: object): RawMesh;
export function prism(args: object): RawMesh;
export function lathe(args: object): RawMesh;
export function plane(args: object): RawMesh;
