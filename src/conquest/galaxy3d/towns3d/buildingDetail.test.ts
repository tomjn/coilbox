import type * as THREE from "three";
import { describe, expect, it } from "vitest";
import { ELMO, STOREY } from "../landmarks/facade";
import { townPalette } from "../landmarks/palettes";
import type { Detail } from "./buildingDetail";
import { buildModel } from "./buildings";
import { model, OPEN_TOWN } from "./openTown";
import { OPEN_TOWN_DETAIL } from "./openTownDetail";
import { OPEN_TOWN_TALL } from "./openTownTall";
import { column, rect } from "./parts";

const W = 0.21;
const EPS = 1e-5;

/** A model of one mass, `finish`, from the ground to four storeys, in a lot `W` square. */
const block = (finish: "wall" | "ribs", detail: Detail) =>
  buildModel(
    model(`test-${finish}`, [1, 1], 6 * STOREY, (t, w, d) =>
      t[finish](column(rect(w, d), 0, 4 * STOREY)),
    ),
    W,
    W,
    townPalette(),
    detail,
  );

/** The vertices standing out from the mass's walls by more than `by`. */
const proud = (g: THREE.BufferGeometry, by: number) => {
  const pos = g.getAttribute("position");
  const out: [number, number, number, number][] = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const past = Math.max(Math.abs(x), Math.abs(z)) - W / 2;
    if (past > by - EPS) out.push([x, pos.getY(i), z, past]);
  }
  return out;
};

describe("close detail", () => {
  it("hangs a canopy over the ground storey of a close building and not a town one", () => {
    const close = proud(block("wall", "close"), 5 * ELMO);
    expect(
      close.some(
        ([, y, , past]) =>
          Math.abs(y - 44 * ELMO) < EPS && Math.abs(past - 6 * ELMO) < EPS,
      ),
    ).toBe(true);
    expect(proud(block("wall", "town"), EPS)).toEqual([]);
  });

  it("gives a building one entrance, a door under a deeper canopy", () => {
    const g = block("wall", "close");
    const kind = g.getAttribute("kind");
    const pos = g.getAttribute("position");
    const door: number[] = [];
    for (let i = 0; i < pos.count; i++)
      if (kind.getX(i) === 13 && pos.getY(i) < 33 * ELMO) door.push(i);
    expect(door.length).toBeGreaterThan(0);
    const xs = door.map((i) => pos.getX(i));
    const zs = door.map((i) => pos.getZ(i));
    const wide = Math.max(
      Math.max(...xs) - Math.min(...xs),
      Math.max(...zs) - Math.min(...zs),
    );
    expect(wide).toBeCloseTo(16 * ELMO, 6);
    // Its canopy stands out further than the canopy along the rest of the wall.
    expect(proud(g, 7 * ELMO).length).toBeGreaterThan(0);
  });

  it("stands piers up a ribbed mass, a little apart", () => {
    const tops = proud(block("ribs", "close"), 3 * ELMO - EPS).filter(
      ([, y, , past]) =>
        // A pier stops where the mass's bevelled head begins.
        Math.abs(y - (4 * STOREY - 2 * ELMO)) < EPS &&
        Math.abs(past - 3 * ELMO) < EPS,
    );
    // Four faces 0.21 wide, which is 107 elmos, have mullions every 16 from
    // 5.5 in. Piers stand on every other one short of the corners, two to a
    // face, and each pier's outer face has two corners.
    const along = new Set(
      tops.map(([x, , z]) => `${Math.round(x / ELMO)},${Math.round(z / ELMO)}`),
    );
    expect(along.size).toBe(4 * 2 * 2);
  });

  it("stands no lone pier on a face too short for two", () => {
    // A ribbed mass 75 elmos across, as a court's wing is.
    const g = buildModel(
      model("test-wing", [1, 1], 6 * STOREY, (t) =>
        t.ribs(column(rect(75 * ELMO, 75 * ELMO), 0, 4 * STOREY)),
      ),
      W,
      W,
      townPalette(),
      "close",
    );
    const kind = g.getAttribute("kind");
    const pos = g.getAttribute("position");
    for (let i = 0; i < pos.count; i++)
      if (kind.getX(i) === 13 && pos.getY(i) > STOREY)
        expect(
          Math.max(Math.abs(pos.getX(i)), Math.abs(pos.getZ(i))),
        ).toBeLessThanOrEqual((75 * ELMO) / 2 + EPS);
  });

  it("puts no canopy on a one-storey podium, and no piers on a ribbed mass without windows", () => {
    const podium = buildModel(
      model("test-podium", [1, 1], 4 * STOREY, (t, w, d) =>
        t.wall(column(rect(w, d), 0, STOREY)),
      ),
      W,
      W,
      townPalette(),
      "close",
    );
    expect(proud(podium, 5 * ELMO)).toEqual([]);
    const fin = buildModel(
      model("test-fin", [1, 1], 6 * STOREY, (t, w) =>
        t.ribs(column(rect(0.5 * STOREY, w), 0, 4 * STOREY)),
      ),
      W,
      W,
      townPalette(),
      "close",
    );
    const pos = fin.getAttribute("position");
    for (let i = 0; i < pos.count; i++)
      expect(Math.abs(pos.getX(i))).toBeLessThanOrEqual(0.25 * STOREY + EPS);
  });

  it("bevels the top edge of a mass with windows close up, and leaves it square far off", () => {
    /** How far out the vertices at the mass's top reach. */
    const reach = (detail: Detail) => {
      const pos = block("wall", detail).getAttribute("position");
      let most = 0;
      for (let i = 0; i < pos.count; i++)
        if (Math.abs(pos.getY(i) - 4 * STOREY) < EPS)
          most = Math.max(most, Math.abs(pos.getX(i)), Math.abs(pos.getZ(i)));
      return most;
    };
    expect(reach("town")).toBeCloseTo(W / 2, 6);
    expect(reach("close")).toBeCloseTo(W / 2 - 3 * ELMO, 6);
  });

  it("bevels the foot of a mass that stands clear of the ground", () => {
    const g = buildModel(
      model("test-float", [1, 1], 6 * STOREY, (t, w, d) => {
        t.dark(column(rect(0.3 * w, 0.3 * d), 0, 4 * STOREY));
        t.wall(column(rect(w, d), 2 * STOREY, 4 * STOREY));
      }),
      W,
      W,
      townPalette(),
      "close",
    );
    const pos = g.getAttribute("position");
    let most = 0;
    for (let i = 0; i < pos.count; i++)
      if (Math.abs(pos.getY(i) - 2 * STOREY) < EPS)
        most = Math.max(most, Math.abs(pos.getX(i)), Math.abs(pos.getZ(i)));
    expect(most).toBeCloseTo(W / 2 - 3 * ELMO, 6);
  });

  it("adds nothing at town detail", () => {
    const counts = Object.fromEntries(
      [...OPEN_TOWN, ...OPEN_TOWN_TALL, ...OPEN_TOWN_DETAIL].map((m) => [
        m.id,
        buildModel(m, W, W, townPalette(), "town").getAttribute("position")
          .count / 3,
      ]),
    );
    expect(counts).toMatchSnapshot();
  });
});
