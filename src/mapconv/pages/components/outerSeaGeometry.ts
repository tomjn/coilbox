import { BufferGeometry, Float32BufferAttribute } from "three";

/**
 * The sea past the edge of a map `width` by `depth`, out to `reach` from its
 * middle, with walls going down from the edge. Without them a view over a sea
 * floor at the edge sees under this sea. Every normal points up, so the walls are
 * lit as the sea is. The water's surface has none, as `walls` says.
 */
export function outerSeaGeometry(
  width: number,
  depth: number,
  reach: number,
  walls = true,
): BufferGeometry {
  const corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  const edge = corners.map(([x, z]) => [(x * width) / 2, 0, (z * depth) / 2]);
  const far = corners.map(([x, z]) => [x * reach, 0, z * reach]);
  const foot = edge.map(([x, , z]) => [x, -reach, z]);
  const index = corners.flatMap((_, a) => {
    const b = (a + 1) % 4;
    const top = [a, b, b + 4, a, b + 4, a + 4];
    return walls ? [...top, a, a + 8, b + 8, a, b + 8, b] : top;
  });
  const points = [...edge, ...far, ...foot];
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new Float32BufferAttribute(points.flat(), 3),
  );
  geometry.setAttribute(
    "normal",
    new Float32BufferAttribute(
      points.flatMap(() => [0, 1, 0]),
      3,
    ),
  );
  geometry.setIndex(index);
  return geometry;
}
