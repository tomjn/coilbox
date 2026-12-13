import * as THREE from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { WorldPos } from "./layout";

/**
 * Camera focus: eases the camera in on a node (zoomed) when `focusRef`
 * names one, and back to the framed overview when cleared. While a node is
 * focused, user controls are locked. `tick` drives the ease itself (snapped
 * under reduce motion). A faction switch reuses the same tween to recentre
 * from the previous camera pose to the new framed overview, so the intro's
 * completion and the main loop's "who owns the camera" check both read
 * `isFocused`/`isAnimating` rather than the underlying state.
 */

const FOCUS_DIST = 30;
/** How long the camera takes to ease in on a node. */
export const FOCUS_MS = 650;

const easeOut = (t: number) => 1 - (1 - t) ** 3;

export interface Focus {
  /** Re-derive the camera/target goal from `focusRef.current` and start (or
   * snap, if `immediate`) the ease toward it. Locks/unlocks `controls`. */
  apply: (immediate: boolean) => void;
  /** Ease to the framed overview after it has moved. A focused node is kept. */
  recentre: () => void;
  /** Advance the focus/recentre tween. Call once per animation frame, only
   * while the intro isn't driving the camera itself. */
  tick: (now: number) => void;
  /** True once a node is focused (controls locked, no release since). Read
   * by the intro (to decide whether to hand controls back) and the main
   * loop (to decide whether controls own the camera this frame). */
  isFocused: () => boolean;
  /** True while the focus/recentre tween is in flight. Read alongside
   * `isFocused` by the main loop's camera-ownership check. */
  isAnimating: () => boolean;
}

export function createFocus(
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls,
  render: () => void,
  positions: Map<string, WorldPos>,
  focusRef: { current: string | null | undefined },
  framedTarget: THREE.Vector3,
  framedPos: THREE.Vector3,
  reduceMotion: boolean,
  /** How far right of its centre the overview looks, in world units. */
  biasX = 0,
): Focus {
  let focusAnim: {
    fromT: THREE.Vector3;
    toT: THREE.Vector3;
    fromP: THREE.Vector3;
    toP: THREE.Vector3;
    t0: number;
  } | null = null;
  let focusShown: string | null = focusRef.current ?? null;

  const focusGoal = (id: string | null) => {
    const p = id ? positions.get(id) : undefined;
    if (p) {
      // Looks off the node as far across the screen as the overview looks
      // off its centre, so the node stays clear of the same panel.
      const zoom = FOCUS_DIST / framedPos.distanceTo(framedTarget);
      const target = new THREE.Vector3(p[0] + biasX * zoom, p[1], p[2]);
      const dir = framedPos.clone().sub(framedTarget).normalize();
      return { target, pos: target.clone().addScaledVector(dir, FOCUS_DIST) };
    }
    return { target: framedTarget.clone(), pos: framedPos.clone() };
  };

  const apply = (immediate: boolean) => {
    const id = focusRef.current ?? null;
    // No change (e.g. the mount-time effect firing with no focus) must not
    // spawn an ease that fights the intro.
    if (!immediate && id === focusShown) return;
    focusShown = id;
    // Releasing focus (a node was selected, or empty space clicked): unlock
    // controls and stay at the current pose. Flying back to the framed
    // overview here read as "undoing" the fly-in the user just triggered.
    if (!id) {
      focusAnim = null;
      controls.enabled = true;
      return;
    }
    const goal = focusGoal(id);
    controls.enabled = false;
    if (immediate || reduceMotion) {
      controls.target.copy(goal.target);
      camera.position.copy(goal.pos);
      controls.update();
      focusAnim = null;
      render();
      return;
    }
    focusAnim = {
      fromT: controls.target.clone(),
      toT: goal.target,
      fromP: camera.position.clone(),
      toP: goal.pos,
      t0: performance.now(),
    };
  };

  const tick = (now: number) => {
    if (!focusAnim) return;
    const e = easeOut(Math.min(1, (now - focusAnim.t0) / FOCUS_MS));
    controls.target.lerpVectors(focusAnim.fromT, focusAnim.toT, e);
    camera.position.lerpVectors(focusAnim.fromP, focusAnim.toP, e);
    // Track the moving target so the orientation doesn't snap at the end.
    camera.lookAt(controls.target);
    if (e >= 1) focusAnim = null;
  };

  // A faction switch moves the framed overview: ease to it from wherever the
  // camera is, so the recentre is a transition, not a jump. A camera held on
  // a node stays there.
  const recentre = () => {
    if (focusShown) return;
    if (reduceMotion) {
      controls.target.copy(framedTarget);
      camera.position.copy(framedPos);
      controls.update();
      render();
      return;
    }
    focusAnim = {
      fromT: controls.target.clone(),
      toT: framedTarget.clone(),
      fromP: camera.position.clone(),
      toP: framedPos.clone(),
      t0: performance.now(),
    };
  };

  // A node focused at mount (rare) snaps. Otherwise the intro/overview runs.
  if (focusShown) apply(true);

  return {
    apply,
    recentre,
    tick,
    isFocused: () => !!focusShown,
    isAnimating: () => !!focusAnim,
  };
}
