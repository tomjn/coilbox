// @vitest-environment happy-dom
/**
 * The amount of the spot under the pointer (issue #7365). The camera, the rays and
 * the layer are real three.js, over the view of `gestures.testhelper.ts`.
 */
import { renderHook } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import type { MetalSpot } from "../../mapDoc";
import {
  pixel,
  pointer,
  SCALE,
  topDownView,
  WORLD,
} from "./gestures.testhelper";
import { useMetalLayer } from "./useMetalLayer";

const TWO: MetalSpot[] = [
  { x: 256, z: 512, metal: 2 },
  { x: 768, z: 512, metal: 3 },
];

function mount(spots = TWO, selected: number | null = null) {
  const { dom, camera } = topDownView();
  const scene = new THREE.Scene();
  const controls = new THREE.EventDispatcher<{ change: object }>();
  const render = vi.fn(() => scene.updateMatrixWorld(true));
  const handle = {
    scene,
    camera,
    controls,
    render,
    scale: SCALE,
    planeWidth: WORLD * SCALE,
    planeDepth: WORLD * SCALE,
    renderer: {
      domElement: dom,
      getSize: (into: THREE.Vector2) => into.set(100, 100),
    },
  } as unknown as MapScene3D;
  const groundAt = () => 0;
  const hook = renderHook(
    (props: { spots: MetalSpot[]; selected: number | null }) =>
      useMetalLayer({
        handle,
        worldWidth: WORLD,
        worldHeight: WORLD,
        groundAt,
        grid: null,
        extractorRadius: 100,
        ...props,
      }),
    { initialProps: { spots, selected } },
  );
  const amounts = () => {
    const found: string[] = [];
    scene.traverse((one) => {
      if (one.name === "spot-amount") found.push(one.userData.text);
    });
    return found.sort();
  };
  const move = (elmos: number) =>
    dom.dispatchEvent(pointer("pointermove", pixel(elmos), 50));
  return { dom, camera, controls, render, hook, amounts, move };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("the amount of the spot under the pointer", () => {
  it("shows until the pointer is off the spot or the view", () => {
    const { dom, amounts, move } = mount();
    expect(amounts()).toEqual([]);
    move(256);
    expect(amounts()).toEqual(["2"]);
    move(768);
    expect(amounts()).toEqual(["3"]);
    move(512);
    expect(amounts()).toEqual([]);
    move(768);
    dom.dispatchEvent(pointer("pointerleave", 0, 0));
    expect(amounts()).toEqual([]);
  });

  it("shows beside that of the selected spot", () => {
    const { amounts, move } = mount(TWO, 0);
    expect(amounts()).toEqual(["2"]);
    move(768);
    expect(amounts()).toEqual(["2", "3"]);
  });

  it("draws nothing while the pointer stays on one spot, or on none", () => {
    const { render, move } = mount();
    move(256);
    render.mockClear();
    move(260);
    move(250);
    expect(render).not.toHaveBeenCalled();
    move(512);
    render.mockClear();
    move(520);
    expect(render).not.toHaveBeenCalled();
  });

  it("changes with an edit, and goes with the spot", () => {
    const { hook, amounts, move } = mount();
    move(256);
    hook.rerender({ spots: [{ ...TWO[0], metal: 7 }, TWO[1]], selected: null });
    expect(amounts()).toEqual(["7"]);
    hook.rerender({ spots: [TWO[1]], selected: null });
    expect(amounts()).toEqual([]);
  });

  it("follows the view when that moves under the pointer", () => {
    const { camera, controls, amounts, move } = mount();
    move(256);
    camera.position.x += 2;
    camera.updateMatrixWorld(true);
    controls.dispatchEvent({ type: "change" });
    expect(amounts()).toEqual([]);
  });

  it("listens to nothing once the layer is gone", () => {
    const { hook, amounts, move } = mount();
    hook.unmount();
    move(256);
    expect(amounts()).toEqual([]);
  });
});
