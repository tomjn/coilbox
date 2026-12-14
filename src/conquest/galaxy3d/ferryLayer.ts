/**
 * A ferry terminal at each end of a long sea crossing, as `ferries.ts` places
 * them, built on a town's scale. Across the coast is a paved apron, a
 * concrete platform with a quay wall where it stands over the sea, with lanes
 * marked for the vehicles waiting to board, and a terminal hall that is one
 * of the towns' own low buildings, dressed as the towns dress them. From the
 * apron a broad pier on piles runs out along the route to a berth across its
 * end, with a mooring post at each side and a beacon. One merged mesh for
 * the map, drawn with the towns' material. Nothing here is picked.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { PlanetId } from "../planets";
import { APRON, type FerryPier } from "./ferries";
import { bendObject } from "./globe/bend";
import {
  at,
  Builder,
  box,
  type Paint,
  type Rgb,
  seeded,
  shaft,
} from "./landmarks/kit";
import { type LandmarkGlobe, landmarkMaterial } from "./landmarks/material";
import { landingPalette, townPalette } from "./landmarks/palettes";
import type { TerrainSurface } from "./terrain";
import { BUILDINGS, buildModel } from "./towns3d/buildings";
import { footprint, OPEN_GRID } from "./towns3d/layout";
import { dress, liveryFor } from "./towns3d/liveries";

/** The name of the terminals' mesh, so a probe can find it. */
export const FERRY_NAME = "ferry-piers";

/** The town models a terminal's hall may be: low ones, of one lot or two. */
const HALL_MODELS = ["low-slab", "hall", "terraces", "low", "mid"];
/** Where the hall's middle stands on the apron, in the terminal's frame. */
const HALL_AT: [number, number] = [-0.47, 0.22];
/** How far the paving stands above the highest ground under it, as a town's lot slabs do. */
const PAVEMENT = 0.02;
/** The pier's width, and its deck's thickness over the water. */
const PIER_WIDTH = 0.16;
const DECK = 0.015;
/** How much of the piles shows between the sea and the deck's underside. */
const PILES_SHOW = 0.012;
/** How far out the ramp from the apron down to the pier runs. */
const RAMP_MIN = 0.15;
/** The steepest the ramp may be, as rise over run: 1 in 8. */
const RAMP_GRADIENT = 1 / 8;
/** The gap between one pile and the next, and a pile's radius. */
const PILE_GAP = 0.1;
const PILE_R = 0.007;
/** The rail down each side of the pier, and the lamps along it: their height and the gap between. */
const RAIL = 0.012;
const PIER_LAMP = 0.05;
const LAMP_GAP = 0.25;
/** The gantry over the berth: how tall its legs are. */
const GANTRY = 0.09;
/** The step the apron's surface follows the ground in, and its kerb's lengths. */
const APRON_STEP = 0.05;
/** A dash of a lane's marking, and the gap after it. */
const DASH = 0.03;
/** The quay wall round the apron where it stands over the sea: its thickness, and how far below the sea's level it goes. */
const QUAY_WALL = 0.02;
const QUAY_DEPTH = 0.01;
/** The frame under the pier deck's edges: its side. */
const FRAME = 0.012;
/** The cap on each pile's head. */
const PILE_CAP = 0.006;
/** The slats the lanes' canopy is roofed with. */
const CANOPY_SLATS = 6;
/** The kerb round the apron: its width and height. */
const KERB: [number, number] = [0.02, 0.01];
/** The canopy over the lanes: its height and the gap between its posts. */
const CANOPY_HEIGHT = 0.06;
const CANOPY_POST_GAP = 0.1;
/** The berth across the pier's end: its length along the pier and its width across. */
const BERTH: [number, number] = [0.16, 0.62];
/** A mooring post's radius and how far it stands above the deck. */
const POST_R = 0.014;
const POST_UP = 0.02;
/** The beacon: its mast's height and its lamp's radius. */
const MAST = 0.12;
const LAMP = 0.014;
/** The lanes marked on the apron: how many, their length, the first one's place across and the gap. */
const LANES: [number, number] = [3, 6];
/** The share of terminals whose lanes have a canopy over them. */
const CANOPIED = 0.7;
const LANE_LENGTH = 0.36;
const LANE_FROM = -0.44;
const LANE_GAP = 0.08;
/** How much a terminal's shade may drift from the kit's own, as a town building's does. */
const SHADE_DRIFT = 0.14;

const PAINT: Rgb = [226, 222, 204];
const LAMP_LIGHT: Rgb = [246, 206, 96];

export interface FerryLayer {
  mesh: THREE.Mesh | null;
}

/** Build a terminal at each of `piers` into `scene`, on `planet`'s town colours. */
export function buildFerryLayer(
  scene: THREE.Scene,
  disposables: { dispose(): void }[],
  surface: TerrainSurface,
  piers: readonly FerryPier[],
  planet: PlanetId | undefined,
  /** The planet's radius and the flat camera on a globe. See globe/bend.ts. */
  globe?: LandmarkGlobe,
): FerryLayer {
  if (piers.length === 0) return { mesh: null };
  const palette = townPalette(planet);
  // Painted plate, as the landing pad at a run's start is made of.
  const lp = landingPalette(planet);
  const plate: Paint = { kind: 11, clean: true };
  const curved: Paint = { kind: 12, clean: true };
  const bare: Paint = { kind: 13, clean: true };
  const cast: Paint = { kind: 8, clean: true };
  // A heightmap pixel of 1 in 255 is the lowest land, so half that is sea.
  const seaLevel = (0.5 / 255) * surface.heightScale * surface.scale;
  // Each hall model built once for the map, as a town's are.
  const hallKinds = HALL_MODELS.map((id) => {
    const model = BUILDINGS.find((m) => m.id === id);
    if (!model) throw new Error(`No town model called ${id}.`);
    const [w, d] = footprint(model, OPEN_GRID);
    return { model, w, d, geometry: buildModel(model, w, d, palette) };
  });
  const parts = new Builder();
  const halls: THREE.BufferGeometry[] = [];
  for (const pier of piers) {
    const rand = seeded(Math.floor(pier.seed * 1e9));
    const { reach } = pier;
    // Which way round it is built, and what it has.
    const hallSide = rand() < 0.5 ? 1 : -1;
    const hallKind = hallKinds[Math.floor(rand() * hallKinds.length)];
    const lanes = LANES[0] + Math.floor(rand() * (LANES[1] - LANES[0] + 1));
    const canopied = rand() < CANOPIED;
    // A berth square across the pier's end, or reaching to one side of it.
    const berthShift =
      Math.floor(rand() * 3 - 1) * (BERTH[1] / 2 - PIER_WIDTH / 2);
    const cos = Math.cos(pier.facing);
    const sin = Math.sin(pier.facing);
    /** World x and z of a point in the terminal's frame, +x out to sea. */
    const world = (x: number, z: number): [number, number] => [
      pier.x + x * cos - z * sin,
      pier.z + x * sin + z * cos,
    ];
    /** The paving's height at a point of the terminal's frame: on the ground, or on the sea's level at 0. */
    const groundAt = (x: number, z: number) =>
      Math.max(0, surface.groundHeightAtWorld(...world(x, z))) + PAVEMENT;
    /** The highest paving under a rectangle `w` by `d` centred on `x, z`. */
    const highest = (x: number, z: number, w: number, d: number) =>
      Math.max(
        ...[-1, 1].flatMap((a) =>
          [-1, 1].map((b) => groundAt(x + (a * w) / 2, z + (b * d) / 2)),
        ),
        groundAt(x, z),
      );
    /** A placement in the terminal's frame. */
    const local = (x: number, y: number, z: number, turn = 0) =>
      at(pier.x, 0, pier.z, -pier.facing).multiply(at(x, y, z, turn));
    const pave = (g: THREE.BufferGeometry, colour: Rgb, m: THREE.Matrix4) =>
      parts.add(g, colour, m, { kind: 7, clean: true });
    const post = (g: THREE.BufferGeometry, colour: Rgb, m: THREE.Matrix4) =>
      parts.add(g, colour, m, { clean: true });
    const add = (
      g: THREE.BufferGeometry,
      colour: Rgb,
      m: THREE.Matrix4,
      paint: Paint,
    ) => parts.add(g, colour, m, paint);

    // The apron, laid over the ground as a town's streets are, so it follows
    // the shore rather than standing on it as a block.
    const apron = new THREE.PlaneGeometry(
      APRON[0],
      APRON[1],
      Math.ceil(APRON[0] / APRON_STEP),
      Math.ceil(APRON[1] / APRON_STEP),
    );
    apron.rotateX(-Math.PI / 2);
    apron.translate(-APRON[0] / 2, 0, 0);
    const corners = apron.getAttribute("position");
    for (let k = 0; k < corners.count; k++)
      corners.setY(k, groundAt(corners.getX(k), corners.getZ(k)));
    add(apron, lp.deck, local(0, 0, 0), plate);
    // A line painted inside its edge.
    const line = (x: number, z: number, alongX: boolean) =>
      add(
        alongX ? box(DASH * 1.6, 0.002, 0.008) : box(0.008, 0.002, DASH * 1.6),
        lp.mark,
        local(x, groundAt(x, z), z),
        curved,
      );
    for (let x = -APRON[0] + 0.06; x < -0.04; x += DASH * 2)
      for (const side of [-1, 1]) line(x, side * (APRON[1] / 2 - 0.05), true);
    for (let z = -APRON[1] / 2 + 0.06; z < APRON[1] / 2 - 0.04; z += DASH * 2)
      line(-APRON[0] + 0.05, z, false);
    // A kerb round its three landward sides, in short lengths on the ground.
    const kerb = (x: number, z: number, alongX: boolean) =>
      add(
        alongX
          ? box(APRON_STEP, KERB[1], KERB[0])
          : box(KERB[0], KERB[1], APRON_STEP),
        lp.shell,
        local(x, groundAt(x, z) - KERB[1] / 2, z),
        plate,
      );
    for (let x = -APRON[0] + APRON_STEP / 2; x < 0; x += APRON_STEP)
      for (const side of [-1, 1])
        kerb(x, side * (APRON[1] / 2 - KERB[0] / 2), true);
    for (
      let z = -APRON[1] / 2 + APRON_STEP / 2;
      z < APRON[1] / 2;
      z += APRON_STEP
    )
      kerb(-APRON[0] + KERB[0] / 2, z, false);
    // Where the apron stands over the sea it is a concrete platform, with a
    // quay wall down to the sea floor round it.
    const wall = (x: number, z: number, alongX: boolean, out: number) => {
      const [wx, wz] = world(x, z);
      if (surface.groundHeightAtWorld(wx, wz) > seaLevel) return;
      const h = groundAt(x, z) + QUAY_DEPTH;
      add(
        alongX ? box(APRON_STEP, h, QUAY_WALL) : box(QUAY_WALL, h, APRON_STEP),
        lp.pad,
        local(
          alongX ? x : x + out * (QUAY_WALL / 2),
          -QUAY_DEPTH,
          alongX ? z + out * (QUAY_WALL / 2) : z,
        ),
        cast,
      );
    };
    for (let x = -APRON[0] + APRON_STEP / 2; x < 0; x += APRON_STEP)
      for (const side of [-1, 1]) wall(x, (side * APRON[1]) / 2, true, side);
    for (
      let z = -APRON[1] / 2 + APRON_STEP / 2;
      z < APRON[1] / 2;
      z += APRON_STEP
    ) {
      wall(-APRON[0], z, false, -1);
      // The seaward side, but for where the pier leaves it.
      if (Math.abs(z) > PIER_WIDTH / 2) wall(0, z, false, 1);
    }
    // The lanes the vehicles wait in, marked in dashes, under a canopy on
    // posts, and a booth where they come in.
    const laneEnd = -0.06;
    for (let k = 0; k < lanes; k++) {
      const z = -hallSide * (LANE_FROM + k * LANE_GAP);
      for (let x = laneEnd - LANE_LENGTH + DASH / 2; x < laneEnd; x += 2 * DASH)
        add(
          box(DASH, 0.002, 0.008),
          lp.mark,
          local(x, groundAt(x, z), z),
          curved,
        );
    }
    const canopyWidth = (lanes - 1) * LANE_GAP;
    const canopyMiddle = -hallSide * (LANE_FROM + canopyWidth / 2);
    const rows = [LANE_FROM, LANE_FROM + canopyWidth].map((z) => -hallSide * z);
    const canopyX = laneEnd - LANE_LENGTH / 2;
    const canopyTop =
      highest(canopyX, canopyMiddle, LANE_LENGTH, canopyWidth) + CANOPY_HEIGHT;
    if (canopied) {
      for (
        let x = laneEnd - LANE_LENGTH + 0.03;
        x <= laneEnd - 0.03;
        x += CANOPY_POST_GAP
      )
        for (const z of rows) {
          const foot = groundAt(x, z);
          add(
            shaft(0.005, 0.005, canopyTop - foot, 6),
            lp.metal,
            local(x, foot, z),
            bare,
          );
        }
      // A beam down each row of posts, and slats across them.
      for (const z of rows)
        add(
          box(LANE_LENGTH, 0.008, 0.01),
          lp.metal,
          local(canopyX, canopyTop - 0.008, z),
          bare,
        );
      for (let k = 0; k < CANOPY_SLATS; k++)
        add(
          box(LANE_LENGTH / CANOPY_SLATS - 0.008, 0.005, canopyWidth + 0.04),
          lp.shell,
          local(
            canopyX -
              LANE_LENGTH / 2 +
              ((k + 0.5) * LANE_LENGTH) / CANOPY_SLATS,
            canopyTop,
            canopyMiddle,
          ),
          curved,
        );
    }
    const booth: [number, number] = [
      laneEnd - LANE_LENGTH - 0.06,
      -hallSide * (LANE_FROM - 0.02),
    ];
    const boothFoot = highest(booth[0], booth[1], 0.05, 0.04);
    post(
      box(0.05, 0.05, 0.04),
      palette.building,
      local(booth[0], boothFoot, booth[1]),
    );
    post(
      box(0.06, 0.008, 0.05),
      palette.dark,
      local(booth[0], boothFoot + 0.05, booth[1]),
    );

    // The pier, low over the water, and a ramp down to it from the apron.
    // Clear of the water by the frame, the piles' caps and a little pile.
    const deck = DECK + FRAME + PILE_CAP + PILES_SHOW;
    const top = Math.max(groundAt(0, 0), deck);
    const drop = top - deck;
    // Long enough to keep to its gradient, up to half the pier.
    const ramp = Math.min(reach / 2, Math.max(RAMP_MIN, drop / RAMP_GRADIENT));
    const tilt = Math.atan2(drop, ramp);
    add(
      box(Math.hypot(ramp, drop), DECK, PIER_WIDTH, 0, 0.4),
      lp.deck,
      local(ramp / 2, (top + deck) / 2 - DECK, 0).multiply(
        new THREE.Matrix4().makeRotationZ(-tilt),
      ),
      plate,
    );
    const span = reach - ramp;
    add(
      box(span, DECK, PIER_WIDTH, 0, 0.4),
      lp.deck,
      local((reach + ramp) / 2, deck - DECK, 0),
      plate,
    );
    const berth = reach - BERTH[0] / 2;
    add(
      box(BERTH[0], DECK, BERTH[1], 0, 0.4),
      lp.deck,
      local(berth, deck - DECK, berthShift),
      plate,
    );
    // A dark frame under the deck's edges, a dashed line down its middle,
    // and on each pile a capped head and a clamp on the edge's face.
    for (const side of [-1, 1])
      add(
        box(span, FRAME, FRAME),
        lp.metal,
        local(
          (reach + ramp) / 2,
          deck - DECK - FRAME,
          side * (PIER_WIDTH / 2 - FRAME / 2),
        ),
        bare,
      );
    for (let x = ramp + DASH; x < reach - BERTH[0]; x += DASH * 2)
      add(box(DASH, 0.002, 0.008), lp.mark, local(x, deck, 0), curved);
    for (let x = ramp + PILE_GAP / 2; x < reach; x += PILE_GAP)
      for (const side of [-1, 1]) {
        const z = (side * PIER_WIDTH) / 2;
        add(
          shaft(PILE_R, PILE_R, deck - DECK - FRAME - PILE_CAP, 8),
          lp.metal,
          local(x, 0, z),
          bare,
        );
        add(
          shaft(PILE_R * 1.6, PILE_R * 1.6, PILE_CAP, 8),
          lp.shell,
          local(x, deck - DECK - FRAME - PILE_CAP, z),
          curved,
        );
        add(
          box(0.024, 0.014, 0.006, 0.002),
          lp.metal,
          local(x, deck - DECK - 0.004, z + side * 0.003),
          bare,
        );
      }
    // A rail down each side and a lamp every few piles.
    for (const side of [-1, 1]) {
      post(
        box(reach - ramp - BERTH[0], RAIL, 0.004),
        palette.dark,
        local(
          (reach - BERTH[0] + ramp) / 2,
          deck,
          side * (PIER_WIDTH / 2 - 0.004),
        ),
      );
      for (let x = ramp + LAMP_GAP / 2; x < reach - BERTH[0]; x += LAMP_GAP) {
        const z = side * (PIER_WIDTH / 2 - 0.01);
        post(
          shaft(0.003, 0.003, PIER_LAMP, 5),
          palette.dark,
          local(x, deck, z),
        );
        post(
          box(0.012, 0.004, 0.008),
          LAMP_LIGHT,
          local(x, deck + PIER_LAMP, z),
        );
      }
    }
    // Mooring posts at the berth's ends, and the gantry that lifts the ramp
    // a ferry's vehicles drive over.
    for (const side of [-1, 1]) {
      post(
        shaft(POST_R, POST_R, deck + POST_UP, 10),
        palette.dark,
        local(berth, 0, berthShift + (side * BERTH[1]) / 2),
      );
      post(
        box(0.03, GANTRY, 0.03),
        palette.dark,
        local(reach - 0.02, deck, side * (PIER_WIDTH / 2 + 0.02)),
      );
    }
    post(
      box(0.03, 0.02, PIER_WIDTH + 0.07),
      palette.accent,
      local(reach - 0.02, deck + GANTRY, 0),
    );
    // A beacon at the berth's corner.
    const beacon =
      berthShift + (berthShift < 0 ? -1 : 1) * (BERTH[1] / 2) * 0.8;
    post(
      shaft(0.006, 0.005, MAST, 6),
      palette.dark,
      local(berth, deck, beacon),
    );
    post(
      shaft(LAMP, LAMP, LAMP * 1.5, 10),
      LAMP_LIGHT,
      local(berth, deck + MAST, beacon),
    );
    // The hall, its long side across the apron, dressed as a town's is.
    const copy = hallKind.geometry.clone();
    // Turned, its length runs across the apron.
    const hallZ = hallSide * HALL_AT[1];
    const hallTop = highest(HALL_AT[0], hallZ, hallKind.d, hallKind.w);
    copy.applyMatrix4(
      local(
        HALL_AT[0],
        hallTop,
        hallZ,
        Math.PI / 2 + (hallSide < 0 ? Math.PI : 0),
      ),
    );
    dress(
      copy,
      1 + (rand() - 0.5) * SHADE_DRIFT,
      liveryFor(rand(), hallKind.model.liveryHeight ?? hallKind.model.height),
    );
    halls.push(copy);
  }
  const paving = parts.build().solid;
  const merged = mergeGeometries([paving, ...halls]);
  for (const kind of hallKinds) kind.geometry.dispose();
  for (const g of [paving, ...halls]) g.dispose();
  if (!merged)
    throw new Error(
      "Ferry terminals cannot merge: the hall's attributes differ from the paving's.",
    );
  const material = landmarkMaterial({ relief: true, globe });
  const mesh = new THREE.Mesh(merged, material);
  mesh.name = FERRY_NAME;
  mesh.raycast = () => {};
  if (globe) bendObject(mesh, globe.radius);
  scene.add(mesh);
  disposables.push(merged, material);
  return { mesh };
}
