// @vitest-environment happy-dom
/**
 * The Metal tool's gestures on the 3D view (issue #6075): a click on the ground
 * places a spot on the 16 elmo grid, a press on a spot picks it up and the drop
 * is one move, the arrow keys and Delete act on the selected spot unless a
 * field has focus, and a press something else took is not a click.
 *
 * The camera and the rays are real three.js, looking straight down at a 1024 by
 * 1024 map from 10 scene units up, so the centre of a 100 pixel canvas is
 * (512, 512) and one pixel is a little under 8.3 elmos. Only the renderer and
 * the layer are stand-ins.
 */
import { renderHook } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { MapPoint, MetalSpot } from "../../mapDoc";
import {
  pixel,
  pointer,
  SCALE,
  topDownView,
  WORLD,
} from "./gestures.testhelper";
import { createMetalLayer, type MetalLayer } from "./metalLayer";
import {
  type MetalSpotEditing,
  useMetalSpotEditing,
} from "./useMetalSpotEditing";

function scene(spots: MetalSpot[]) {
  const { dom, camera } = topDownView();
  const root = new THREE.Group();
  const groups = spots.map((spot) => {
    const group = new THREE.Group();
    const at = worldToScene(spot, WORLD, WORLD, SCALE);
    group.position.set(at.x, 0, at.z);
    group.scale.setScalar(SCALE);
    const geometry = new THREE.CircleGeometry(56, 24);
    geometry.rotateX(-Math.PI / 2);
    group.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial()));
    root.add(group);
    return group;
  });
  root.updateMatrixWorld(true);
  const controls = { enabled: true };
  const handle = {
    renderer: { domElement: dom },
    camera,
    controls,
    scale: SCALE,
    render: vi.fn(),
  } as unknown as MapScene3D;
  const layer = {
    discs: () => groups.map((g) => g.children[0]),
  } as unknown as MetalLayer;
  return { dom, handle, layer, controls, groups };
}

let spots: MetalSpot[];
let calls: {
  onSelect: ReturnType<typeof vi.fn>;
  onPlace: ReturnType<typeof vi.fn>;
  onMove: ReturnType<typeof vi.fn>;
  onDelete: ReturnType<typeof vi.fn>;
  onNeedAmount: ReturnType<typeof vi.fn>;
  onEscape: ReturnType<typeof vi.fn>;
};

function mount(opts: Partial<MetalSpotEditing> = {}) {
  const s = scene(spots);
  const props: MetalSpotEditing = {
    handle: s.handle,
    layer: s.layer,
    active: true,
    worldWidth: WORLD,
    worldHeight: WORLD,
    groundAt: null,
    spots,
    selected: null,
    amount: 3,
    ...(calls as unknown as Pick<
      MetalSpotEditing,
      | "onSelect"
      | "onPlace"
      | "onMove"
      | "onDelete"
      | "onNeedAmount"
      | "onEscape"
    >),
    ...opts,
  };
  const hook = renderHook(
    (next: MetalSpotEditing) => useMetalSpotEditing(next),
    { initialProps: props },
  );
  return { ...s, hook, props };
}

beforeEach(() => {
  spots = [{ x: 256, z: 256, metal: 2 }];
  calls = {
    onSelect: vi.fn(),
    onPlace: vi.fn(),
    onMove: vi.fn(),
    onDelete: vi.fn(),
    onNeedAmount: vi.fn(),
    onEscape: vi.fn(() => false),
  };
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("a click on the ground", () => {
  it("places a spot, snapped to the 16 elmo grid", () => {
    const { dom } = mount();
    // About (593, 512): not on the grid until it is snapped.
    dom.dispatchEvent(pointer("pointerdown", pixel(600), 50));
    dom.dispatchEvent(pointer("pointerup", pixel(600), 50));
    expect(calls.onPlace).toHaveBeenCalledTimes(1);
    const at = calls.onPlace.mock.calls[0][0];
    expect(at.x % 16).toBe(0);
    expect(at.z).toBe(512);
    expect(Math.abs(at.x - 600)).toBeLessThanOrEqual(16);
  });

  it("asks for an amount instead when none has been typed", () => {
    const { dom } = mount({ amount: null });
    dom.dispatchEvent(pointer("pointerdown", 50, 50));
    dom.dispatchEvent(pointer("pointerup", 50, 50));
    expect(calls.onNeedAmount).toHaveBeenCalledTimes(1);
    expect(calls.onPlace).not.toHaveBeenCalled();
  });

  it("is not a click when the pointer travelled, which turns the camera", () => {
    const { dom } = mount();
    dom.dispatchEvent(pointer("pointerdown", 50, 50));
    dom.dispatchEvent(pointer("pointermove", 70, 50));
    dom.dispatchEvent(pointer("pointerup", 70, 50));
    expect(calls.onPlace).not.toHaveBeenCalled();
  });

  it("is not a click when another handler took the press", () => {
    const { dom } = mount();
    // Added first, so it runs first, as the start positions' drag does.
    dom.addEventListener("pointerdown", (e) => e.preventDefault(), {
      capture: true,
    });
    dom.dispatchEvent(pointer("pointerdown", 50, 50));
    dom.dispatchEvent(pointer("pointerup", 50, 50));
    expect(calls.onPlace).not.toHaveBeenCalled();
  });

  it("is not made by the right button", () => {
    const { dom } = mount();
    for (const at of [50, pixel(256)]) {
      for (const type of ["pointerdown", "pointerup"]) {
        dom.dispatchEvent(
          new PointerEvent(type, {
            clientX: at,
            clientY: at,
            button: 2,
            pointerId: 1,
            bubbles: true,
            cancelable: true,
          }),
        );
      }
    }
    expect(calls.onPlace).not.toHaveBeenCalled();
    expect(calls.onSelect).not.toHaveBeenCalled();
  });

  it("does nothing when the tool is off", () => {
    const { dom } = mount({ active: false });
    dom.dispatchEvent(pointer("pointerdown", 50, 50));
    dom.dispatchEvent(pointer("pointerup", 50, 50));
    expect(calls.onPlace).not.toHaveBeenCalled();
    expect(calls.onNeedAmount).not.toHaveBeenCalled();
  });
});

describe("a press on a spot", () => {
  const onSpot = () => pixel(256);

  it("selects it and takes the pointer from the camera", () => {
    const { dom, controls } = mount();
    dom.dispatchEvent(pointer("pointerdown", onSpot(), onSpot()));
    expect(calls.onSelect).toHaveBeenCalledWith(0);
    expect(controls.enabled).toBe(false);
    dom.dispatchEvent(pointer("pointerup", onSpot(), onSpot()));
    expect(controls.enabled).toBe(true);
    expect(calls.onPlace).not.toHaveBeenCalled();
    expect(calls.onMove).not.toHaveBeenCalled();
  });

  it("moves once, on release, to a point on the grid", () => {
    const { dom, groups } = mount();
    dom.dispatchEvent(pointer("pointerdown", onSpot(), onSpot()));
    const startX = groups[0].position.x;
    for (const step of [10, 20, 30, 40]) {
      dom.dispatchEvent(pointer("pointermove", onSpot() + step, onSpot()));
    }
    // The disc follows the pointer, and nothing is saved on the way.
    expect(groups[0].position.x).toBeGreaterThan(startX);
    expect(calls.onMove).not.toHaveBeenCalled();
    dom.dispatchEvent(pointer("pointerup", onSpot() + 40, onSpot()));
    expect(calls.onMove).toHaveBeenCalledTimes(1);
    const [index, to] = calls.onMove.mock.calls[0];
    expect(index).toBe(0);
    expect(to.x % 16).toBe(0);
    expect(to.z % 16).toBe(0);
    expect(to.x).toBeGreaterThan(256);
  });

  it("is held on the map's edge by a drag past it", () => {
    const { dom } = mount();
    dom.dispatchEvent(pointer("pointerdown", onSpot(), onSpot()));
    dom.dispatchEvent(pointer("pointermove", 200, onSpot()));
    dom.dispatchEvent(pointer("pointerup", 200, onSpot()));
    expect(calls.onMove.mock.calls).toEqual([[0, { x: WORLD, z: 256 }]]);
  });

  it("gives the camera back when the tool is turned off in a drag", () => {
    const { dom, controls, hook, props } = mount();
    dom.dispatchEvent(pointer("pointerdown", onSpot(), onSpot()));
    expect(controls.enabled).toBe(false);
    hook.rerender({ ...props, active: false });
    expect(controls.enabled).toBe(true);
  });

  it("puts the disc back when dropped where it began", () => {
    const { dom, groups } = mount();
    const startX = groups[0].position.x;
    dom.dispatchEvent(pointer("pointerdown", onSpot(), onSpot()));
    dom.dispatchEvent(pointer("pointermove", onSpot() + 30, onSpot()));
    dom.dispatchEvent(pointer("pointermove", onSpot(), onSpot()));
    dom.dispatchEvent(pointer("pointerup", onSpot(), onSpot()));
    expect(calls.onMove).not.toHaveBeenCalled();
    expect(groups[0].position.x).toBeCloseTo(startX);
  });

  it("puts the disc back when the drag is cancelled", () => {
    const { dom, groups, controls } = mount();
    const startX = groups[0].position.x;
    dom.dispatchEvent(pointer("pointerdown", onSpot(), onSpot()));
    dom.dispatchEvent(pointer("pointermove", onSpot() + 30, onSpot()));
    dom.dispatchEvent(pointer("pointercancel", onSpot() + 30, onSpot()));
    expect(calls.onMove).not.toHaveBeenCalled();
    expect(groups[0].position.x).toBeCloseTo(startX);
    expect(controls.enabled).toBe(true);
  });
});

describe("the keyboard", () => {
  const key = (name: string, target: EventTarget = window) =>
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: name,
        bubbles: true,
        cancelable: true,
      }),
    );

  it("moves the selected spot 16 elmos a press", () => {
    mount({ selected: 0 });
    key("ArrowRight");
    key("ArrowDown");
    key("ArrowLeft");
    key("ArrowUp");
    expect(calls.onMove.mock.calls).toEqual([
      [0, { x: 272, z: 256 }],
      [0, { x: 256, z: 272 }],
      [0, { x: 240, z: 256 }],
      [0, { x: 256, z: 240 }],
    ]);
  });

  it("removes the selected spot on Delete and Backspace", () => {
    mount({ selected: 0 });
    key("Delete");
    key("Backspace");
    expect(calls.onDelete.mock.calls).toEqual([[0], [0]]);
  });

  it("does nothing with no spot selected", () => {
    mount({ selected: null });
    key("Delete");
    key("ArrowLeft");
    expect(calls.onDelete).not.toHaveBeenCalled();
    expect(calls.onMove).not.toHaveBeenCalled();
  });

  it("stops a drag with Escape, and then drops the selection", () => {
    const { dom, groups, controls } = mount({ selected: 0 });
    const page = vi.fn();
    window.addEventListener("keydown", page);
    const at = groups[0].position.clone();
    dom.dispatchEvent(pointer("pointerdown", pixel(256), pixel(256)));
    dom.dispatchEvent(pointer("pointermove", pixel(256) + 30, pixel(256)));
    key("ArrowLeft");
    key("Escape", document.body);
    expect(groups[0].position.distanceTo(at)).toBeCloseTo(0);
    expect(controls.enabled).toBe(true);
    dom.dispatchEvent(pointer("pointerup", pixel(256) + 30, pixel(256)));
    expect(calls.onMove).not.toHaveBeenCalled();
    expect(calls.onPlace).not.toHaveBeenCalled();
    expect(calls.onEscape).not.toHaveBeenCalled();
    page.mockClear();
    calls.onEscape.mockReturnValueOnce(true);
    key("Escape", document.body);
    expect(page).not.toHaveBeenCalled();
    key("Escape", document.body);
    expect(page).toHaveBeenCalledTimes(1);
    window.removeEventListener("keydown", page);
  });

  it("leaves a field its keys", () => {
    mount({ selected: 0 });
    const field = document.createElement("input");
    document.body.appendChild(field);
    field.focus();
    key("Backspace", field);
    key("ArrowLeft", field);
    expect(calls.onDelete).not.toHaveBeenCalled();
    expect(calls.onMove).not.toHaveBeenCalled();
  });

  it("leaves Ctrl and Cmd with an arrow or Delete alone", () => {
    mount({ selected: 0 });
    for (const held of [{ ctrlKey: true }, { metaKey: true }]) {
      for (const name of ["ArrowLeft", "Delete", "Backspace"]) {
        const event = new KeyboardEvent("keydown", {
          key: name,
          cancelable: true,
          ...held,
        });
        window.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
      }
    }
    expect(calls.onDelete).not.toHaveBeenCalled();
    expect(calls.onMove).not.toHaveBeenCalled();
  });

  it("is not heard when the tool is off", () => {
    mount({ selected: 0, active: false });
    key("Delete");
    key("ArrowLeft");
    expect(calls.onDelete).not.toHaveBeenCalled();
    expect(calls.onMove).not.toHaveBeenCalled();
  });
});

/** The hook over the real layer, which draws `spots` with `selected` marked. */
function drawn(selected: number | null, groundAt = (_: MapPoint) => 0) {
  const { dom, camera } = topDownView();
  const handle = {
    scene: new THREE.Scene(),
    renderer: {
      domElement: dom,
      getSize: (into: THREE.Vector2) => into.set(100, 100),
    },
    camera,
    controls: { enabled: true },
    scale: SCALE,
    render: vi.fn(),
  } as unknown as MapScene3D;
  const layer = createMetalLayer({
    handle,
    worldWidth: WORLD,
    worldHeight: WORLD,
    groundAt,
  });
  const draw = (chosen: number | null) => {
    layer.draw(null, spots, 100, chosen);
    handle.scene.updateMatrixWorld(true);
  };
  draw(selected);
  renderHook(() =>
    useMetalSpotEditing({
      ...(calls as unknown as MetalSpotEditing),
      handle,
      layer,
      active: true,
      worldWidth: WORLD,
      worldHeight: WORLD,
      groundAt,
      spots,
      selected,
      amount: 3,
    }),
  );
  return { dom, handle, layer, draw };
}

describe("a drag of a drawn spot", () => {
  const onSpot = () => pixel(256);

  it("takes the selected spot's ring with it", () => {
    const { dom, handle, layer } = drawn(0);
    const ring = layer.discs()[0].parent?.getObjectByName("mark-selected");
    if (!ring) throw new Error("no ring");
    const from = ring.getWorldPosition(new THREE.Vector3());
    dom.dispatchEvent(pointer("pointerdown", onSpot(), onSpot()));
    dom.dispatchEvent(pointer("pointermove", onSpot() + 30, onSpot()));
    handle.scene.updateMatrixWorld(true);
    expect(ring.getWorldPosition(new THREE.Vector3()).x).toBeGreaterThan(
      from.x,
    );
  });

  it("keeps the marker on the ground when the press is what selects it", () => {
    // Rises to the east, so the height changes along the drag.
    const hill = (at: MapPoint) => at.x / 4;
    const { dom, layer, draw } = drawn(null, hill);
    dom.dispatchEvent(pointer("pointerdown", onSpot(), onSpot()));
    // The page draws the layer again for the new selection, after the press.
    draw(0);
    dom.dispatchEvent(pointer("pointermove", onSpot() + 30, onSpot()));
    const marker = layer.discs()[0].parent;
    if (!marker) throw new Error("no marker");
    const x = marker.position.x / SCALE + WORLD / 2;
    expect(x).toBeGreaterThan(256);
    expect(marker.position.y).toBeCloseTo(
      hill({ x: Math.round(x), z: 256 }) * SCALE,
    );
  });

  it.each(["Escape", "a cancelled drag", "a drop where it began"])(
    "puts the marker back at its height after %s",
    (how) => {
      // Gentle, so the pixel of the spot is still on its own 16 elmo cell.
      const hill = (at: MapPoint) => at.x / 16;
      const { dom, layer } = drawn(0, hill);
      const marker = layer.discs()[0].parent;
      if (!marker) throw new Error("no marker");
      const height = hill(spots[0]) * SCALE;
      dom.dispatchEvent(pointer("pointerdown", onSpot(), onSpot()));
      dom.dispatchEvent(pointer("pointermove", onSpot() + 30, onSpot()));
      expect(marker.position.y).toBeGreaterThan(height);
      if (how === "Escape") {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      } else if (how === "a cancelled drag") {
        dom.dispatchEvent(pointer("pointercancel", onSpot() + 30, onSpot()));
      } else {
        dom.dispatchEvent(pointer("pointermove", onSpot(), onSpot()));
        dom.dispatchEvent(pointer("pointerup", onSpot(), onSpot()));
      }
      expect(calls.onMove).not.toHaveBeenCalled();
      expect(marker.position.y).toBeCloseTo(height, 4);
    },
  );
});
