// @vitest-environment happy-dom
/** The feature that a drag turns before it is placed, on the 3D view (issue #7366). */
import { act, renderHook } from "@testing-library/react";
import * as THREE from "three";
import { expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import type { PickerFeature } from "@/scenario/pages/components/featureChoices";
import { useFeaturePreview } from "./useFeaturePreview";

const m = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@/lib/mapFeatures/useMapFeatureSet", () => ({ readModels: m.read }));
vi.mock("../../useCompileFeatures", async () => {
  const { docFeatureSpots } = await vi.importActual<
    typeof import("../../useCompileFeatures")
  >("../../useCompileFeatures");
  return { docFeatureSpots };
});

const source = { enginePath: "/e", dataDir: "/d", gameArchive: "g.sd7" };
const rock: PickerFeature = {
  ...{ name: "rock", object: "rock.s3o", footprintX: 1, footprintZ: 1 },
  ...{ metal: 0, energy: 0, reclaimable: false, blocking: false },
};
const at = (rot: number) => ({ name: "rock", x: 512, z: 512, rot });

function mount(type: PickerFeature | undefined) {
  const scene = new THREE.Scene();
  const handle = { scene, scale: 1, render: vi.fn() } as unknown as MapScene3D;
  const size = { worldWidth: 1024, worldHeight: 1024, groundAt: () => 40 };
  const hook = renderHook(() =>
    useFeaturePreview({ handle, ...size, type, source }),
  );
  const drawn = () =>
    scene.children.flatMap((layer) => layer.children) as THREE.InstancedMesh[];
  return { ...hook, scene, drawn };
}

it("reads the model when the feature is chosen, and stands a marker without it", async () => {
  m.read.mockResolvedValue(new Map([["rock.s3o", null]]));
  const { result, drawn, scene, unmount } = mount(rock);
  expect(m.read).toHaveBeenCalledWith("/e", "/d", "g.sd7", undefined, [
    "rock.s3o",
  ]);
  await act(async () => result.current([at(0)]));
  const [box] = drawn();
  await act(async () => result.current([at(90)]));
  // Turned, and not built again.
  expect(drawn()).toEqual([box]);
  const to = new THREE.Matrix4();
  box.getMatrixAt(0, to);
  expect(new THREE.Vector3().setFromMatrixPosition(to).y).toBe(40);
  expect(new THREE.Vector3(0, 0, 1).transformDirection(to).x).toBeCloseTo(1);
  act(() => result.current(null));
  expect(scene.children).toEqual([]);
  await act(async () => result.current([at(0)]));
  unmount();
  expect(scene.children).toEqual([]);
});

it("stands a post for a type that is not known", async () => {
  m.read.mockClear();
  const { result, drawn } = mount(undefined);
  expect(m.read).not.toHaveBeenCalled();
  await act(async () => result.current([at(0)]));
  expect(drawn()).toHaveLength(1);
});
