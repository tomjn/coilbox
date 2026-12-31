/** A wall bay, a lamp and a small building of the library's parts alone, joined as a person joins
 *  them in the unit builder. The tests export them. */

import {
  type LegoConnection,
  type LegoPiece,
  type LegoProject,
  newProject,
} from "../../src/lego/model";

type Joined = [
  part: string,
  parent: string,
  connector: string,
  to: string,
  offset?: [number, number],
];

function unit(name: string, foot: string, joined: Joined[]): LegoProject {
  const project = newProject({
    id: name,
    rootPieceId: "root",
    name,
    packId: "coilbox-indoor",
    packVersion: "1",
    now: "2026-12-30T00:00:00.000Z",
  });
  const add = (
    partId: string,
    parentId: string,
    connection?: LegoConnection,
  ) => {
    const same = project.pieces.filter((p) => p.partId === partId).length;
    const id = same ? `${partId}_${same + 1}` : partId;
    const piece: LegoPiece = {
      id,
      name: id.replaceAll("-", "_"),
      parentId,
      partId,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      ...(connection ? { connection } : {}),
    };
    project.pieces.push(piece);
  };
  add(foot, "root");
  for (const [part, parent, connector, to, offset] of joined)
    add(part, parent, { connector, to, ...(offset ? { offset } : {}) });
  return project;
}

export const EXAMPLES: Record<string, LegoProject> = {
  "wall-bay": unit("wall-bay", "wall-foot-64", [
    ["wall-panel-light-64", "wall-foot-64", "-y", "+y"],
    ["wall-rim-64", "wall-panel-light-64", "-y", "+y"],
    ["wall-pillar-31", "wall-foot-64", "-y", "+y", [-32, 1]],
  ]),
  lamp: unit("lamp", "base-16x8x16", [
    ["mast-66", "base-16x8x16", "-y", "+y"],
    ["lamp-head-20", "mast-66", "-y", "+y"],
    ["block-8x4x8-team", "lamp-head-20", "-y", "+y"],
  ]),
  "small-building": unit("small-building", "block-64x8x64-hull", [
    ["block-64x32x64-face", "block-64x8x64-hull", "-y", "+y"],
    ["block-64x4x64-team", "block-64x32x64-face", "-y", "+y"],
    ["roof-hatch-48", "block-64x4x64-team", "-y", "+y"],
    ["antenna-70", "roof-hatch-48", "-y", "+y", [16, 16]],
    ["door-leaf-32", "block-64x8x64-hull", "-y", "+y", [0, 14]],
    ["window-panel-38x48", "block-64x8x64-hull", "-y", "+y", [0, -32]],
  ]),
};
