// @vitest-environment happy-dom
/** The rings round selected features, their copies and where a drag puts both (issue #6696). */
import { renderHook } from "@testing-library/react";
import * as THREE from "three";
import { expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import { copiesOfFeatures, movedCopies } from "../../featureEdits";
import type { MirrorRule } from "../../metalEdits";
import { useFeatureSelectionLayer } from "./useFeatureSelectionLayer";

const features = [100, 924, 500].map((x) => ({
  ...{ name: "pine", x, z: 200, rot: 0 },
}));
const rule = (on: boolean): MirrorRule => ({
  ...{ symmetry: "eastWest", worldWidth: 1024, worldHeight: 1024, on },
});

it("tells the selection, its copies and a drag apart", () => {
  const scene = new THREE.Scene();
  const handle = { scene, scale: 1, render: vi.fn() };
  const copies = copiesOfFeatures(features, [0], rule(true));
  const selected = {
    features: [features[0]],
    copies: copies.map(({ feature }) => feature),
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
    copies: movedCopies(copies, by, rule(true)),
  });
  expect(middles()).toEqual([
    ...still,
    ["mark-previewCopy", 874],
    ["mark-preview", 150],
  ]);
  result.current.preview(null);
  expect(middles()).toEqual(still);
  unmount();
  expect(scene.children).toEqual([]);
});

it("finds no copies with Mirror off, nor one that is selected too", () => {
  expect(copiesOfFeatures(features, [0], rule(false))).toEqual([]);
  expect(copiesOfFeatures(features, [0, 1], rule(true))).toEqual([]);
});
