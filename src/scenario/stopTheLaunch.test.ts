/** The sample mission on the sample map Canyon Base (issue #7511). The docs offer it. */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { gridOf } from "@/mapconv/roomDraw";
import { DROP, SOLID } from "@/mapconv/roomGrid";
import { loadSample, SAMPLE_NAMES } from "@/mapconv/samples";
import { scenarioMissionValue } from "./compile";
import type { MapRooms } from "./mapRooms";
import { parseScenario, type Scenario } from "./model";
import { encodeScenarioExport, readScenarioExport } from "./transfer";
import { validateMission } from "./validate";

vi.mock("./bindings", () => ({ scenarioReadMission: vi.fn() }));

const FIXTURES = join(__dirname, "fixtures");
const EXPORT = "../../docs/public/scenarios/stop-the-launch.json";

function mission(): Scenario {
  const text = readFileSync(join(FIXTURES, "stop-the-launch.json"), "utf8");
  const scenario = parseScenario(JSON.parse(text));
  if (!scenario) throw new Error("stop-the-launch.json is not a scenario");
  return scenario;
}

/** Canyon Base as its `mapconfig/coilbox_rooms.lua` has it. */
async function canyonBase() {
  const { doc, width, height } = await loadSample("canyon");
  if (!doc.rooms) throw new Error("no rooms");
  const size = { width: width * 512, height: height * 512 };
  const { across, down, state, doors } = gridOf(doc.rooms, size);
  const row = (n: number) =>
    Array.from(state.slice(n * across * 4, (n + 1) * across * 4), (one) =>
      one === SOLID ? "s" : one === DROP ? "d" : ".",
    ).join("");
  const rooms: MapRooms = {
    ...{ deformable: true, across, down },
    rows: Array.from({ length: down }, (_, n) => row(n)),
    doors: doors.map(({ id, from, to, state: is, clear }) => ({
      ...{ id, x1: from.x, z1: from.z, x2: to.x, z2: to.z },
      ...{ state: is, clear },
    })),
  };
  return { size, rooms };
}

it("has nothing wrong on Canyon Base, and uses doors that are there", async () => {
  const { size, rooms } = await canyonBase();
  const value = scenarioMissionValue(mission());
  expect(validateMission(value, size, undefined, undefined, rooms)).toEqual([]);
  const ids = rooms.doors.map(({ id }) => id);
  for (const { door } of mission().doors ?? []) expect(ids).toContain(door);
  // The checks do see the rooms.
  const none = { ...rooms, doors: [] };
  const found = validateMission(value, size, undefined, undefined, none);
  expect(found.length).toBeGreaterThan(0);
});

it("puts every unit on a floor or on the land", async () => {
  const { rooms } = await canyonBase();
  const { groups, actors } = mission();
  for (const { id, pos } of [...groups, ...actors])
    for (const [x, z] of [
      [-96, -96],
      [96, -96],
      [96, 96],
      [-96, 96],
    ]) {
      const column = Math.floor((pos.x + x) / 64) * 4;
      const row = rooms.rows[Math.floor((pos.z + z) / 64)];
      expect(row.slice(column, column + 4), id).toBe("....");
    }
});

it("plays on the map that the sample is called", () => {
  expect(mission().setup.mapName).toBe(`${SAMPLE_NAMES.canyon} 1.0`);
});

it("is the mission that the docs offer, or run `bun scripts/build-jericho-export.mjs`", () => {
  const text = readFileSync(join(__dirname, EXPORT), "utf8");
  const read = readScenarioExport(text);
  expect(read.ok && read.payload.scenario).toEqual(mission());
  const fresh = encodeScenarioExport({ scenario: mission(), media: {} });
  expect(JSON.parse(text)).toEqual(JSON.parse(fresh));
});
