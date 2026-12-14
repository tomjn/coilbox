import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { applyTerrainShader } from "../terrainShader";
import {
  bendMaterial,
  bendSphere,
  createBend,
  GLOBE_BEND_GLSL,
  GLOBE_CAP_ANGLE,
  globeRadius,
} from "./bend";

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function expectClose(actual: THREE.Vector3, expected: THREE.Vector3) {
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
  expect(actual.z).toBeCloseTo(expected.z, 6);
}

const WIDTH = 100;
const DEPTH = 60;
const RADIUS = globeRadius(WIDTH);

const POINTS = [
  ["the centre", v(0, 0, 0)],
  ["above the centre", v(0, 8, 0)],
  ["an edge", v(WIDTH / 2, 0, 0)],
  ["above an edge", v(0, 8, -DEPTH / 2)],
  ["a corner", v(-WIDTH / 2, 0, DEPTH / 2)],
  ["above a corner", v(WIDTH / 2, 8, -DEPTH / 2)],
] as const;

describe("globeRadius", () => {
  it("lays the longer side over the cap angle", () => {
    expect(GLOBE_CAP_ANGLE).toBe(Math.PI / 2);
    expect(RADIUS * GLOBE_CAP_ANGLE).toBeCloseTo(WIDTH, 10);
  });
});

describe("createBend", () => {
  const { bend, unbend, bendDirection } = createBend(RADIUS);

  it.each(POINTS)("unbends %s back to where it was", (_, p) => {
    expectClose(unbend(bend(p)), p);
  });

  it("leaves the map's centre where it is", () => {
    expectClose(bend(v(0, 0, 0)), v(0, 0, 0));
    expectClose(bend(v(0, 8, 0)), v(0, 8, 0));
  });

  it("keeps the distance along a bearing as an arc from the centre", () => {
    const bent = bend(v(30, 0, 40));
    const fromPlanet = bent.clone().add(v(0, RADIUS, 0));
    expect(fromPlanet.length()).toBeCloseTo(RADIUS, 6);
    expect(fromPlanet.angleTo(v(0, 1, 0)) * RADIUS).toBeCloseTo(50, 6);
    expect(bent.z / bent.x).toBeCloseTo(40 / 30, 6);
  });

  it("shrinks widths across the bearing by sin(a) / a", () => {
    const r = 40;
    const step = 0.001;
    const angle = step / r;
    const p = v(r, 0, 0);
    const q = v(r * Math.cos(angle), 0, r * Math.sin(angle));
    const a = r / RADIUS;
    expect(bend(p).distanceTo(bend(q)) / p.distanceTo(q)).toBeCloseTo(
      Math.sin(a) / a,
      6,
    );
  });

  it.each(POINTS)("gives %s back when the radius is 0", (_, p) => {
    const flat = createBend(0);
    expectClose(flat.bend(p), p);
    expectClose(flat.unbend(p), p);
    expectClose(flat.bendDirection(p, v(0, 0, -1)), v(0, 0, -1));
  });

  it.each(POINTS)("nearly gives %s back on a very large planet", (_, p) => {
    const huge = createBend(1e9);
    expect(huge.bend(p).distanceTo(p)).toBeLessThan(1e-4);
  });

  it("leaves a direction alone at the map's centre", () => {
    const direction = v(1, 2, 3).normalize();
    expectClose(bendDirection(v(0, 0, 0), direction), direction);
    expectClose(bendDirection(v(0, 8, 0), direction), direction);
  });

  it.each(POINTS)("turns up at %s to point out of the planet", (_, p) => {
    const out = bend(p)
      .add(v(0, RADIUS, 0))
      .normalize();
    expectClose(bendDirection(p, v(0, 1, 0)), out);
  });

  it("changes neither the point nor the direction it was given", () => {
    const p = v(20, 3, -10);
    const direction = v(0, 0, -1);
    bend(p);
    unbend(p);
    bendDirection(p, direction);
    expectClose(p, v(20, 3, -10));
    expectClose(direction, v(0, 0, -1));
  });
});

describe("bendSphere", () => {
  it("holds the bent shape of every point inside the flat sphere", () => {
    const R = 10;
    const { bend } = createBend(R);
    for (const centre of [
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(6, 2, -4),
      new THREE.Vector3(-3, -1, 7),
    ]) {
      const flat = new THREE.Sphere(centre, 3);
      const bent = bendSphere(flat, R);
      for (let i = 0; i < 200; i++) {
        const point = new THREE.Vector3()
          .setFromSphericalCoords(3, i * 0.31, i * 2.4)
          .add(centre);
        expect(bent.center.distanceTo(bend(point))).toBeLessThanOrEqual(
          bent.radius + 1e-9,
        );
      }
    }
  });

  it("is the sphere itself on a flat map", () => {
    const flat = new THREE.Sphere(new THREE.Vector3(1, 2, 3), 4);
    expect(bendSphere(flat, 0)).toEqual(flat);
  });
});

describe("GLOBE_BEND_GLSL", () => {
  it("declares the radius and the bend", () => {
    expect(GLOBE_BEND_GLSL).toContain("uniform float uGlobeRadius;");
    expect(GLOBE_BEND_GLSL).toContain("vec3 globeBend(vec3 world)");
  });
});

type Shader = Parameters<THREE.Material["onBeforeCompile"]>[0];

function compile(material: THREE.Material): Shader {
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.basic.vertexShader,
    fragmentShader: THREE.ShaderLib.basic.fragmentShader,
  } as Shader;
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader;
}

const occurrences = (text: string, part: string) => text.split(part).length - 1;

describe("bendMaterial", () => {
  const terrain = (material: THREE.MeshBasicMaterial) =>
    applyTerrainShader(
      material,
      { normals: null, biomes: null, detail: false },
      [],
    );

  it("bends the world position before the view", () => {
    const material = new THREE.MeshBasicMaterial();
    const radius = { value: RADIUS };
    bendMaterial(material, radius);
    const { vertexShader, uniforms } = compile(material);

    expect(vertexShader).not.toContain("#include <project_vertex>");
    const steps = [
      "mvPosition = instanceMatrix * mvPosition;",
      "mvPosition = modelMatrix * mvPosition;",
      "mvPosition.xyz = globeBend(mvPosition.xyz);",
      "mvPosition = viewMatrix * mvPosition;",
      "gl_Position = projectionMatrix * mvPosition;",
    ].map((step) => vertexShader.indexOf(step));
    expect(steps).not.toContain(-1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(uniforms.uGlobeRadius).toBe(radius);
  });

  it("keeps a hook the material already had", () => {
    const material = new THREE.MeshBasicMaterial();
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uEarlier = { value: 1 };
    };
    bendMaterial(material, { value: RADIUS });
    const { vertexShader, uniforms } = compile(material);

    expect(uniforms.uEarlier).toEqual({ value: 1 });
    expect(vertexShader).toContain("globeBend(mvPosition.xyz)");
  });

  it.each([
    ["before", true],
    ["after", false],
  ])("works with the terrain shader applied %s it", (_, terrainFirst) => {
    const material = new THREE.MeshBasicMaterial();
    const radius = { value: RADIUS };
    if (terrainFirst) terrain(material);
    bendMaterial(material, radius);
    if (!terrainFirst) terrain(material);
    const { vertexShader, uniforms } = compile(material);

    expect(vertexShader).toContain("globeBend(mvPosition.xyz)");
    expect(vertexShader).toContain("vTerrainPos = ");
    expect(uniforms.uGlobeRadius).toBe(radius);
    expect(uniforms.uTerrainSun).toBeDefined();
    expect(material.customProgramCacheKey()).toContain("terrain:0:0");
    expect(material.customProgramCacheKey()).toContain("globe");
  });

  it("does not share a program with the material unbent", () => {
    const material = new THREE.MeshBasicMaterial();
    const plain = material.customProgramCacheKey();
    bendMaterial(material, { value: RADIUS });
    expect(material.customProgramCacheKey()).not.toBe(plain);
  });

  it("does not share a program between different earlier hooks", () => {
    const first = new THREE.MeshBasicMaterial();
    first.onBeforeCompile = (shader) => {
      shader.uniforms.uFirst = { value: 1 };
    };
    const second = new THREE.MeshBasicMaterial();
    second.onBeforeCompile = (shader) => {
      shader.uniforms.uSecond = { value: 2 };
    };
    bendMaterial(first, { value: RADIUS });
    bendMaterial(second, { value: RADIUS });
    expect(first.customProgramCacheKey()).not.toBe(
      second.customProgramCacheKey(),
    );
  });

  it("adds the bend once to a material bent twice", () => {
    const material = new THREE.MeshBasicMaterial();
    const radius = { value: RADIUS };
    bendMaterial(material, radius);
    bendMaterial(material, radius);
    const { vertexShader } = compile(material);
    expect(occurrences(vertexShader, "vec3 globeBend(")).toBe(1);
  });

  it("bends a sprite at its centre", () => {
    const material = new THREE.SpriteMaterial();
    bendMaterial(material, { value: RADIUS });
    const shader = {
      uniforms: {} as Record<string, THREE.IUniform>,
      vertexShader: THREE.ShaderLib.sprite.vertexShader,
      fragmentShader: "",
    };
    material.onBeforeCompile(shader as never, undefined as never);
    expect(shader.vertexShader).toContain("globeBend( modelMatrix[ 3 ].xyz )");
    expect(shader.vertexShader).not.toContain("modelViewMatrix[ 3 ]");
  });

  it("bends a camera-facing mesh at its origin only", () => {
    const material = new THREE.MeshBasicMaterial();
    bendMaterial(material, { value: RADIUS }, true);
    const { vertexShader } = compile(material);
    expect(vertexShader).toContain("globeBend(modelMatrix[3].xyz)");
    expect(vertexShader).not.toContain("globeBend(mvPosition.xyz)");
  });

  it("does not share a program between the two ways of bending", () => {
    const point = new THREE.MeshBasicMaterial();
    const rigid = new THREE.MeshBasicMaterial();
    bendMaterial(point, { value: RADIUS });
    bendMaterial(rigid, { value: RADIUS }, true);
    expect(rigid.customProgramCacheKey()).not.toBe(
      point.customProgramCacheKey(),
    );
  });
});
