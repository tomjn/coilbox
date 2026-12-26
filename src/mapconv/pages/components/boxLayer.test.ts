/** What the start boxes look like on the stage (issue #6696). Nothing renders here. */
import * as THREE from "three";
import { expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import { boxCopies } from "../../boxEdits";
import { createBoxLayer } from "./boxLayer";

it("marks the selected box, its copy with Mirror on, and a shape that is being drawn", () => {
  const terrain = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshStandardMaterial(),
  );
  const handle = {
    ...{ scene: new THREE.Scene(), terrain, scale: 0.1, render: vi.fn() },
  } as unknown as MapScene3D;
  const size = { worldWidth: 1024, worldHeight: 1024 };
  const layer = createBoxLayer({ handle, ...size, groundAt: () => 0 });
  const box = (xs: number[]) => ({
    ...{ nameLong: "", nameShort: "", startPoints: [] },
    boxes: [xs.map((x, n) => ({ x, z: n * 50 }))],
  });
  const boxes = [
    box([0, 100, 0]),
    box([1024, 924, 1024]),
    box([400, 500, 400]),
  ];
  const marks = () =>
    (handle.scene.getObjectByName("map-start-boxes")?.children ?? [])
      .map(({ name }) => name)
      .filter((name) => name !== "");
  const copies = (on: boolean) =>
    boxCopies(boxes, 0, { symmetry: "eastWest", on, ...size });

  layer.draw(boxes, { kind: "box", box: 0 }, copies(true), []);
  expect(marks()).toEqual(["mark-boxSelected", "mark-boxCopy", "mark-box"]);
  layer.draw(boxes, { kind: "box", box: 0 }, copies(false), []);
  expect(marks()).toEqual(["mark-boxSelected", "mark-box", "mark-box"]);
  layer.draw([], null, [], boxes[0].boxes[0]);
  expect(marks()).toEqual(["mark-preview"]);
});
