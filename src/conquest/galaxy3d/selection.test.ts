import * as THREE from "three";
import type { CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { describe, expect, it, vi } from "vitest";
import type { GalaxyDoc } from "../model";
import type { LanePair } from "./GalaxyView";
import { createOwners } from "./owners";
import { createSelection } from "./selection";

const COLORS: Record<string, THREE.Color> = {
  a: new THREE.Color(0x3366cc),
  b: new THREE.Color(0xcc3322),
};

/** A two system galaxy with n1 selected, wired as the galaxy view wires it. */
function scene() {
  const galaxy = {
    playerFactionId: "a",
    factions: [{ id: "a" }, { id: "b" }],
    nodes: [
      { id: "n1", owner: "a" },
      { id: "n2", owner: "a" },
    ],
    links: [],
  } as unknown as GalaxyDoc;
  const ownersRef = { current: { n1: "a", n2: "a" } as Record<string, string> };
  const mats = galaxy.nodes.map(() => new THREE.MeshBasicMaterial());
  const rings = mats.map((mat) => new THREE.Mesh(undefined, mat));
  const shapes = new Map<number, THREE.RingGeometry>();
  const ringGeoFor = (sides: number) => {
    const made = shapes.get(sides) ?? new THREE.RingGeometry();
    shapes.set(sides, made);
    return made;
  };
  const ownerColor = (owner: string | undefined) => COLORS[owner ?? "a"];
  const lane = {} as LanePair;
  const owners = createOwners(
    galaxy,
    () => "a",
    false,
    ownersRef,
    { current: undefined },
    { current: undefined },
    () => true,
    () => 1,
    ownerColor,
    () => 1,
    () => null,
    vi.fn(),
    vi.fn(),
    lane,
    lane,
    lane,
    lane,
    [],
    () => "",
    mats,
    rings,
    [],
    ringGeoFor,
    () => selection.getIndex(),
  );
  const selection = createSelection(
    galaxy,
    galaxy.nodes.map((n) => n.id),
    { current: "n1" },
    { current: undefined },
    new Map(),
    new THREE.Object3D() as CSS2DObject,
    rings,
    mats,
    ownerColor,
    ownersRef,
    owners.styleRing,
  );
  owners.apply();
  selection.apply();
  return { owners, selection, ownersRef, mats, rings };
}

/** The colour a selected ring has under `owner`. */
const brightened = (owner: string) =>
  COLORS[owner].clone().lerp(new THREE.Color(0xffffff), 0.3).getHex();

describe("the selected ring", () => {
  it("keeps its colour however often the selection is applied", () => {
    const { selection, mats } = scene();
    expect(mats[0].color.getHex()).toBe(brightened("a"));
    selection.apply();
    selection.apply();
    expect(mats[0].color.getHex()).toBe(brightened("a"));
  });

  it("takes the colour and shape of a new owner", () => {
    const { owners, selection, ownersRef, mats, rings } = scene();
    ownersRef.current = { n1: "b", n2: "b" };
    owners.apply();
    selection.apply();
    expect(mats[0].color.getHex()).toBe(brightened("b"));
    expect(rings[0].geometry).toBe(rings[1].geometry);
    expect(rings[0].scale.x).toBe(1.3);
  });
});
