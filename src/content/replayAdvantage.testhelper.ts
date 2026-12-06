import type { MatchStats } from "./bindings";
import { battlesFile } from "./replayBattles.testhelper";

/**
 * Six advantage samples of the Splinter Faction match on Altair Crossing,
 * samples 58 to 63 of its version 8 stats file, with the file's largest key
 * moment, which is in battle 1. The second moment, with no battle, is added.
 */
export const advantageFile = (): MatchStats => ({
  ...battlesFile(),
  firstFrame: 8700,
  lastFrame: 9450,
  advantageRules: {
    step: 150,
    stretch: 1800,
    moments: 5,
    minSwing: 500,
    minArmy: 2000,
  },
  advantage: {
    sides: [0, 1],
    teams: [[0], [1]],
    army: [
      [5397, 5085, 5391, 5135, 5775, 6254],
      [4603, 4915, 4609, 4865, 4225, 3746],
    ],
    economy: [
      [5094, 5094, 4954, 4821, 4821, 4821],
      [4906, 4906, 5046, 5179, 5179, 5179],
    ],
    metalIncome: [
      [6318, 6002, 5715, 5582, 5455, 5455],
      [3682, 3998, 4285, 4418, 4545, 4545],
    ],
    energyIncome: [
      [5769, 5909, 5420, 5228, 5267, 5183],
      [4231, 4091, 4580, 4772, 4733, 4817],
    ],
  },
  keyMoments: {
    frame: [9300, 8850],
    start: [8850, 8700],
    end: [10650, 10500],
    side: [0, 1],
    swing: [1756, 550],
    battle: [1, null],
  },
});

/** The same match from a track before recorder version 4, with no income. */
export const advantageFileWithoutIncome = (): MatchStats => {
  const file = advantageFile();
  if (file.advantage) {
    delete file.advantage.metalIncome;
    delete file.advantage.energyIncome;
  }
  file.recorderVersion = 3;
  file.missing = ["advantage.metalIncome", "advantage.energyIncome"];
  return file;
};
