import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../bindings", () => ({}));
// Text on a canvas, which there is none of here.
vi.mock("./startsLayer", () => ({
  labelTexture: () => ({ texture: new THREE.Texture(), aspect: 2 }),
}));

import type { MapScene3D } from "@/lib/mapScene";
import { newScenario } from "../../create";
import type { MapDoor } from "../../mapRooms";
import type { Scenario } from "../../model";
import { contentsSelection, sceneContents } from "./contents";
import {
  addDoor,
  doorKey,
  removeDoor,
  renameDoor,
  setDoorInMap,
  setDoorStart,
  usableDoors,
} from "./doors";
import { createDoorsLayer } from "./doorsLayer";
import {
  type MapThings,
  moveOnMap,
  positionIn,
  removeOnMap,
  thingWords,
} from "./mapKeyboard";
import { problemTarget } from "./problemTargets";
import { countWords, stillThere } from "./selection";

/** Issue #7510: the doors of the map in the editor. */
const mapDoors: MapDoor[] = [
  {
    ...{ id: "d2", state: "shut", clear: 192 },
    ...{ x1: 400, z1: 904, x2: 592, z2: 904 },
  },
  { id: "d1", state: "open", x1: 736, z1: 320, x2: 736, z2: 576 },
  {
    ...{ id: "gap", state: "open", moves: false },
    ...{ x1: 0, z1: 0, x2: 96, z2: 0 },
  },
];
const doors = usableDoors(mapDoors);
const [d1, d2] = doors;
const withDoors = (...list: Scenario["doors"] & object): Scenario => ({
  ...newScenario("test"),
  doors: list,
  triggers: [
    {
      ...{ id: "t", name: "t", enabled: true, repeat: false },
      conditions: {
        op: "all",
        conditions: [{ type: "door_open", params: { door: "gate" } }],
      },
      actions: [
        { type: "shut_door", params: { door: "gate" } },
        { type: "open_door", params: { door: "other" } },
      ],
    },
  ],
});
const named = (scenario: Scenario) => {
  const [{ conditions, actions }] = scenario.triggers;
  return [...conditions.conditions, ...actions].map(
    ({ params }) => params.door,
  );
};

describe("the doors that a mission uses", () => {
  it("are any of the map that have leaves", () => {
    expect(doors.map(({ id, label }) => [id, label])).toEqual([
      ["d1", "Door 2"],
      ["d2", "Door 3"],
    ]);
    expect(usableDoors(undefined)).toEqual([]);
  });

  it("start with what the map calls them, each once", () => {
    const one = addDoor(newScenario("test"), d1);
    expect(one.doors).toEqual([{ id: "Door 2", door: "d1" }]);
    expect(addDoor(one, d1)).toBe(one);
    const taken = addDoor(renameDoor(one, "Door 2", "Door 3"), d2);
    expect(taken.doors?.map(({ id }) => id)).toEqual(["Door 3", "Door 3 (2)"]);
  });

  it("take their triggers along to a new name, which no other door has", () => {
    const before = withDoors(
      { id: "gate", door: "d1" },
      { id: "b", door: "d2" },
    );
    const after = renameDoor(before, "gate", " Airlock ");
    expect(after.doors?.[0]).toEqual({ id: "Airlock", door: "d1" });
    expect(named(after)).toEqual(["Airlock", "Airlock", "other"]);
    for (const [from, to] of [
      ["gate", "b"],
      ["gate", " "],
      ["none", "c"],
    ])
      expect(renameDoor(before, from, to)).toBe(before);
  });

  it("can start in a state, and go back to that of the map", () => {
    const before = withDoors({ id: "gate", door: "d1" });
    const shut = setDoorStart(before, "gate", "shut");
    expect(shut.doors).toEqual([{ id: "gate", door: "d1", starts: "shut" }]);
    expect(setDoorStart(shut, "gate", undefined).doors).toEqual(before.doors);
  });

  it("can be another door of the map, unless the mission has that one", () => {
    const before = withDoors({ id: "gate", door: "gone", starts: "shut" });
    const after = setDoorInMap(before, "gate", "d2");
    expect(after.doors).toEqual([{ id: "gate", door: "d2", starts: "shut" }]);
    const both = addDoor(before, d1);
    expect(setDoorInMap(both, "gate", "d1")).toBe(both);
  });

  it("leave nothing behind when the last one goes, and their triggers as they were", () => {
    const before = withDoors({ id: "gate", door: "d1" });
    const after = removeDoor(before, "gate");
    expect(after).not.toHaveProperty("doors");
    expect(named(after)).toEqual(named(before));
    expect(removeDoor(before, "none")).toBe(before);
  });
});

describe("a door on the map", () => {
  const scenario = withDoors(
    { id: "gate", door: "d1", starts: "barrier" },
    { id: "lost", door: "gone" },
  );
  const things: MapThings = {
    ...{ scenario, doors, placements: [], paths: [] },
    entries: sceneContents(scenario, doors),
  };

  it("is in the contents when the mission uses it and the map has it", () => {
    expect(things.entries).toEqual([
      {
        ...{ key: "door:d1", kind: "door", id: "d1", label: "gate" },
        ...{ detail: "Barrier", pos: { x: 736, z: 448 }, span: 128 },
        team: null,
      },
    ]);
    expect(contentsSelection(things.entries, "door:d1")).toBe("door:d1");
    expect(contentsSelection(things.entries, "door:d2")).toBeNull();
  });

  it("is named and found, and stays where it is", () => {
    expect(thingWords(things, "door:d1")).toBe("door gate");
    expect(thingWords(things, "door:d2")).toBe("door Door 3");
    expect(positionIn(things, "door:d2")).toEqual({ x: 496, z: 904 });
    const own = () => "own" as const;
    expect(
      moveOnMap(scenario, "door:d1", { x: 16, z: 0 }, undefined, own),
    ).toBe(scenario);
    expect(removeOnMap(scenario, "door:d1", own).doors).toHaveLength(1);
    expect(removeOnMap(scenario, "door:d2", own)).toBe(scenario);
  });

  it("stays selected while the map has it", () => {
    const keys = ["door:d1", "door:gone"];
    expect(stillThere(keys, [], scenario, doors)).toEqual(["door:d1"]);
    expect(stillThere(keys, [], scenario)).toEqual([]);
    expect(countWords(["door:d1", "door:d2"])).toBe("2 doors");
  });

  it("is what a problem with it points at", () => {
    expect(problemTarget('doors["gate"].door')).toEqual({
      kind: "door",
      id: "gate",
    });
  });

  it("can be hit all along its opening and not dragged", () => {
    const scene = new THREE.Scene();
    const layer = createDoorsLayer({
      handle: { scene, scale: 0.1, render: () => {} } as unknown as MapScene3D,
      ...{ worldWidth: 2048, worldHeight: 2048, groundAt: () => 200 },
    });
    layer.draw(doors, scenario.doors, "d2");
    scene.updateMatrixWorld(true);
    /** The door under a place on the map, from straight above. */
    const under = (x: number, z: number) => {
      const from = new THREE.Vector3((x - 1024) / 10, 100, (z - 1024) / 10);
      const ray = new THREE.Raycaster(from, new THREE.Vector3(0, -1, 0));
      const boxes = layer.root.children.flatMap(({ children }) =>
        children.filter((one) => one instanceof THREE.Mesh),
      );
      const [hit] = ray.intersectObjects(boxes, false);
      return hit?.object.parent?.userData.placementKey;
    };
    expect(under(736, 330)).toBe(doorKey("d1"));
    expect(under(736, 570)).toBe(doorKey("d1"));
    expect(under(736, 590)).toBeUndefined();
    expect(under(770, 448)).toBeUndefined();
    expect(under(410, 904)).toBe(doorKey("d2"));
    expect(layer.has("door:d1") && !layer.has("door:gap")).toBe(true);
    expect(layer.grabbable?.("door:d1")).toBe(false);
    layer.dispose();
    expect(scene.children).toHaveLength(0);
  });
});
