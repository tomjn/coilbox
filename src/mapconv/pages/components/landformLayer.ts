/**
 * The lines of the selected ramp or path on the Compile page's 3D view (issue #7356): along
 * its middle and down both sides, a disc at each end of a ramp, and how steep it is. The
 * copies that change with it are dashed.
 */

import { i18n } from "@lingui/core";
import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import { pathPieces, rampAngle, rampCorners } from "../../landforms";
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

/** The angle of a ramp as it is shown. */
export const angleText = (degrees: number): string =>
  `${i18n.number(degrees, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°`;

function linesOf(landform: Landform): GroundLines["lines"] {
  if (landform.kind === "path") return pathPieces(landform).pieces;
  const corners = rampCorners(landform, true);
  return [
    ...corners.map((from, n) => ({ from, to: corners[(n + 1) % 4] })),
    { from: landform.from, to: landform.to },
  ];
}

/** Has a disc of `radius` elmos drawn larger where it would have fewer than
 *  {@link LEAST_END_PX}. */
function keepInSight(disc: THREE.Object3D, radius: number, elmo: number) {
  const [at, viewport] = [new THREE.Vector3(), new THREE.Vector4()];
  disc.onBeforeRender = (renderer, _, camera) => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return;
    at.setFromMatrixPosition(disc.matrixWorld);
    const away = -at.applyMatrix4(camera.matrixWorldInverse).z;
    const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * away;
    const { w: height } = renderer.getViewport(viewport);
    const pixels = (radius * elmo * height) / (2 * half);
    disc.scale.setScalar(Math.max(1, LEAST_END_PX / pixels));
    disc.updateMatrixWorld();
  };
}

export interface LandformLayer {
  /** Draws these and no others, on ground of these heights. */
  draw: (
    selected: Landform | null,
    copies: readonly Landform[],
    heightAt: (at: MapPoint) => number,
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
  const lines: Record<"copy" | "selected", MarkLine> = {
    copy: markLine(handle, "copy", [], { elmo: 1 }),
    selected: markLine(handle, "selected", [], { elmo: 1 }),
  };
  const ends = markDisc(END_ELMOS, WHITE, 16);
  const discs = [ends.make(), ends.make()];
  for (const disc of discs) keepInSight(disc, END_ELMOS, handle.scale);
  const middle = new THREE.Group();
  root.add(lines.copy.object, lines.selected.object, ...discs, middle);
  const labels = createMarkLabels(handle, "map-landform-angle");

  return {
    draw: (selected, copies, heightAt) => {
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
      const along = (landform: Landform) =>
        linesOf(landform).flatMap((line) => alongGround(line, place, map));
      lines.copy.object.visible = copies.length > 0;
      lines.copy.set(copies.flatMap(along));
      lines.selected.object.visible = selected !== null;
      lines.selected.set(selected ? along(selected) : []);
      const ramp = selected?.kind === "ramp" ? selected : null;
      for (const disc of discs) disc.visible = ramp !== null;
      if (ramp) {
        const { from, to } = ramp;
        discs[0].position.set(...place(from));
        discs[1].position.set(...place(to));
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
      if (!root.parent) return;
      root.removeFromParent();
      handle.render();
    },
  };
}
