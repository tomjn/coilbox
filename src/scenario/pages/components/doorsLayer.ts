/**
 * The doors of the map, drawn on the editor's map as bars across their openings (issue #7510), in
 * the colours that the Rooms tool has for their states.
 *
 * A door that the mission uses has a thick bar in the state that it starts in, and its name in the
 * mission. The others have a thin one in the state that the map has them in. Each can be selected,
 * and none can be dragged: where a door is, is the map's to say.
 */

import * as THREE from "three";
import type { MapScene3D } from "@/lib/mapScene";
import { markLine } from "@/mapconv/pages/components/markLine";
import { DOOR_COLOURS } from "@/mapconv/pages/components/roomLayer";
import { worldToScene } from "@/placement/scene";
import type { OverlayLayer } from "@/placement/useMapEditing";
import { doorMiddle } from "../../mapRooms";
import type { Point, ScenarioDoor } from "../../model";
import { doorKey, missionDoor, type NamedMapDoor } from "./doors";
import { labelTexture } from "./startsLayer";

const ROOT_NAME = "scenario-doors";
/** How far a bar is above the ground, which is higher under a shut door. All of this is in
 *  elmos. */
const LIFT = 6;
/** What a click on a door hits: as high as the leaves, and wider than the bar. */
const HIT_HIGH = 57;
const HIT_DEEP = 48;
const LABEL_HIGH = 72;
const USED = "#ffffff";
const UNUSED = "#94a3b8";

export interface DoorsLayer extends OverlayLayer {
  draw: (
    doors: readonly NamedMapDoor[],
    used: readonly ScenarioDoor[] | undefined,
    /** The id in the map of the one that is selected. */
    selected: string | null,
  ) => void;
  dispose: () => void;
}

export function createDoorsLayer({
  handle,
  worldWidth,
  worldHeight,
  groundAt,
}: {
  handle: MapScene3D;
  worldWidth: number;
  worldHeight: number;
  groundAt: (pos: Point) => number;
}): DoorsLayer {
  const root = new THREE.Group();
  root.name = ROOT_NAME;
  // Built in elmos.
  root.scale.setScalar(handle.scale);
  handle.scene.add(root);

  const keys = new Set<string>();
  let owned: (() => void)[] = [];
  const clear = () => {
    for (const free of owned) free();
    owned = [];
    keys.clear();
    root.clear();
  };

  const add = (
    door: NamedMapDoor,
    own: ScenarioDoor | undefined,
    isSelected: boolean,
  ) => {
    const { x1, z1, x2, z2 } = door;
    const middle = doorMiddle(door);
    const at = worldToScene(middle, worldWidth, worldHeight, 1);
    const ends = [
      { x: x1, z: z1 },
      { x: x2, z: z2 },
    ];
    const high = Math.max(...[middle, ...ends].map((p) => groundAt(p)));
    const group = new THREE.Group();
    group.position.set(at.x, high + LIFT, at.z);
    group.userData = { placementKey: doorKey(door.id) };

    const state = own?.starts ?? door.state;
    const mark = isSelected ? "doorSelected" : own ? "door" : "box";
    const bar = markLine(
      handle,
      mark,
      ends.flatMap(({ x, z }) => [x - middle.x, 0, z - middle.z]),
      { elmo: 1, colour: DOOR_COLOURS[state] ?? DOOR_COLOURS.open },
    );
    group.add(bar.object);

    const long = Math.hypot(x2 - x1, z2 - z1);
    const box = new THREE.BoxGeometry(long, HIT_HIGH, HIT_DEEP);
    // Never drawn, and a ray still hits it.
    const unseen = new THREE.MeshBasicMaterial({ visible: false });
    const hit = new THREE.Mesh(box, unseen);
    hit.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
    group.add(hit);

    const { texture, aspect } = labelTexture(
      own?.id ?? door.label,
      own || isSelected ? USED : UNUSED,
    );
    const material = new THREE.SpriteMaterial({
      ...{ map: texture, depthTest: false, transparent: true },
    });
    const label = new THREE.Sprite(material);
    label.scale.set(LABEL_HIGH * aspect, LABEL_HIGH, 1);
    label.position.y = HIT_HIGH + LABEL_HIGH;
    label.renderOrder = isSelected ? 31 : 30;
    group.add(label);

    root.add(group);
    keys.add(doorKey(door.id));
    owned.push(
      bar.free,
      () => box.dispose(),
      () => unseen.dispose(),
      () => texture.dispose(),
      () => material.dispose(),
    );
  };

  return {
    root,
    has: (key) => keys.has(key),
    grabbable: () => false,
    drag: () => {},
    draw: (doors, used, selected) => {
      clear();
      for (const door of doors)
        add(
          door,
          missionDoor({ ...(used && { doors: [...used] }) }, door.id),
          door.id === selected,
        );
      handle.render();
    },
    dispose: () => {
      clear();
      root.removeFromParent();
    },
  };
}
