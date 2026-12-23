import * as THREE from "three";

/**
 * A DDS sky drawn the way round the engine draws it.
 *
 * three.js takes a cube texture from a file as mirrored, and shows the face
 * for east in the west. The engine does not. three never mirrors a cube it
 * drew itself, so this draws the file's sky into one. Dispose of the result.
 */
export function unmirroredSky(
  renderer: THREE.WebGLRenderer,
  sky: THREE.CubeTexture,
): THREE.WebGLCubeRenderTarget {
  const [face] = sky.image as { width: number }[];
  const target = new THREE.WebGLCubeRenderTarget(face.width);
  target.texture.colorSpace = sky.colorSpace;
  const box = new THREE.Mesh(
    new THREE.BoxGeometry(2, 2, 2),
    new THREE.ShaderMaterial({
      uniforms: { sky: { value: sky } },
      vertexShader: /* glsl */ `
        varying vec3 towards;
        void main() {
          towards = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform samplerCube sky;
        varying vec3 towards;
        void main() {
          gl_FragColor = textureCube(sky, towards);
        }`,
      side: THREE.BackSide,
      blending: THREE.NoBlending,
    }),
  );
  new THREE.CubeCamera(0.1, 10, target).update(
    renderer,
    box as unknown as THREE.Scene,
  );
  box.geometry.dispose();
  box.material.dispose();
  return target;
}
