/**
 * The markers of a set of points on the Compile page's 3D view: a disc on the
 * ground at each, and a ring round it that follows the terrain. The rings are
 * laid in elmos, as a scenario zone's outline is (`zonesLayer.ts`). The
 * outlines ignore depth, so a ring behind a ridge can still be found. A point
 * with a model on it has a ring in place of its disc (issue #7286).
 */

import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { MapPoint } from "../../mapDoc";
import { DISC_RIM, markDisc, markLine, piecesOf, WRONG_DISC } from "./markLine";

/** How far a marker sits above the ground, in elmos. Enough to clear the
 *  terrain the shader draws, which the ring only samples. */
const LIFT_ELMOS = 6;

/** The disc's radius in elmos. Wide enough to see at the zoom the whole map
 *  is framed at, where a point is a few pixels across. */
const DISC_ELMOS = 56;

/** Corners of each ring. A ring of 500 elmos has one every 8 elmos or so. */
const RING_SEGMENTS = 64;

/** How much larger the selected point's disc is drawn. */
const SELECTED_SCALE = 1.5;

/** How far a point's disc goes from its middle, in elmos. */
export const discReach = (selected: boolean) =>
  DISC_ELMOS * DISC_RIM * (selected ? SELECTED_SCALE : 1);

export interface PointMarks {
  handle: MapScene3D;
  /** What the markers are hung on. */
  root: THREE.Object3D;
  points: MapPoint[];
  /** The map's size in elmos. */
  worldWidth: number;
  worldHeight: number;
  /** The map's ground height in elmos at an engine position. */
  groundAt: (pos: MapPoint) => number;
  colour: THREE.ColorRepresentation;
  selectedColour: THREE.ColorRepresentation;
  /** In elmos. */
  ringRadius: number;
  /** The indexes of the points with a model on them. */
  withModel?: ReadonlySet<number>;
  /** The indexes of the points that something is wrong with, which have a cross. */
  crossed?: readonly number[];
  /** Whether a point that is neither selected nor a copy has a ring. */
  plainRings: boolean;
  /** The index of the point drawn highlighted, if any. */
  selected: number | null;
  /** The indexes of its mirrored copies. */
  copies: readonly number[];
}

/** Draw them on `root`. Answers with a disc for each point, in the order they
 *  were given, and what frees everything made once it is off `root`. The disc of
 *  a point with a model can be picked but is not drawn. */
export function drawPointMarks(marks: PointMarks) {
  const { handle, root, points, selected, copies, groundAt } = marks;
  const discs: THREE.Object3D[] = [];
  const owned: (() => void)[] = [];
  const free = () => {
    for (const one of owned) one();
  };
  if (points.length === 0) return { discs, free };

  /** The places round a point, in elmos from it. */
  const ringOf = (point: MapPoint, base: number, radius: number) =>
    Array.from({ length: RING_SEGMENTS + 1 }, (_, i) => {
      const angle = (i / RING_SEGMENTS) * Math.PI * 2;
      const dx = Math.cos(angle) * radius;
      const dz = Math.sin(angle) * radius;
      const ground = groundAt({ x: point.x + dx, z: point.z + dz });
      return [dx, ground - base + LIFT_ELMOS, dz];
    });

  const { colour, selectedColour } = marks;
  const largeDisc = DISC_ELMOS * SELECTED_SCALE;
  const plain = markDisc(DISC_ELMOS, colour, 24);
  const chosen = markDisc(largeDisc, selectedColour, 24);
  const wrong = markDisc(DISC_ELMOS, WRONG_DISC, 24, true);
  const wrongChosen = markDisc(largeDisc, selectedColour, 24, true);
  const crossed = new Set(marks.crossed);
  const unseen = new THREE.MeshBasicMaterial({
    side: THREE.DoubleSide,
    visible: false,
  });
  for (const { dispose } of [plain, chosen, wrong, wrongChosen])
    owned.push(dispose);
  owned.push(() => unseen.dispose());
  // The rings of all that look alike are one line, or 200 points would take 400.
  const rings: Record<"modelPoint" | "spot" | "copy", number[]> = {
    modelPoint: [],
    spot: [],
    copy: [],
  };
  for (const [i, point] of points.entries()) {
    const base = groundAt({ x: point.x, z: point.z });
    const at = worldToScene(
      point,
      marks.worldWidth,
      marks.worldHeight,
      handle.scale,
    );
    const group = new THREE.Group();
    group.position.set(at.x, base * handle.scale, at.z);
    // Built in elmos, so the whole marker takes the scene's elmo scale.
    group.scale.setScalar(handle.scale);
    root.add(group);
    const [good, bad] = i === selected ? [chosen, wrongChosen] : [plain, wrong];
    const disc = (crossed.has(i) ? bad : good).make();
    disc.position.y = LIFT_ELMOS;
    group.add(disc);
    discs.push(disc);

    const drawRing = (
      mark: "modelPoint" | "spot" | "copy" | "selected",
      radius: number,
    ) => {
      const ring = ringOf(point, base, radius);
      if (i === selected) {
        // In the group, so that it goes with the disc in a drag.
        const line = markLine(handle, mark, piecesOf(ring), {
          elmo: 1,
          colour: marks.selectedColour,
        });
        group.add(line.object);
        owned.push(line.free);
      } else if (mark !== "selected") {
        const placed = ring.map(([x, y, z]) => [
          at.x + x * handle.scale,
          (base + y) * handle.scale,
          at.z + z * handle.scale,
        ]);
        for (const piece of piecesOf(placed)) rings[mark].push(piece);
      }
    };
    if (marks.withModel?.has(i)) {
      disc.material = unseen;
      drawRing(
        "modelPoint",
        DISC_ELMOS * (i === selected ? SELECTED_SCALE : 1),
      );
    }
    const copy = copies.includes(i);
    if (i === selected) drawRing("selected", marks.ringRadius);
    else if (copy || marks.plainRings)
      drawRing(copy ? "copy" : "spot", marks.ringRadius);
  }
  for (const mark of ["modelPoint", "spot", "copy"] as const) {
    if (rings[mark].length === 0) continue;
    const line = markLine(handle, mark, rings[mark], { colour: marks.colour });
    root.add(line.object);
    owned.push(line.free);
  }
  return { discs, free };
}
