import * as THREE from "three";

/** For tests: every material drawn by `object` or a child of it. */
export function materialsOf(object: THREE.Object3D): THREE.Material[] {
  const out = new Set<THREE.Material>();
  object.traverse((child) => {
    const { material } = child as THREE.Mesh;
    if (!material) return;
    for (const each of Array.isArray(material) ? material : [material]) {
      out.add(each);
    }
  });
  return [...out];
}

/** For tests: the radius each material under `object` would draw with. */
export function radiiOf(object: THREE.Object3D): (number | undefined)[] {
  return materialsOf(object).map((m) => radiusOf(m)?.value);
}

/**
 * For tests: the radius uniform `material` would draw with, or undefined if it
 * is not bent. A built-in material is run through its compile hook, as
 * three.js runs it before the first draw.
 */
export function radiusOf(
  material: THREE.Material,
): THREE.IUniform<number> | undefined {
  if (material instanceof THREE.ShaderMaterial) {
    return material.uniforms.uGlobeRadius;
  }
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: "#include <project_vertex>",
    fragmentShader: "",
  };
  material.onBeforeCompile(shader as never, undefined as never);
  return shader.uniforms.uGlobeRadius;
}
