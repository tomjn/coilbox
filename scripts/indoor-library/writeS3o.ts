/**
 * Writes a model with one piece as an `.s3o` file. The form is in `docs/internal/s3o-format.md`,
 * and `bun run lego:reads3o` reads one back.
 */

export interface Mesh {
  /** Place, normal and place on the texture, 8 numbers for each corner. The first row of the
   *  texture is 0. */
  vertices: Float32Array;
  indices: Uint32Array;
}

export interface Box {
  min: [number, number, number];
  max: [number, number, number];
}

const HEADER = 52;
const PIECE = 52;
const VERTEX = 32;

export function boxOf({ vertices }: Mesh): Box {
  const box: Box = {
    min: [Infinity, Infinity, Infinity],
    max: [-Infinity, -Infinity, -Infinity],
  };
  for (let k = 0; k < vertices.length; k += 8)
    for (let a = 0; a < 3; a++) {
      box.min[a] = Math.min(box.min[a], vertices[k + a]);
      box.max[a] = Math.max(box.max[a], vertices[k + a]);
    }
  return box;
}

export const middleOf = ({ min, max }: Box) =>
  min.map((v, k) => (v + max[k]) / 2) as [number, number, number];

/** The middle as the model has it, which is over its origin. The engine takes the number from side
 *  to side the other way round for what shots hit, and as it is for what it draws. Metal Factions
 *  puts the middle of every feature over its origin. */
export function middleInModel(mesh: Mesh): [number, number, number] {
  return [0, middleOf(boxOf(mesh))[1], 0];
}

/** The textures are the names of files in `unittextures/`. */
export function writeS3o(
  mesh: Mesh,
  texture1: string,
  texture2: string,
): Uint8Array<ArrayBuffer> {
  const { vertices, indices } = mesh;
  const count = vertices.length / 8;
  const box = boxOf(mesh);
  const middle = middleInModel(mesh);
  let radius = 0;
  for (let k = 0; k < vertices.length; k += 8)
    radius = Math.max(
      radius,
      Math.sqrt(
        middle.reduce((sum, v, a) => sum + (vertices[k + a] - v) ** 2, 0),
      ),
    );

  const text = (value: string) => new TextEncoder().encode(`${value}\0`);
  const name = text("base");
  const pictures = [text(texture1), text(texture2)];
  const nameAt = HEADER + PIECE;
  const vertexAt = Math.ceil((nameAt + name.length) / 4) * 4;
  const indexAt = vertexAt + count * VERTEX;
  const firstAt = indexAt + indices.length * 4;
  const secondAt = firstAt + pictures[0].length;
  const out = new Uint8Array(secondAt + pictures[1].length);
  const view = new DataView(out.buffer);
  const whole = (at: number, values: number[]) => {
    for (const [k, v] of values.entries()) view.setUint32(at + k * 4, v, true);
  };
  const real = (at: number, values: Iterable<number>) => {
    let next = at;
    for (const v of values) {
      view.setFloat32(next, v, true);
      next += 4;
    }
  };

  out.set(text("Spring unit"));
  real(16, [radius, Math.max(0, box.max[1]), ...middle]);
  whole(36, [HEADER, 0, firstAt, secondAt]);
  // No other pieces, corners with the usual 8 numbers, and plain triangles.
  whole(HEADER, [nameAt, 0, 0, count, vertexAt, 0, 0, indices.length, indexAt]);
  out.set(name, nameAt);
  real(vertexAt, vertices);
  for (const [k, v] of indices.entries())
    view.setUint32(indexAt + k * 4, v, true);
  out.set(pictures[0], firstAt);
  out.set(pictures[1], secondAt);
  return out;
}
