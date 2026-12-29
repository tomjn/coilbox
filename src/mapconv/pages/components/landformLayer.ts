/**
 * The lines of the selected ramp or path on the Compile page's 3D view (issues #7356 and
 * #7357): along its middle and down both sides, a disc at each end of a ramp or each point of
 * a path, and how steep a ramp is. The copies that change with it are dashed.
 */

import { i18n } from "@lingui/core";
import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import { pathPieces, pathSides, rampAngle, rampCorners } from "../../landforms";
import type { Landform, MapPoint } from "../../mapDoc";
import { LIFT_ELMOS } from "./boxLayer";
import { createMarkLabels } from "./markLabel";
import { type MarkLine, markDisc, markLine } from "./markLine";
import { alongGround, type GroundLines } from "./useTileLayer";

/** What it is drawn under, so it can be found as one thing. */
export const LANDFORM_ROOT_NAME = "map-landforms";
/** How large the disc at an end of a ramp is, in elmos. */
export const END_ELMOS = 32;
/** The fewest pixels that its radius has, however far away it is. With fewer it is lost
 *  between the lines of a ramp. */
const LEAST_END_PX = 9;
const WHITE = 0xffffff;
const GREEN = 0x86efac;
/** The chosen point is larger, as the chosen corner of a start box is. */
const CHOSEN_SCALE = 1.5;

/** The angle of a ramp as it is shown. */
export const angleText = (degrees: number): string =>
  `${i18n.number(degrees, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°`;

function linesOf(landform: Landform): GroundLines["lines"] {
  if (landform.kind === "path")
    return [...pathPieces(landform).pieces, ...pathSides(landform)];
  const corners = rampCorners(landform, true);
  return [
    ...corners.map((from, n) => ({ from, to: corners[(n + 1) % 4] })),
    { from: landform.from, to: landform.to },
  ];
}

/** What is drawn of the points of a path. */
export interface PathMarks {
  /** The number of the chosen point. */
  chosen?: number | null;
  /** The last point is where a click would put it. */
  hanging?: boolean;
}

/** Has a disc of {@link END_ELMOS} drawn larger where it would have fewer pixels than
 *  {@link LEAST_END_PX}. `scale` is its own scale. */
function keepInSight(disc: THREE.Object3D, elmo: number, scale = () => 1) {
  const [at, viewport] = [new THREE.Vector3(), new THREE.Vector4()];
  disc.onBeforeRender = (renderer, _, camera) => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return;
    at.setFromMatrixPosition(disc.matrixWorld);
    const away = -at.applyMatrix4(camera.matrixWorldInverse).z;
    const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * away;
    const { w: height } = renderer.getViewport(viewport);
    const pixels = (END_ELMOS * elmo * height) / (2 * half);
    disc.scale.setScalar(scale() * Math.max(1, LEAST_END_PX / pixels));
    disc.updateMatrixWorld();
  };
}

export interface LandformLayer {
  /** Draws these and no others, on ground of these heights. */
  draw: (
    selected: Landform | null,
    copies: readonly Landform[],
    heightAt: (at: MapPoint) => number,
    marks?: PathMarks,
  ) => void;
  dispose: () => void;
}

export function createLandformLayer(
  handle: MapScene3D,
  worldWidth: number,
  worldHeight: number,
): LandformLayer {
  const root = new THREE.Group();
  root.name = LANDFORM_ROOT_NAME;
  // Built in elmos, so everything takes the scene's elmo scale.
  root.scale.setScalar(handle.scale);
  const map = { width: worldWidth, height: worldHeight };
  const lines: Record<"copy" | "selected" | "preview", MarkLine> = {
    copy: markLine(handle, "copy", [], { elmo: 1 }),
    selected: markLine(handle, "selected", [], { elmo: 1 }),
    preview: markLine(handle, "preview", [], { elmo: 1 }),
  };
  const ends = markDisc(END_ELMOS, WHITE, 16);
  const discs: THREE.Mesh[] = [];
  const next = markDisc(END_ELMOS, GREEN, 16);
  const nextDisc = next.make();
  keepInSight(nextDisc, handle.scale);
  let chosenDisc: THREE.Mesh | null = null;
  const middle = new THREE.Group();
  root.add(...Object.values(lines).map(({ object }) => object));
  root.add(nextDisc, middle);
  const labels = createMarkLabels(handle, "map-landform-angle");

  return {
    draw: (selected, copies, heightAt, marks = {}) => {
      if (!selected && copies.length === 0) {
        if (!root.parent) return;
        labels.set([]);
        root.removeFromParent();
        handle.render();
        return;
      }
      const place = (at: MapPoint): [number, number, number] => {
        const { x, z } = worldToScene(at, worldWidth, worldHeight, 1);
        return [x, heightAt(at) + LIFT_ELMOS, z];
      };
      const along = (lines: GroundLines["lines"]) =>
        lines.flatMap((line) => alongGround(line, place, map));
      lines.copy.object.visible = copies.length > 0;
      lines.copy.set(copies.flatMap((copy) => along(linesOf(copy))));
      lines.selected.object.visible = selected !== null;
      const ramp = selected?.kind === "ramp" ? selected : null;
      const path = selected?.kind === "path" ? selected : null;
      const { hanging = false, chosen = null } = marks;
      const points = path?.points ?? (ramp ? [ramp.from, ramp.to] : []);
      lines.preview.object.visible = path !== null && hanging;
      if (path && hanging) {
        const { pieces, spans } = pathPieces(path);
        const isNew = ({ span }: { span: number }) => span === spans.length - 1;
        lines.preview.set(along(pieces.filter(isNew)));
        lines.selected.set(
          along([
            ...pieces.filter((piece) => !isNew(piece)),
            ...pathSides(path),
          ]),
        );
      } else lines.selected.set(selected ? along(linesOf(selected)) : []);
      const down = hanging ? points.slice(0, -1) : points;
      while (discs.length < down.length) {
        const disc = ends.make();
        const scale = () => (disc === chosenDisc ? CHOSEN_SCALE : 1);
        keepInSight(disc, handle.scale, scale);
        discs.push(disc);
        root.add(disc);
      }
      chosenDisc = (path && chosen !== null && discs[chosen]) || null;
      for (const [n, disc] of discs.entries()) {
        disc.visible = n < down.length;
        if (!disc.visible) continue;
        disc.position.set(...place(down[n]));
      }
      const last = points.at(-1);
      nextDisc.visible = hanging && last !== undefined;
      if (hanging && last) nextDisc.position.set(...place(last));
      if (ramp) {
        const { from, to } = ramp;
        middle.position.set(
          ...place({ x: (from.x + to.x) / 2, z: (from.z + to.z) / 2 }),
        );
      }
      labels.set(
        ramp
          ? [{ on: middle, text: angleText(rampAngle(ramp)), reach: 0 }]
          : [],
      );
      if (!root.parent) handle.scene.add(root);
      handle.render();
    },
    dispose: () => {
      labels.set([]);
      for (const line of Object.values(lines)) line.free();
      ends.dispose();
      next.dispose();
      if (!root.parent) return;
      root.removeFromParent();
      handle.render();
    },
  };
}
