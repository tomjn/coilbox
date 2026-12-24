import * as THREE from "three";

/** Directional ripple waves, each `[angleRad, freq, amp, speed]`. Odd angles and
 * incommensurate frequencies (no axis/45° alignment, no harmonic ratios) so the
 * summed surface reads as irregular chop rather than repeating bands. Kept fine
 * and short so they distort the reflection into small glints, not large blobs. */
const RIPPLE_WAVES: [number, number, number, number][] = [
  [0.35, 3.1, 0.8, 1.3],
  [1.25, 4.6, 0.6, 1.6],
  [2.35, 5.9, 0.45, 1.05],
  [3.35, 6.6, 0.35, 2.1],
];

/** How far the waves tilt the surface. */
const SLOPE = 0.012;

/**
 * Ripples for the 3D view's water, as a function that sets them for a time in seconds.
 *
 * They only turn the surface's normals, which is what catches the light. The water
 * itself stays level. A view is as wide for a large map as for a small one, so waves
 * with a height would come through land that is a few elmos up (issue #6608).
 */
export function waterRipples(water: THREE.BufferGeometry): (t: number) => void {
  const { position, normal } = water.attributes;
  // The x and z parts of each wave's direction and frequency.
  const waves = RIPPLE_WAVES.map(([angle, freq, amp, speed]) => ({
    x: Math.cos(angle) * freq,
    z: Math.sin(angle) * freq,
    amp,
    speed,
  }));
  const tilted = new THREE.Vector3();
  return (t) => {
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      const z = position.getZ(i);
      let dx = 0;
      let dz = 0;
      for (const wave of waves) {
        const c = wave.amp * Math.cos(wave.x * x + wave.z * z + wave.speed * t);
        dx += wave.x * c;
        dz += wave.z * c;
      }
      tilted.set(-dx * SLOPE, 1, -dz * SLOPE).normalize();
      normal.setXYZ(i, tilted.x, tilted.y, tilted.z);
    }
    normal.needsUpdate = true;
  };
}
