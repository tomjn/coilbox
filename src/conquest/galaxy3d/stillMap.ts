import * as THREE from "three";

/**
 * A picture of the map without its effects, so that a frame in which only the
 * effects move does not draw the ground, the forest and the towns again.
 *
 * Such a frame copies the picture to the canvas, colour and depth, and draws
 * the effects over it. An effect that has something else drawn over it, as the
 * cloud shadows have the borders and the badges, needs two pictures: one of the
 * whole, and one with those marks in black. The frame is then the second with
 * the shadows over it, plus what the marks added to the first. The marks could
 * be drawn afresh, but the picture has one depth a pixel, so where a tree
 * stands before a border the edge would be jagged.
 *
 * The parts are told apart by layer. Every object stays on layer 0 too, which
 * is what picking, the labels and an ordinary draw go by.
 */

/** The layer of what is drawn before the first effect. */
const UNDER_LAYER = 1;
/** The layer of the marks, drawn after the first effect and before the next. */
const MARKS_LAYER = 2;
/** The layer of the effects and what is drawn over them all. */
const LIVE_LAYER = 3;
const LAYERS = [UNDER_LAYER, MARKS_LAYER, LIVE_LAYER];

const COPY_VERTEX = /* glsl */ `
void main() {
  // One triangle that covers the screen.
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** The bytes go to the canvas as they are, with no change of colour space. */
const UNDER_FRAGMENT = /* glsl */ `
precision highp sampler2D;
uniform sampler2D uUnder;
uniform sampler2D uPictureDepth;
out vec4 outColor;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  outColor = texelFetch(uUnder, at, 0);
  gl_FragDepth = texelFetch(uPictureDepth, at, 0).r;
}
`;

/** What the marks add to what is under them. */
const MARKS_FRAGMENT = /* glsl */ `
uniform sampler2D uPicture;
uniform sampler2D uUnder;
out vec4 outColor;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  outColor = texelFetch(uPicture, at, 0) - texelFetch(uUnder, at, 0);
  if (outColor == vec4(0.0)) discard;
}
`;

export interface StillMap {
  /**
   * The picture's colour and depth, for an effect that reads what is behind it.
   * Both are null while there is no picture. The colour is as the canvas holds
   * it, in sRGB and multiplied by its alpha. Read them with `texelFetch` at
   * `gl_FragCoord`. The two objects stay the same for the view's life.
   */
  readonly uniforms: {
    readonly uPicture: THREE.IUniform<THREE.Texture | null>;
    readonly uPictureDepth: THREE.IUniform<THREE.Texture | null>;
  };
  /** Whether there is a picture, of the canvas's present size. */
  isHeld: () => boolean;
  /**
   * Take the picture as `camera` sees it. False if this scene cannot be split
   * into what is behind the effects and what is not, and then there is none.
   */
  take: (camera: THREE.Camera) => boolean;
  /** Draw the picture to the canvas, with the effects over it. */
  draw: (camera: THREE.Camera) => void;
  /** Forget the picture, because something other than an effect changed. */
  drop: () => void;
}

const materialsOf = (object: THREE.Object3D): THREE.Material[] =>
  [(object as THREE.Mesh).material ?? []].flat();

/** three.js draws everything else first, whatever its `renderOrder`. */
const isSeeThrough = (material: THREE.Material) =>
  material.transparent &&
  !((material as THREE.MeshPhysicalMaterial).transmission > 0);

/** Whether {@link blacken} knows how the material mixes with what is behind. */
const canBlacken = ({ blending }: THREE.Material) =>
  blending === THREE.NormalBlending || blending === THREE.AdditiveBlending;

/**
 * Make a material hide as much of what is behind it as it did, and add no
 * colour. Answers how to undo it. The shader stays the same.
 */
function blacken(material: THREE.Material): () => void {
  const { blending, blendSrc, blendDst } = material;
  material.blendSrc = THREE.ZeroFactor;
  material.blendDst =
    blending === THREE.AdditiveBlending
      ? THREE.OneFactor
      : THREE.OneMinusSrcAlphaFactor;
  material.blending = THREE.CustomBlending;
  return () => {
    Object.assign(material, { blending, blendSrc, blendDst });
  };
}

/** What a scene was sorted into. */
interface Sorted {
  /** The materials of the marks. */
  marks: Set<THREE.Material>;
  /** The `renderOrder` of the first effect. */
  first: number;
}

/**
 * Put everything `scene` shows on its layer, by where it is drawn among the
 * `effects`. Undefined if something fits none.
 */
function sortIntoLayers(
  scene: THREE.Scene,
  effects: readonly THREE.Object3D[],
): Sorted | undefined {
  const orders = effects.filter((e) => e.visible).map((e) => e.renderOrder);
  const first = Math.min(...orders);
  const second = Math.min(...orders.filter((order) => order > first));
  const marks = new Set<THREE.Material>();
  let fits = true;
  /** Undefined for a material no layer can hold. */
  const layerOf = (object: THREE.Object3D, material: THREE.Material) => {
    if (effects.includes(object)) return LIVE_LAYER;
    if (!isSeeThrough(material) || object.renderOrder < first)
      return UNDER_LAYER;
    if (object.renderOrder >= second) return LIVE_LAYER;
    // A glyph over the last effect that nothing on the map can hide.
    if (second === Number.POSITIVE_INFINITY && !material.depthTest)
      return LIVE_LAYER;
    return canBlacken(material) ? MARKS_LAYER : undefined;
  };
  scene.traverseVisible((object) => {
    for (const layer of LAYERS) object.layers.disable(layer);
    const materials = materialsOf(object);
    // Every draw needs the lights. A group has nothing to draw.
    const layers = materials.length
      ? new Set(materials.map((m) => layerOf(object, m)))
      : LAYERS;
    for (const layer of layers) {
      if (layer === undefined) fits = false;
      else object.layers.enable(layer);
    }
    if (materials.length === 0) return;
    // One object is drawn whole, so it cannot be on two layers.
    if (new Set(layers).size > 1) fits = false;
    if (object.layers.isEnabled(MARKS_LAYER))
      for (const material of materials) marks.add(material);
  });
  return fits ? { marks, first } : undefined;
}

/**
 * `effects` answers the objects that move by themselves, each see-through. It is
 * asked for each picture, because some are made as the map changes. One that is
 * hidden when the picture is taken has to stay hidden until the next is.
 */
export function createStillMap(
  scene: THREE.Scene,
  disposables: { dispose(): void }[],
  renderer: THREE.WebGLRenderer,
  effects: () => readonly THREE.Object3D[],
): StillMap {
  const uniforms: StillMap["uniforms"] = {
    uPicture: { value: null },
    uPictureDepth: { value: null },
  };
  // The picture with the marks in black, or the picture itself with no marks.
  const uUnder: THREE.IUniform<THREE.Texture | null> = { value: null };
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
  );
  // Both copies are in the scene, and so in the same draw as the effects.
  const copy = (name: string, material: THREE.ShaderMaterial) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.raycast = () => {};
    // Not on layer 0, so an ordinary draw leaves it out.
    mesh.layers.set(LIVE_LAYER);
    mesh.visible = false;
    scene.add(mesh);
    disposables.push(material);
    return mesh;
  };
  // Solid, so it comes before the effects.
  const underCopy = copy(
    "still-map",
    new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: COPY_VERTEX,
      fragmentShader: UNDER_FRAGMENT,
      uniforms: { uUnder, uPictureDepth: uniforms.uPictureDepth },
      blending: THREE.NoBlending,
      // WebGL writes no depth with the depth test off.
      depthFunc: THREE.AlwaysDepth,
    }),
  );
  underCopy.renderOrder = Number.NEGATIVE_INFINITY;
  const marksCopy = copy(
    "still-map-marks",
    new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: COPY_VERTEX,
      fragmentShader: MARKS_FRAGMENT,
      uniforms: { uUnder, uPicture: uniforms.uPicture },
      transparent: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      depthTest: false,
      depthWrite: false,
    }),
  );

  // Made with the first picture and kept until the canvas changes size, so
  // the camera coming to rest does not make another.
  let target: THREE.WebGLRenderTarget | undefined;
  // The picture of the whole, while `target` holds the one with black marks.
  let whole: THREE.WebGLRenderTarget | undefined;
  const size = new THREE.Vector2();
  const fits = () => {
    renderer.getDrawingBufferSize(size);
    return target?.width === size.x && target.height === size.y;
  };
  const drop = () => {
    uniforms.uPicture.value = null;
    uniforms.uPictureDepth.value = null;
    uUnder.value = null;
    underCopy.visible = false;
    marksCopy.visible = false;
  };
  const release = () => {
    drop();
    target?.depthTexture?.dispose();
    target?.dispose();
    target = undefined;
    whole?.dispose();
    whole = undefined;
  };
  const makeTarget = (options: THREE.RenderTargetOptions) => {
    const made = new THREE.WebGLRenderTarget(size.x, size.y, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      ...options,
    });
    // Drawn as the canvas is, in sRGB and with the same shaders. See
    // `drawPicture` in GalaxyView.tsx.
    Object.assign(made, { isXRRenderTarget: true });
    made.texture.colorSpace = THREE.SRGBColorSpace;
    made.texture.internalFormat = "RGBA8";
    return made;
  };
  /** As many samples as the canvas has, so the edges are as smooth. */
  const canvasSamples = () => {
    const gl = renderer.getContext();
    // This asks about whatever is bound.
    renderer.setRenderTarget(null);
    return Math.min(
      gl.getParameter(gl.SAMPLES),
      renderer.capabilities.maxSamples,
    );
  };
  const drawLayers = (camera: THREE.Camera, ...layers: number[]) => {
    const before = camera.layers.mask;
    camera.layers.disableAll();
    for (const layer of layers) camera.layers.enable(layer);
    try {
      renderer.render(scene, camera);
    } finally {
      camera.layers.mask = before;
    }
  };
  /** Draw the marks in black over what the target holds. */
  const drawBlackMarks = (
    camera: THREE.Camera,
    marks: Iterable<THREE.Material>,
  ) => {
    const { background } = scene;
    const { autoClear } = renderer;
    const undo = [...marks].map(blacken);
    // three.js clears for a background whatever `autoClear` says.
    scene.background = null;
    renderer.autoClear = false;
    try {
      drawLayers(camera, MARKS_LAYER);
    } finally {
      scene.background = background;
      renderer.autoClear = autoClear;
      for (const put of undo) put();
    }
  };

  disposables.push(geometry, {
    dispose: () => {
      release();
      underCopy.removeFromParent();
      marksCopy.removeFromParent();
    },
  });

  return {
    uniforms,
    isHeld: () => uniforms.uPicture.value !== null && fits(),
    take: (camera) => {
      drop();
      const sorted = sortIntoLayers(scene, effects());
      if (!sorted) return false;
      const { marks, first } = sorted;
      const before = renderer.getRenderTarget();
      if (!fits()) release();
      target ??= makeTarget({
        samples: canvasSamples(),
        depthTexture: new THREE.DepthTexture(size.x, size.y),
      });
      try {
        renderer.setRenderTarget(target);
        drawLayers(camera, UNDER_LAYER, MARKS_LAYER);
        if (marks.size > 0) {
          whole ??= makeTarget({ depthBuffer: false });
          // Every time, because a restored context has forgotten it. It costs
          // nothing while three still knows the target.
          renderer.initRenderTarget(whole);
          renderer.copyTextureToTexture(target.texture, whole.texture);
          renderer.setRenderTarget(target);
          drawLayers(camera, UNDER_LAYER);
          drawBlackMarks(camera, marks);
        }
      } finally {
        renderer.setRenderTarget(before);
      }
      uUnder.value = target.texture;
      uniforms.uPicture.value =
        marks.size > 0 && whole ? whole.texture : target.texture;
      uniforms.uPictureDepth.value = target.depthTexture;
      underCopy.visible = true;
      marksCopy.visible = marks.size > 0;
      // Right over the first effect, and under anything else drawn live.
      marksCopy.renderOrder = first + 1e-6;
      return true;
    },
    draw: (camera) => drawLayers(camera, LIVE_LAYER),
    drop,
  };
}
