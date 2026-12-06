import type { MatchStats } from "./bindings";

/**
 * The first two battles of a Splinter Faction match on Altair Crossing, cut
 * from its version 8 stats file with three unit types each. Team 2 is a team
 * the roster puts on no side, added to the second battle.
 */
export const battlesFile = (): MatchStats => ({
  statsVersion: 8,
  gameId: "a".repeat(32),
  loggerVersion: 1,
  recorderVersion: 8,
  framesPerSecond: 30,
  firstFrame: 0,
  lastFrame: 17117,
  missing: [],
  unitTypes: {
    name: ["commander", "raider", "tank"],
    class: ["builder", "offence", "offence"],
    metal: [1000, 60, 200],
    energy: [2000, 300, 900],
    icon: [null, null, null],
  },
  battleRules: {
    damageFrames: 450,
    cell: 384,
    quietFrames: 900,
    minCellDamage: 2000,
    minDeaths: 2,
    margin: 256,
    presenceFrames: 150,
    sampleStep: 30,
  },
  battles: {
    start: [4500, 8100],
    end: [7199, 12599],
    minX: [1600, 1568],
    minZ: [1904, 1536],
    maxX: [2288, 3952],
    maxZ: [2400, 3456],
    wreckMetal: [12, 40],
    teams: {
      battle: [0, 0, 1, 1, 1],
      team: [0, 1, 0, 1, 2],
      lost: [13, 10, 34, 60, 0],
      lostMetal: [1254, 906, 3225, 6521, 0],
      lostEnergy: [3762, 2718, 9675, 18600, 0],
      damageDealt: [2058, 2280, 22769, 7618, 500],
      damageTaken: [2280, 2058, 7618, 22769, 0],
      present: [16, 17, 66, 90, 0],
      presentMetal: [1859, 1415, 7893, 9697, 0],
      presentEnergy: [5577, 4133, 25970, 29306, 0],
    },
    types: {
      battle: [0, 0, 0, 0, 1, 1],
      team: [0, 0, 1, 1, 0, 1],
      type: [1, 2, 1, 0, 2, 1],
      lost: [3, 3, 2, 0, 5, 9],
      present: [3, 4, 3, 1, 6, 12],
    },
  },
});
