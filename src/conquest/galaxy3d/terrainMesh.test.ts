import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type PlanetId, planetOf } from "../planets";
import type { GroundShading } from "./groundShader";
import { apronPicture, apronPixels, commonEdgeColor } from "./handmadeEdge";
import { createTerrainSurface, type HeightGrid } from "./terrain";
import {
  BAKE_TILE,
  forgetKeptBake,
  hasKeptBake,
  MARGIN_BAKE_SIZE,
  SHEET_BAKE_SIZE,
} from "./terrainBake";
import {
  type BiomePixels,
  buildTerrainMesh,
  outerRingColor,
  type TerrainExtension,
  type TerrainSheet,
} from "./terrainMesh";
import { TERRAIN_NOISE } from "./terrainShader";

/** A 64 by 64 picture, green land on the left half and blue sea on the right. */
function halves(): { data: Uint8ClampedArray; width: number; height: number } {
  const width = 64;
  const height = 64;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      data.set(
        x < 32 ? [100, 160, 80, 255] : [24, 58, 96, 255],
        (y * width + x) * 4,
      );
    }
  }
  return { data, width, height };
}

describe("outerRingColor", () => {
  it("averages only the outermost pixels", () => {
    // 4 by 3: the ring one colour, the middle another.
    const width = 4;
    const height = 3;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const ring = x === 0 || y === 0 || x === width - 1 || y === height - 1;
        data.set(
          ring ? [24, 58, 96, 255] : [200, 200, 0, 255],
          (y * width + x) * 4,
        );
      }
    }
    expect(outerRingColor({ data, width, height })).toEqual([24, 58, 96]);
  });
});

describe("the sheet's shader", () => {
  const grid: HeightGrid = {
    data: new Float32Array([0, 0.5, 0.5, 1]),
    width: 2,
    height: 2,
  };
  const build = (
    color: Parameters<typeof buildTerrainMesh>[3],
    heights?: HeightGrid,
    detail?: boolean,
  ) => {
    const surface = createTerrainSurface(
      { width: 64, height: 64 },
      100,
      heights,
    );
    const disposables: { dispose(): void }[] = [];
    const mesh = buildTerrainMesh(
      new THREE.Scene(),
      disposables,
      surface,
      color,
      { current: null },
      heights,
      detail,
      undefined,
      undefined,
      // Detail reads the generator's weights, so a generated map brings them.
      {
        a: new Uint8Array(64 * 64 * 4),
        b: new Uint8Array(64 * 64 * 4),
        width: 64,
        height: 64,
        planet: "temperate",
      },
    );
    for (const d of disposables) d.dispose();
    return mesh.mesh.material as THREE.MeshBasicMaterial;
  };

  it("lights the slopes and reads the baked detail on a generated map", () => {
    expect(build(halves(), grid).customProgramCacheKey()).toBe(
      "terrain:1:1:read:glint",
    );
  });

  it("drops the detail when asked, as performance mode does", () => {
    expect(build(halves(), grid, false).customProgramCacheKey()).toBe(
      "terrain:1:0",
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("leaves a hand-made picture without procedural detail", () => {
    // A bitmap stands in for a painted picture, which never arrives as pixels.
    // The apron reads it back through a canvas, which this test has none of.
    vi.stubGlobal("document", {
      createElement: () => ({
        getContext: () => ({
          drawImage: () => {},
          getImageData: () => ({
            data: new Uint8ClampedArray(16),
            width: 2,
            height: 2,
          }),
        }),
      }),
    });
    const painted = { width: 2, height: 2 } as unknown as ImageBitmap;
    expect(build(painted, grid).customProgramCacheKey()).toBe("terrain:1:0");
  });

  it("has no relief or detail on a flat sheet", () => {
    // Detail tells sea from land by the height, so with none it stays off
    // rather than reading the whole map as sea.
    expect(build(halves()).customProgramCacheKey()).toBe("terrain:0:0");
  });

  it("finds the places it patches in three.js's own shader", () => {
    // A three.js upgrade that renamed these would silently drop the detail.
    const mat = build(halves(), grid);
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.basic.vertexShader,
      fragmentShader: THREE.ShaderLib.basic.fragmentShader,
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    expect(shader.vertexShader).toContain("vTerrainPos = (modelMatrix");
    expect(shader.fragmentShader).toContain("texture2D(uTerrainNormals");
    expect(Object.keys(shader.uniforms)).toContain("uTerrainNormals");
  });
});

describe("the sheet's biome weights", () => {
  const grid: HeightGrid = {
    data: new Float32Array([0, 0.5, 0.5, 1]),
    width: 2,
    height: 2,
  };
  const weights = (planet: PlanetId, size = 64): BiomePixels => ({
    a: new Uint8Array(size * size * 4).fill(10),
    b: new Uint8Array(size * size * 4).fill(20),
    width: size,
    height: size,
    planet,
  });
  /** The uniforms the material hands to a compiling shader. */
  const uniformsOf = (
    material: THREE.Material,
  ): Record<string, { value: unknown }> => {
    const shader = {
      uniforms: {},
      vertexShader: "#include <project_vertex>",
      fragmentShader: "#include <color_fragment>",
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    return shader.uniforms as Record<string, { value: unknown }>;
  };
  const build = (
    biomes: BiomePixels | undefined,
    detail = true,
    extension?: TerrainExtension,
  ) => {
    const surface = createTerrainSurface({ width: 64, height: 64 }, 100, grid);
    const disposables: { dispose(): void }[] = [];
    const sheet = buildTerrainMesh(
      new THREE.Scene(),
      disposables,
      surface,
      halves(),
      { current: null },
      grid,
      detail,
      extension,
      undefined,
      biomes,
    );
    for (const d of disposables) d.dispose();
    // The weights are read by the material that bakes the detail.
    return uniformsOf(
      sheet.bake?.material ?? (sheet.mesh.material as THREE.Material),
    );
  };

  it("binds the weights when detail is on and not when it is off", () => {
    const on = build(weights("temperate"));
    expect(on.uBiomeA.value).toBeInstanceOf(THREE.DataTexture);
    expect(on.uBiomeB.value).toBeInstanceOf(THREE.DataTexture);
    expect(on.uTerrainDetail.value).toBe(1);
    const a = on.uBiomeA.value as THREE.DataTexture;
    expect(a.colorSpace).toBe(THREE.NoColorSpace);
    expect(a.flipY).toBe(false);
    expect(a.minFilter).toBe(THREE.LinearMipmapLinearFilter);
    const off = build(weights("temperate"), false);
    expect(off.uTerrainDetail.value).toBe(0);
    // Only the one texel placeholder is bound, never the weights.
    expect((off.uBiomeA.value as THREE.DataTexture).image.width).toBe(1);
    expect((off.uBiomeB.value as THREE.DataTexture).image.width).toBe(1);
  });

  it("widens the weights exactly as the picture is widened", () => {
    const on = build(weights("temperate"));
    const a = on.uBiomeA.value as THREE.DataTexture;
    const b = on.uBiomeB.value as THREE.DataTexture;
    const apron = apronPicture(halves(), 2, 2, apronPixels(grid));
    expect(a.image.width).toBe(apron.width);
    expect(a.image.height).toBe(apron.height);
    expect(b.image.width).toBe(apron.width);
    expect(b.image.height).toBe(apron.height);
  });

  it("uploads the extension's weights when it draws the extension", () => {
    const across = 8;
    const extension: TerrainExtension = {
      margin: 2,
      heights: {
        data: new Float32Array(across * across).fill(0.2),
        width: across,
        height: across,
      },
      image: {
        data: new Uint8ClampedArray(across * across * 4).fill(60),
        width: across,
        height: across,
      },
      biomes: weights("temperate", across),
    };
    const on = build(weights("temperate"), true, extension);
    expect((on.uBiomeA.value as THREE.DataTexture).image.width).toBe(across);
  });

  it("gives each slot its pattern's index, and -1 to a slot with none", () => {
    const u = build(weights("moon"));
    // Moon: regolith, regolith, rock, then five unused slots.
    expect(u.uBiomePattern.value).toEqual([6, 6, 7, -1, -1, -1, -1, -1]);
  });

  it("gives a sea that is not liquid a pattern, and a liquid one none", () => {
    // Dust for the dry basin and regolith for the maria, as their land has.
    expect(build(weights("red")).uSeaPattern.value).toBe(5);
    expect(build(weights("moon")).uSeaPattern.value).toBe(6);
    expect(build(weights("volcanic")).uSeaPattern.value).toBe(20);
    expect(build(weights("ice")).uSeaPattern.value).toBe(21);
    expect(build(weights("temperate")).uSeaPattern.value).toBe(-1);
    expect(build(weights("acid")).uSeaPattern.value).toBe(-1);
  });

  it("turns water effects off on a sea that is not liquid", () => {
    expect(build(weights("moon")).uSeaLiquid.value).toBe(0);
    expect(build(weights("acid")).uSeaLiquid.value).toBe(1);
    expect(build(weights("temperate")).uSeaLiquid.value).toBe(1);
    expect(build(weights("volcanic")).uSeaLiquid.value).toBe(0);
  });

  it("passes the planet's steep and clearing colours in linear", () => {
    const u = build(weights("temperate"));
    const [dark] = u.uBiomeSteep.value as THREE.Color[];
    const expected = new THREE.Color().setRGB(
      122 / 255,
      106 / 255,
      90 / 255,
      THREE.SRGBColorSpace,
    );
    expect(dark.equals(expected)).toBe(true);
    expect((u.uBiomeClearing.value as THREE.Color).g).toBeCloseTo(
      new THREE.Color().setRGB(0, 122 / 255, 0, THREE.SRGBColorSpace).g,
    );
  });

  it("gives a hand-made map no detail", () => {
    const surface = createTerrainSurface({ width: 64, height: 64 }, 100, grid);
    vi.stubGlobal("document", {
      createElement: () => ({
        getContext: () => ({
          drawImage: () => {},
          getImageData: () => ({
            data: new Uint8ClampedArray(16),
            width: 2,
            height: 2,
          }),
        }),
      }),
    });
    const painted = { width: 2, height: 2 } as unknown as ImageBitmap;
    const mesh = buildTerrainMesh(
      new THREE.Scene(),
      [],
      surface,
      painted,
      { current: null },
      grid,
    );
    vi.unstubAllGlobals();
    expect(
      uniformsOf(mesh.mesh.material as THREE.Material).uTerrainDetail.value,
    ).toBe(0);
    // No weights passed to a generated-looking picture either.
    expect(build(undefined).uTerrainDetail.value).toBe(0);
  });
});

describe("a generated map with land past its edge", () => {
  // A 4 by 4 map, rising west to east, inside a picture with 2 pixels round it.
  const margin = 2;
  const across = 8;
  const mapGrid: HeightGrid = {
    data: Float32Array.from({ length: 16 }, (_, i) => ((i % 4) + 1) / 10),
    width: 4,
    height: 4,
  };
  const extension: TerrainExtension = {
    margin,
    heights: {
      data: Float32Array.from({ length: across * across }, (_, i) => {
        const x = (i % across) - margin;
        return Math.max(0, (x + 1) / 10);
      }),
      width: across,
      height: across,
    },
    image: {
      data: new Uint8ClampedArray(across * across * 4).fill(60),
      width: across,
      height: across,
    },
  };
  const surface = createTerrainSurface(
    { width: 90, height: 90, heightScale: 30 },
    90,
    mapGrid,
  );
  const scene = new THREE.Scene();
  const disposables: { dispose(): void }[] = [];
  const sheet = buildTerrainMesh(
    scene,
    disposables,
    surface,
    halves(),
    { current: null },
    mapGrid,
    true,
    extension,
  );
  for (const d of disposables) d.dispose();
  const ring = scene.getObjectByName("terrain-margin") as THREE.Mesh;

  it("draws the land past the edge as a ring in the sheet's own material", () => {
    expect(ring).toBeInstanceOf(THREE.Mesh);
    expect(ring.material).toBe(sheet.mesh.material);
  });

  it("depth tests the ring like the sheet, since it never lies under it", () => {
    const mat = ring.material as THREE.Material;
    expect(mat.depthTest).toBe(true);
    expect(mat.depthWrite).toBe(true);
  });

  it("leaves picking to the sheet", () => {
    const hits: THREE.Intersection[] = [];
    ring.raycast(new THREE.Raycaster(), hits);
    expect(hits).toHaveLength(0);
  });

  it("moves the sheet's picture coordinates into the middle of the wider picture", () => {
    const uv = sheet.mesh.geometry.getAttribute("uv") as THREE.BufferAttribute;
    expect(uv.getX(0)).toBeCloseTo(margin / across);
    expect(uv.getY(0)).toBeCloseTo(margin / across);
    expect(uv.getX(uv.count - 1)).toBeCloseTo((margin + 4) / across);
  });

  it("hazes into the background by the time the land beyond ends", () => {
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.basic.vertexShader,
      fragmentShader: THREE.ShaderLib.basic.fragmentShader,
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    (sheet.mesh.material as THREE.Material).onBeforeCompile(
      shader,
      {} as THREE.WebGLRenderer,
    );
    const u = shader.uniforms as Record<string, { value: unknown }>;
    // Three map pixels span the 90 unit sheet, so two reach 60: two thirds.
    expect(u.uTerrainHaze.value).toBeCloseTo(60 / 90);
    expect((u.uTerrainFrame.value as THREE.Vector4).toArray()).toEqual([
      45, 45, 90, 90,
    ]);
    expect(u.uTerrainFar.value).toBe(scene.background);
  });

  it("sets the background to the colour the land beyond hazes to", () => {
    const expected = new THREE.Color().setRGB(
      60 / 255,
      60 / 255,
      60 / 255,
      THREE.SRGBColorSpace,
    );
    expect((scene.background as THREE.Color).equals(expected)).toBe(true);
  });
});

describe("a map with nothing past its edge", () => {
  // A 64 by 64 map raised along its west edge, as a mountain on the frame.
  const mapGrid: HeightGrid = {
    data: Float32Array.from({ length: 64 * 64 }, (_, i) =>
      i % 64 === 0 ? 0.8 : 0.1,
    ),
    width: 64,
    height: 64,
  };
  const surface = createTerrainSurface(
    { width: 90, height: 90, heightScale: 30 },
    90,
    mapGrid,
  );
  const scene = new THREE.Scene();
  const sheet = buildTerrainMesh(
    scene,
    [],
    surface,
    halves(),
    { current: null },
    mapGrid,
  );
  const ring = scene.getObjectByName("terrain-margin") as THREE.Mesh;
  const positions = () =>
    ring.geometry.getAttribute("position") as THREE.BufferAttribute;

  it("draws a short apron round it in the sheet's own material", () => {
    expect(ring).toBeInstanceOf(THREE.Mesh);
    expect(ring.material).toBe(sheet.mesh.material);
  });

  it("carries a raised edge on with no gap, then eases it down", () => {
    const p = positions();
    const west = -surface.worldWidth / 2;
    let atEdge = 0;
    let outermost = Number.POSITIVE_INFINITY;
    let outerY = 0;
    for (let i = 0; i < p.count; i++) {
      if (Math.abs(p.getZ(i)) > 1) continue;
      if (Math.abs(p.getX(i) - west) < 1e-6) atEdge = p.getY(i);
      if (p.getX(i) < outermost) {
        outermost = p.getX(i);
        outerY = p.getY(i);
      }
    }
    expect(atEdge).toBeCloseTo(surface.groundHeightAtWorld(west, 0));
    // The lowest ground on the frame, here 0.1 of the 30 unit height scale.
    expect(outerY).toBeCloseTo(0.1 * 30 * surface.scale);
    expect(outerY).toBeLessThan(atEdge);
  });

  it("hazes to the commonest colour on the picture's edge", () => {
    const [r, g, b] = commonEdgeColor(halves());
    const expected = new THREE.Color().setRGB(
      r / 255,
      g / 255,
      b / 255,
      THREE.SRGBColorSpace,
    );
    expect((scene.background as THREE.Color).equals(expected)).toBe(true);
  });

  it("puts the sheet's picture in the middle of the widened one", () => {
    const uv = sheet.mesh.geometry.getAttribute("uv") as THREE.BufferAttribute;
    const margin = Math.ceil(0.08 * 64);
    const across = 64 + 2 * margin;
    expect(uv.getX(0)).toBeCloseTo(margin / across);
    expect(uv.getX(uv.count - 1)).toBeCloseTo((margin + 64) / across);
  });

  it("gives a flat map an apron too, lying flat beside the sheet", () => {
    const flat = createTerrainSurface({ width: 90, height: 60 }, 90);
    const plain = new THREE.Scene();
    buildTerrainMesh(plain, [], flat, halves(), { current: null });
    const flatRing = plain.getObjectByName("terrain-margin") as THREE.Mesh;
    const p = flatRing.geometry.getAttribute("position");
    for (let i = 0; i < p.count; i++) expect(p.getY(i)).toBe(0);
  });
});

describe("the baked ground detail", () => {
  const across = 8;
  const weights = (planet: PlanetId, size: number): BiomePixels => ({
    a: new Uint8Array(size * size * 4).fill(10),
    b: new Uint8Array(size * size * 4).fill(20),
    width: size,
    height: size,
    planet,
  });
  const mapGrid: HeightGrid = {
    data: new Float32Array(16).fill(0.3),
    width: 4,
    height: 4,
  };
  const build = (
    planet: PlanetId = "temperate",
    detail = true,
    globe?: Parameters<typeof buildTerrainMesh>[11],
    keep?: readonly unknown[],
    ground?: GroundShading,
  ) => {
    const extension: TerrainExtension = {
      margin: 2,
      heights: {
        data: new Float32Array(across * across).fill(0.3),
        width: across,
        height: across,
      },
      image: {
        data: new Uint8ClampedArray(across * across * 4).fill(60),
        width: across,
        height: across,
      },
      biomes: weights(planet, across),
    };
    const scene = new THREE.Scene();
    const disposables: { dispose(): void }[] = [];
    const surface = createTerrainSurface(
      { width: 90, height: 90, heightScale: 30 },
      90,
      mapGrid,
    );
    const sheet = buildTerrainMesh(
      scene,
      disposables,
      surface,
      halves(),
      { current: null },
      mapGrid,
      detail,
      extension,
      ground,
      weights(planet, 64),
      undefined,
      globe,
      keep,
    );
    const ring = scene.getObjectByName("terrain-margin") as THREE.Mesh;
    return { sheet, ring, disposables };
  };
  /** A material's fragment shader as it compiles, less the noise library. */
  const fragmentOf = (material: THREE.Material) => {
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.basic.vertexShader,
      fragmentShader: THREE.ShaderLib.basic.fragmentShader,
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    return {
      code: shader.fragmentShader.replace(TERRAIN_NOISE, ""),
      uniforms: shader.uniforms as Record<string, { value: unknown }>,
      vertex: shader.vertexShader,
    };
  };
  const calls = (code: string, fn: string) => code.split(`${fn}(`).length - 1;
  /** A renderer that records what the bake draws. */
  const fakeRenderer = (maxTextureSize = 16384) => {
    const drawn: { target: THREE.WebGLRenderTarget; mipmaps: boolean }[] = [];
    let current: THREE.WebGLRenderTarget | null = null;
    const renderer = {
      capabilities: { maxTextureSize, getMaxAnisotropy: () => 8 },
      getContext: () => ({ isContextLost: () => false }),
      initRenderTarget: vi.fn(),
      getRenderTarget: () => current,
      setRenderTarget: (t: THREE.WebGLRenderTarget | null) => {
        current = t;
      },
      render: () => {
        if (current) {
          drawn.push({
            target: current,
            mipmaps: current.texture.generateMipmaps,
          });
        }
      },
    };
    return { renderer: renderer as unknown as THREE.WebGLRenderer, drawn };
  };

  it("draws the sheet with no ground pattern noise once baked", () => {
    const { sheet } = build();
    const { code } = fragmentOf(sheet.mesh.material as THREE.Material);
    for (const fn of ["tPlates", "tCell", "tSimplex3"]) {
      expect(calls(code, fn)).toBe(0);
    }
    // Only the glint on the sea, which moves with the camera.
    expect(calls(code, "tField")).toBe(1);
    expect(code).toContain("texture2D(uBakedLook");
  });

  it("works out no noise at all on a planet whose sea is not liquid", () => {
    const { sheet } = build("moon");
    const { code } = fragmentOf(sheet.mesh.material as THREE.Material);
    expect(calls(code, "tField")).toBe(0);
    expect(calls(code, "tSimplex")).toBe(0);
  });

  it("bakes the detail with the full shader, without roads, haze or glint", () => {
    const { sheet } = build();
    const material = sheet.bake?.material as THREE.Material;
    const { code, vertex } = fragmentOf(material);
    expect(calls(code, "tPlates")).toBeGreaterThan(0);
    expect(code).not.toContain("uRoadDistance");
    expect(code).not.toContain("if (terrainPast > 0.0)");
    expect(code).toContain("diffuseColor.a = sheen;");
    expect(vertex).toContain("gl_Position = vec4((uv - uBakeRect.xy)");
    expect(material.blending).toBe(THREE.NoBlending);
  });

  it("gives the land past the edge its own picture", () => {
    const { sheet, ring } = build();
    expect(ring.material).not.toBe(sheet.mesh.material);
    const own = fragmentOf(sheet.mesh.material as THREE.Material).uniforms;
    const past = fragmentOf(ring.material as THREE.Material).uniforms;
    expect(own.uBakedLook.value).not.toBe(past.uBakedLook.value);
    expect(own.uBakeReady).toBe(past.uBakeReady);
    // The weights are left to the bake.
    expect((own.uBiomeA.value as THREE.DataTexture).image.width).toBe(1);
  });

  describe("on a view that can bend", () => {
    const view = (radius: number) => ({
      radius: { value: radius },
      eye: { value: new THREE.Vector3(1, 2, 3) },
    });

    it("gives a flat map's sheet and the land past its edge radius 0", () => {
      const globe = view(0);
      const { sheet, ring } = build("temperate", true, globe);
      for (const material of [sheet.mesh.material, ring.material]) {
        const { uniforms, vertex } = fragmentOf(material as THREE.Material);
        expect(uniforms.uGlobeRadius).toBe(globe.radius);
        expect(uniforms.uGlobeRadius.value).toBe(0);
        expect(vertex).toContain("globeBend(mvPosition.xyz)");
      }
      expect(sheet.mesh.frustumCulled).toBe(true);
      expect(ring.frustumCulled).toBe(true);
    });

    it("bends the sheet and the land past it on a globe, and not the bake", () => {
      const globe = view(70);
      const { sheet, ring } = build("temperate", true, globe);
      for (const material of [sheet.mesh.material, ring.material]) {
        const { uniforms } = fragmentOf(material as THREE.Material);
        expect(uniforms.uGlobeRadius.value).toBe(70);
      }
      const { vertex } = fragmentOf(sheet.bake?.material as THREE.Material);
      expect(vertex).not.toContain("globeBend");
      expect(sheet.mesh.frustumCulled).toBe(false);
      expect(ring.frustumCulled).toBe(false);
    });

    it("bends a sheet drawn without the bake", () => {
      const globe = view(70);
      const { sheet } = build("temperate", false, globe);
      const { uniforms } = fragmentOf(sheet.mesh.material as THREE.Material);
      expect(uniforms.uGlobeRadius.value).toBe(70);
      const { vertex } = fragmentOf(sheet.mesh.material as THREE.Material);
      // The terrain's own varyings still come after the bent position.
      expect(vertex.indexOf("globeBend(mvPosition.xyz)")).toBeLessThan(
        vertex.indexOf("vTerrainPos = "),
      );
    });

    it("draws no land past the edge of a globe in performance mode", () => {
      expect(build("temperate", false, view(0)).ring).toBeDefined();

      const { sheet, ring } = build("temperate", false, view(70));
      expect(ring).toBeUndefined();

      // A wall from the rim down to sea level closes the gap under the edge.
      const geo = sheet.mesh.geometry;
      const position = geo.getAttribute("position");
      const index = geo.getIndex() as THREE.BufferAttribute;
      const foot = [...Array(position.count).keys()].filter(
        (v) => position.getY(v) === 0,
      );
      const xs = foot.map((v) => position.getX(v));
      const zs = foot.map((v) => position.getZ(v));
      expect([Math.min(...xs), Math.max(...xs)]).toEqual([-45, 45]);
      expect([Math.min(...zs), Math.max(...zs)]).toEqual([-45, 45]);

      // Every triangle of the wall faces away from the middle of the map.
      const [a, b, c] = [0, 1, 2].map(() => new THREE.Vector3());
      let walls = 0;
      for (let i = 0; i < index.count; i += 3) {
        a.fromBufferAttribute(position, index.getX(i));
        b.fromBufferAttribute(position, index.getX(i + 1));
        c.fromBufferAttribute(position, index.getX(i + 2));
        const normal = new THREE.Triangle(a, b, c).getNormal(
          new THREE.Vector3(),
        );
        if (Math.abs(normal.y) > 1e-6) continue;
        walls++;
        const out = a.clone().add(b).add(c).setY(0);
        expect(normal.dot(out)).toBeGreaterThan(0);
      }
      // Two for each of the rim's segments, which is one vertex of the foot.
      expect(walls).toBe(2 * foot.length);
    });

    it("gives a globe in performance mode the colour of the sea at its edge", () => {
      // The left half of the picture is land and the right half sea.
      const half: HeightGrid = {
        data: Float32Array.from({ length: 16 }, (_, i) =>
          i % 4 < 2 ? 0.3 : 0,
        ),
        width: 4,
        height: 4,
      };
      const far = (heights: HeightGrid) =>
        buildTerrainMesh(
          new THREE.Scene(),
          [],
          createTerrainSurface({ width: 90, height: 90 }, 90, heights),
          halves(),
          { current: null },
          heights,
          false,
          undefined,
          undefined,
          weights("temperate", 64),
          undefined,
          view(70),
        ).far.getHexString();
      const hex = (rgb: readonly number[]) =>
        new THREE.Color(`rgb(${rgb.join(", ")})`).getHexString();

      expect(far(half)).toBe(hex([24, 58, 96]));
      // With no sea on the edge it takes the planet's own.
      expect(far(mapGrid)).toBe(hex(planetOf("temperate").sea.deep));
    });

    it("fades the land past the edge onto the planet on a globe only", () => {
      for (const detail of [true, false]) {
        const flat = build("temperate", detail, view(0));
        if (!detail) expect(flat.ring.material).toBe(flat.sheet.mesh.material);
        const flatRing = fragmentOf(flat.ring.material as THREE.Material);
        expect(flatRing.uniforms.uTerrainClear.value).toBe(0);
        expect((flat.ring.material as THREE.Material).transparent).toBe(false);

        // Performance mode draws none of it on a globe.
        if (!detail) continue;
        const { sheet, ring } = build("temperate", detail, view(70));
        expect(ring.material).not.toBe(sheet.mesh.material);
        const past = fragmentOf(ring.material as THREE.Material);
        expect(past.uniforms.uTerrainClear.value).toBe(1);
        expect((ring.material as THREE.Material).transparent).toBe(true);
        expect((ring.material as THREE.Material).depthWrite).toBe(true);
        // Before the cloud shadows, which darken what is already drawn, and
        // the province fills before them at -3.
        expect(ring.renderOrder).toBeLessThan(-3);
        // The sheet stays opaque, and the bake keeps every texel.
        expect((sheet.mesh.material as THREE.Material).transparent).toBe(false);
        if (sheet.bake) {
          const bake = fragmentOf(sheet.bake.material as THREE.Material);
          expect(bake.uniforms.uTerrainClear.value).toBe(0);
        }
      }
    });

    it("tells the roads how level ground would be seen, bent or flat", () => {
      const roads: GroundShading = {
        roadDistance: new THREE.DataTexture(),
        roadMask: new THREE.Texture(),
        roadMaskSize: [1, 1],
        roadState: new THREE.Texture(),
        roadReach: 1,
        frame: new THREE.Vector4(),
        roads: planetOf("temperate").settlement.roads,
      };
      const drawn = (globe?: ReturnType<typeof view>) =>
        build("temperate", true, globe, undefined, roads).sheet;
      const bends = drawn(view(70));
      const { code, vertex } = fragmentOf(
        bends.mesh.material as THREE.Material,
      );
      expect(code).toContain("gFoot = min(gFoot, max(gLevel, gAcross));");
      expect(vertex).toContain("varying vec4 vGroundSeen;");
      expect(vertex).toContain("globeBend(vTerrainPos + vec3(0.0, 1.0, 0.0))");
      // It reads both of these.
      const at = vertex.indexOf("vGroundSeen = ");
      expect(at).toBeGreaterThan(vertex.indexOf("globeBend(mvPosition.xyz)"));
      expect(at).toBeGreaterThan(vertex.indexOf("vTerrainPos = "));

      // A material that is never bent has no globeBend to call.
      const flat = fragmentOf(drawn().mesh.material as THREE.Material);
      expect(flat.vertex).toContain("vGroundSeen = ");
      expect(flat.vertex).not.toContain("globeBend");

      // The bake draws no roads.
      const bake = fragmentOf(bends.bake?.material as THREE.Material);
      expect(bake.vertex).not.toContain("vGroundSeen");
    });

    it("lights the land and the glint from the eye it is given", () => {
      const globe = view(70);
      const { sheet } = build("temperate", true, globe);
      const { code, uniforms } = fragmentOf(
        sheet.mesh.material as THREE.Material,
      );
      expect(uniforms.uTerrainEye).toBe(globe.eye);
      expect(code).toContain("normalize(uTerrainEye - vTerrainPos)");
      expect(code).not.toContain("cameraPosition");
    });
  });

  it("draws one tile a frame and makes the mipmaps once per picture", () => {
    const { sheet } = build();
    const { renderer, drawn } = fakeRenderer();
    const ready = fragmentOf(sheet.mesh.material as THREE.Material).uniforms
      .uBakeReady as { value: number };
    const tiles =
      (SHEET_BAKE_SIZE / BAKE_TILE) ** 2 + (MARGIN_BAKE_SIZE / BAKE_TILE) ** 2;
    let more = 0;
    while (sheet.prepare(renderer)) {
      more++;
      expect(ready.value).toBe(0);
    }
    expect(more).toBe(tiles - 1);
    expect(drawn).toHaveLength(tiles);
    expect(ready.value).toBe(1);
    const targets = [...new Set(drawn.map((d) => d.target))];
    expect(targets.map((t) => t.width)).toEqual([
      SHEET_BAKE_SIZE,
      MARGIN_BAKE_SIZE,
    ]);
    for (const t of targets) {
      const mine = drawn.filter((d) => d.target === t);
      expect(mine.map((d) => d.mipmaps)).toEqual(
        mine.map((_, i) => i === mine.length - 1),
      );
      expect(t.texture.anisotropy).toBe(8);
    }
    // Done: later frames draw nothing more.
    expect(sheet.prepare(renderer)).toBe(false);
    expect(drawn).toHaveLength(tiles);
  });

  it("fits the pictures to the largest texture the GPU takes", () => {
    const { sheet } = build();
    const { renderer, drawn } = fakeRenderer(2048);
    while (sheet.prepare(renderer));
    const widths = [...new Set(drawn.map((d) => d.target.width))];
    expect(widths).toEqual([2048]);
  });

  it("sets the picture's anisotropy from the GPU, outside performance mode", () => {
    const on = build();
    on.sheet.prepare(fakeRenderer().renderer);
    const map = (on.sheet.mesh.material as THREE.MeshBasicMaterial).map;
    expect(map?.anisotropy).toBe(8);
    const off = build("temperate", false);
    expect(off.sheet.bake).toBeNull();
    expect(off.sheet.prepare(fakeRenderer().renderer)).toBe(false);
    const plain = (off.sheet.mesh.material as THREE.MeshBasicMaterial).map;
    expect(plain?.anisotropy).toBe(1);
  });

  describe("kept for the next view of the same land", () => {
    afterEach(() => forgetKeptBake());
    const land = { seed: 1 };
    const readyOf = (sheet: TerrainSheet) =>
      fragmentOf(sheet.mesh.material as THREE.Material).uniforms.uBakeReady as {
        value: number;
      };
    /** Bakes the land `keep` names on `renderer` and closes its view. */
    const bakeAndClose = (
      renderer: THREE.WebGLRenderer,
      keep: readonly unknown[],
    ) => {
      const first = build("temperate", true, undefined, keep);
      while (first.sheet.prepare(renderer));
      for (const d of first.disposables) d.dispose();
    };

    it("shows a second view of the same land with no bake", () => {
      const { renderer, drawn } = fakeRenderer();
      bakeAndClose(renderer, [land, "flat"]);
      const baked = drawn.length;
      expect(hasKeptBake([land, "flat"])).toBe(true);

      const second = build("temperate", true, undefined, [land, "flat"]);
      expect(second.sheet.prepare(renderer)).toBe(false);
      expect(drawn).toHaveLength(baked);
      expect(readyOf(second.sheet).value).toBe(1);
      expect(
        fragmentOf(second.sheet.mesh.material as THREE.Material).uniforms
          .uBakedLook.value,
      ).toBe(drawn[0].target.texture);
    });

    it("bakes other land, or the same land as a globe, again", () => {
      for (const other of [
        [{ seed: 1 }, "flat"],
        [land, "globe"],
      ]) {
        const { renderer, drawn } = fakeRenderer();
        bakeAndClose(renderer, [land, "flat"]);
        const baked = drawn.length;
        const second = build("temperate", true, undefined, other);
        while (second.sheet.prepare(renderer));
        expect(drawn).toHaveLength(baked * 2);
        expect(readyOf(second.sheet).value).toBe(1);
      }
    });

    it("bakes again on another renderer, which has no copy", () => {
      const one = fakeRenderer();
      bakeAndClose(one.renderer, [land, "flat"]);
      const two = fakeRenderer();
      const second = build("temperate", true, undefined, [land, "flat"]);
      while (second.sheet.prepare(two.renderer));
      expect(two.drawn).toHaveLength(one.drawn.length);
    });

    it("says the land is baked while the view that baked it is still open", () => {
      const { renderer, drawn } = fakeRenderer();
      const first = build("temperate", true, undefined, [land, "flat"]);
      while (first.sheet.prepare(renderer));
      // The next page renders before the old one closes.
      expect(hasKeptBake([land, "flat"])).toBe(true);
      const baked = drawn.length;
      // A second view while the first is open bakes its own.
      const beside = build("temperate", true, undefined, [land, "flat"]);
      while (beside.sheet.prepare(renderer));
      expect(drawn).toHaveLength(baked * 2);
    });

    it("keeps only the last land", () => {
      const { renderer } = fakeRenderer();
      bakeAndClose(renderer, [land, "flat"]);
      bakeAndClose(renderer, [land, "globe"]);
      expect(hasKeptBake([land, "flat"])).toBe(false);
      expect(hasKeptBake([land, "globe"])).toBe(true);
    });

    it("keeps nothing from a view closed before its bake is done", () => {
      const { renderer } = fakeRenderer();
      const first = build("temperate", true, undefined, [land, "flat"]);
      first.sheet.prepare(renderer);
      for (const d of first.disposables) d.dispose();
      expect(hasKeptBake([land, "flat"])).toBe(false);
    });
  });
});

describe("buildTerrainMesh with a surround round a picture from a file", () => {
  const mapGrid: HeightGrid = {
    data: new Float32Array(16).fill(0.3),
    width: 4,
    height: 4,
  };

  it("draws the surround's picture and never loads the map's", () => {
    const load = vi.spyOn(THREE.TextureLoader.prototype, "load");
    const scene = new THREE.Scene();
    const disposables: { dispose(): void }[] = [];
    const surface = createTerrainSurface(
      { width: 90, height: 90, heightScale: 30 },
      90,
      mapGrid,
    );
    const image = {
      data: new Uint8ClampedArray(8 * 8 * 4).fill(60),
      width: 8,
      height: 8,
    };
    const sheet = buildTerrainMesh(
      scene,
      disposables,
      surface,
      "asset://map/picture.png",
      { current: null },
      mapGrid,
      true,
      {
        margin: 2,
        heights: {
          data: new Float32Array(64).fill(0.3),
          width: 8,
          height: 8,
        },
        image,
      },
    );
    expect(load).not.toHaveBeenCalled();
    load.mockRestore();
    const mat = sheet.mesh.material as THREE.MeshBasicMaterial;
    if (!mat.map) throw new Error("the material has no map");
    expect((mat.map.image as { width: number }).width).toBe(8);
    const ring = scene.getObjectByName("terrain-margin") as THREE.Mesh;
    expect(ring.raycast).not.toBe(THREE.Mesh.prototype.raycast);
  });
});
