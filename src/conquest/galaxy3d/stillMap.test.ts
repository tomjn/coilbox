import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStillMap } from "./stillMap";

/** One draw: the target it went into, and what the camera could see. */
interface Draw {
  target: THREE.WebGLRenderTarget | null;
  seen: string[];
  background: unknown;
  autoClear: boolean;
  /** How each mark in the draw mixed with what was behind it. */
  blending: Record<string, THREE.Blending>;
}

class FakeRenderer {
  draws: Draw[] = [];
  copies: [THREE.Texture, THREE.Texture][] = [];
  autoClear = true;
  capabilities = { maxSamples: 4 };
  buffer = new THREE.Vector2(800, 600);
  samples = 8;
  target: THREE.WebGLRenderTarget | null = null;
  failing = false;
  getContext = () => ({ SAMPLES: 1, getParameter: () => this.samples });
  getDrawingBufferSize = (into: THREE.Vector2) => into.copy(this.buffer);
  getRenderTarget = () => this.target;
  setRenderTarget = (target: THREE.WebGLRenderTarget | null) => {
    this.target = target;
  };
  initialised: THREE.WebGLRenderTarget[] = [];
  initRenderTarget = (target: THREE.WebGLRenderTarget) => {
    this.initialised.push(target);
  };
  copyTextureToTexture = (from: THREE.Texture, to: THREE.Texture) => {
    this.copies.push([from, to]);
  };
  render = (scene: THREE.Scene, camera: THREE.Camera) => {
    if (this.failing) throw new Error("lost");
    const seen: string[] = [];
    const blending: Draw["blending"] = {};
    scene.traverseVisible((object) => {
      if (!object.name || !object.layers.test(camera.layers)) return;
      seen.push(object.name);
      const material = (object as THREE.Mesh).material;
      if (material) blending[object.name] = [material].flat()[0].blending;
    });
    this.draws.push({
      target: this.target,
      seen,
      background: scene.background,
      autoClear: this.autoClear,
      blending,
    });
  };
}

function setUp({ shadows = true }: { shadows?: boolean } = {}) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("navy");
  const add = (
    name: string,
    renderOrder: number,
    material: THREE.Material | THREE.Material[],
  ) => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    mesh.name = name;
    mesh.renderOrder = renderOrder;
    scene.add(mesh);
    return mesh;
  };
  const clear = (more: THREE.MeshBasicMaterialParameters = {}) =>
    new THREE.MeshBasicMaterial({ transparent: true, ...more });
  add("ground", 0, new THREE.MeshBasicMaterial());
  add("fills", -3, clear());
  add("badges", -2.34, [clear(), clear()]);
  add("borders", -2, clear());
  add("glow", 0, clear({ blending: THREE.AdditiveBlending }));
  add("check", 5, clear({ depthTest: false }));
  const particles = add("particles", 1, clear());
  const effects = [particles];
  if (shadows) effects.unshift(add("shadows", -2.36, clear()));
  const sun = new THREE.DirectionalLight();
  sun.name = "sun";
  scene.add(sun);

  const renderer = new FakeRenderer();
  const camera = new THREE.PerspectiveCamera();
  const disposables: { dispose(): void }[] = [];
  const still = createStillMap(
    scene,
    disposables,
    renderer as unknown as THREE.WebGLRenderer,
    () => effects,
  );
  return {
    ...{ scene, add, clear, effects, particles, renderer, camera },
    ...{ disposables, still },
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

afterEach(() => vi.restoreAllMocks());

describe("createStillMap", () => {
  it("holds everything under the particles in one picture, with no shadows", () => {
    const { still, renderer, camera } = setUp({ shadows: false });
    expect(still.take(camera)).toBe(true);
    still.draw(camera);
    expect(renderer.draws.map((d) => d.seen)).toEqual([
      ["ground", "fills", "badges", "borders", "glow", "sun"],
      ["check", "particles", "sun", "still-map"],
    ]);
    expect(renderer.draws[0].target).not.toBeNull();
    expect(renderer.draws[1].target).toBeNull();
    expect(renderer.copies).toHaveLength(0);
  });

  it("takes the marks over the shadows in black too, and draws none afresh", () => {
    const { still, renderer, camera } = setUp();
    expect(still.take(camera)).toBe(true);
    still.draw(camera);
    const [whole, under, black, live] = renderer.draws;
    const marks = ["badges", "borders", "glow", "sun"];
    expect(whole.seen).toEqual(["ground", "fills", ...marks]);
    expect(under.seen).toEqual(["ground", "fills", "sun"]);
    expect(black.seen).toEqual(marks);
    expect(live.seen).toEqual([
      ...["check", "particles", "shadows", "sun"],
      ...["still-map", "still-map-marks"],
    ]);
    // Over what is under them, with nothing cleared, and hiding it as before.
    expect(black.background).toBeNull();
    expect(black.autoClear).toBe(false);
    expect(black.target).toBe(under.target);
    expect(new Set(Object.values(black.blending))).toEqual(
      new Set([THREE.CustomBlending]),
    );
    expect(whole.blending.borders).toBe(THREE.NormalBlending);
    // The whole was kept before the second picture was drawn over it.
    expect(renderer.copies).toEqual([
      [whole.target?.texture, still.uniforms.uPicture.value],
    ]);
  });

  it("sets the marks' target up again for each picture, as a restore needs", () => {
    const { still, renderer, camera } = setUp();
    still.take(camera);
    still.take(camera);
    const [first, second] = renderer.initialised;
    expect(renderer.initialised).toHaveLength(2);
    expect(second).toBe(first);
  });

  it("draws the marks' picture between the shadows and the particles", () => {
    const { still, scene, camera, particles } = setUp();
    still.take(camera);
    const order = scene.getObjectByName("still-map-marks")?.renderOrder;
    expect(order).toBeGreaterThan(-2.36);
    expect(order).toBeLessThan(particles.renderOrder);
  });

  it("goes by the effects that show", () => {
    const { still, renderer, camera, particles } = setUp();
    particles.visible = false;
    still.take(camera);
    still.draw(camera);
    expect(renderer.draws.at(-1)?.seen).toEqual([
      ...["check", "shadows", "sun"],
      ...["still-map", "still-map-marks"],
    ]);
  });

  it("keeps everything on layer 0, and its copies off it", () => {
    const { still, scene, renderer, camera } = setUp();
    still.take(camera);
    renderer.draws.length = 0;
    renderer.render(scene, camera);
    expect(renderer.draws[0].seen).toEqual([
      ...["ground", "fills", "badges", "borders", "glow", "check"],
      ...["particles", "shadows", "sun"],
    ]);
  });

  it("puts the renderer, the scene, the camera and the materials back", () => {
    const { still, scene, renderer, camera } = setUp();
    const { background } = scene;
    const target = new THREE.WebGLRenderTarget();
    renderer.target = target;
    const borders = scene.getObjectByName("borders") as THREE.Mesh;
    const expectBack = () => {
      expect(scene.background).toBe(background);
      expect(renderer.autoClear).toBe(true);
      expect(renderer.target).toBe(target);
      expect(camera.layers.mask).toBe(1);
      expect(borders.material).toMatchObject({
        blending: THREE.NormalBlending,
        blendSrc: THREE.SrcAlphaFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      });
    };
    still.take(camera);
    expectBack();
    // The third draw is the one that changes the most.
    let draws = 0;
    const { render } = renderer;
    renderer.render = (...args) => {
      renderer.failing = ++draws === 3;
      render(...args);
    };
    expect(() => still.take(camera)).toThrow("lost");
    expectBack();
    expect(still.isHeld()).toBe(false);
  });

  it.each([
    [
      "an object partly under the effects and partly over",
      (clear: () => THREE.Material) => [new THREE.MeshBasicMaterial(), clear()],
    ],
    [
      "a mark that mixes in a way it cannot take apart",
      () =>
        new THREE.MeshBasicMaterial({
          transparent: true,
          blending: THREE.MultiplyBlending,
        }),
    ],
  ])("takes no picture of %s", (_, material) => {
    const { still, add, clear, renderer, camera } = setUp();
    add("scenery", 0, material(clear));
    expect(still.take(camera)).toBe(false);
    expect(still.isHeld()).toBe(false);
    expect(renderer.draws).toHaveLength(0);
  });

  it("draws an effect that came after the last picture over the next one", () => {
    const { still, add, clear, effects, renderer, camera } = setUp();
    still.take(camera);
    // Drawn after the mark at 0, which so stays in the picture.
    effects.push(add("chevron", 0.95, clear()));
    still.drop();
    renderer.draws.length = 0;
    still.take(camera);
    still.draw(camera);
    const live = renderer.draws.pop();
    expect(live?.seen).toContain("chevron");
    expect(live?.seen).not.toContain("glow");
    expect(renderer.draws[0].seen).toContain("glow");
    for (const draw of renderer.draws)
      expect(draw.seen).not.toContain("chevron");
  });

  it("holds its picture until it is dropped", () => {
    const { still, camera } = setUp();
    expect(still.isHeld()).toBe(false);
    still.take(camera);
    expect(still.isHeld()).toBe(true);
    const { uPicture, uPictureDepth } = still.uniforms;
    expect(uPicture.value).toBeInstanceOf(THREE.Texture);
    expect(uPictureDepth.value).toBeInstanceOf(THREE.DepthTexture);
    still.drop();
    expect(still.isHeld()).toBe(false);
    expect(uPicture.value).toBeNull();
    expect(uPictureDepth.value).toBeNull();
  });

  it("uses one target again, until the canvas changes size", () => {
    const { still, renderer, camera } = setUp({ shadows: false });
    still.take(camera);
    still.drop();
    still.take(camera);
    const [first, second] = renderer.draws.map((d) => d.target);
    expect(second).toBe(first);
    // No more samples than the card can give a target.
    expect(first).toMatchObject({ width: 800, height: 600, samples: 4 });

    const gone = vi.fn();
    first?.addEventListener("dispose", gone);
    renderer.buffer.set(400, 300);
    expect(still.isHeld()).toBe(false);
    still.take(camera);
    expect(gone).toHaveBeenCalledTimes(1);
    expect(renderer.draws[2].target).toMatchObject({ width: 400, height: 300 });
  });

  it("frees its targets, their depth and its copies with the view", () => {
    const { still, scene, renderer, camera, dispose } = setUp();
    still.take(camera);
    const gone = vi.fn();
    const target = renderer.draws[0].target;
    const held = [target, target?.depthTexture];
    const copies = ["still-map", "still-map-marks"].map(
      (name) => scene.getObjectByName(name) as THREE.Mesh,
    );
    for (const one of [
      ...held,
      ...copies.map((c) => c.material as THREE.Material),
    ])
      (one as THREE.EventDispatcher<{ dispose: object }>).addEventListener(
        "dispose",
        gone,
      );
    const targets = vi.spyOn(THREE.WebGLRenderTarget.prototype, "dispose");
    dispose();
    expect(gone).toHaveBeenCalledTimes(4);
    // The one it draws into and the copy of the whole.
    expect(targets).toHaveBeenCalledTimes(2);
    for (const c of copies) expect(c.parent).toBeNull();
    expect(still.isHeld()).toBe(false);
  });
});
