// @vitest-environment happy-dom
/** The rings round selected features, their copies and where a drag puts both (issue #6696). */
import { renderHook } from "@testing-library/react";
import * as THREE from "three";
import { expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import { movedCopies, withCopies } from "../../featureEdits";
import type { MirrorRule } from "../../metalEdits";
import { useFeatureSelectionLayer } from "./useFeatureSelectionLayer";

const features = [100, 924, 500].map((x) => ({
  ...{ name: "pine", x, z: 200, rot: 0 },
}));
const rule: MirrorRule = {
  ...{ symmetry: "eastWest", worldWidth: 1024, worldHeight: 1024, on: true },
};

it("tells the selection, its copies and a drag apart", () => {
  const scene = new THREE.Scene();
  const handle = { scene, scale: 1, render: vi.fn() };
  const copies = withCopies(features, [0], rule);
  const selected = {
    features: [features[0]],
    copies: [features[1]],
  };
  const size = { worldWidth: 1024, worldHeight: 1024, groundAt: null };
  const { result, unmount } = renderHook(() =>
    useFeatureSelectionLayer({
      ...{ handle: handle as unknown as MapScene3D, ...size, selected },
    }),
  );
  const middles = () =>
    scene.children.map((mark) => {
      const box = (mark.children[0] as THREE.Mesh).geometry.boundingBox;
      const middle = box?.getCenter(new THREE.Vector3()).x ?? 0;
      return [mark.name, Math.round(middle + 512)];
    });
  const still = [
    ["mark-copy", 924],
    ["mark-selected", 100],
  ];
  expect(middles()).toEqual(still);
  const by = { x: 50, z: 0 };
  result.current.preview({
    features: [{ x: 150, z: 200 }],
    copies: movedCopies(copies, by, rule),
  });
  expect(middles()).toEqual([
    ...still,
    ["mark-previewCopy", 874],
    ["mark-preview", 150],
  ]);
  result.current.preview(null);
  expect(middles()).toEqual(still);
  // One that a drag turns has a line out of its ring to where it faces.
  result.current.preview({
    features: [{ x: 150, z: 200, facing: 90 }],
    copies: [],
  });
  const turned = scene.children.at(-1)?.children[0] as THREE.Mesh;
  const box = turned.geometry.boundingBox;
  expect(Math.round((box?.max.x ?? 0) + 512)).toBe(210);
  expect(Math.round((box?.min.x ?? 0) + 512)).toBe(130);
  unmount();
  expect(scene.children).toEqual([]);
});
