// The pictures of floors at different heights. shots.js adds them to its own, so render.html?shot=<name> runs one.
import * as THREE from "three";
import { levelHall } from "./level-hall.js";
import { label, stage } from "./page.js";
import {
  addUnits,
  backdrop,
  buildWorld,
  lightScene,
  makeRenderer,
  render,
} from "./scene.js";
import { CELL } from "./world.js";

const Q = new URLSearchParams(location.search);
const VIEWS = {
  play: { x: 24.7, z: 14.9, dist: 1560, pitch: 60, head: 0 },
  low: { x: 23.4, z: 13.6, dist: 1150, pitch: 22, head: 24 },
  far: { x: 25, z: 15.4, dist: 3300, pitch: 66, head: 0 },
};

export const LEVEL_SHOTS = {
  // &view= is play, low or far. x, z, dist, pitch and head move the camera, and &units=0 leaves the units out.
  async levels() {
    const w = 1920,
      h = 1080,
      v = { ...VIEWS[Q.get("view") || "play"] };
    for (const k of Object.keys(v)) if (Q.has(k)) v[k] = Number(Q.get(k));
    const hall = levelHall(),
      world = await buildWorld(hall, Q.get("style") || "military"),
      renderer = makeRenderer(w, h, Number(Q.get("pr")) || 2),
      scene = new THREE.Scene();
    renderer.toneMappingExposure = world.style.scene.exposure;
    scene.add(world.group);
    lightScene(scene, renderer, world);
    scene.background = backdrop(world.style, w, h);
    if (Q.get("units") !== "0")
      addUnits(scene, hall.units, world.grid.heightAt);
    const cam = new THREE.PerspectiveCamera(35, w / h, 20, 30000),
      p = (v.pitch * Math.PI) / 180,
      a = (v.head * Math.PI) / 180;
    cam.position.set(
      v.x * CELL + Math.sin(a) * Math.cos(p) * v.dist,
      Math.sin(p) * v.dist,
      v.z * CELL + Math.cos(a) * Math.cos(p) * v.dist,
    );
    cam.lookAt(v.x * CELL, 0, v.z * CELL);
    render(renderer, scene, cam, Q.get("ao") === "0" ? { ao: false } : {});
    stage().appendChild(renderer.domElement);
    if (Q.has("label")) label(Q.get("label"), 16, 16, "big");
  },
};
