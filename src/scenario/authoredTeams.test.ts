import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { compileScenario } from "./compile";
import { parseScenario } from "./model";
import {
  addStartUnit,
  setTeamAmount,
  setTeamNoCommander,
} from "./pages/components/teams";

const FIXTURES = join(__dirname, "fixtures");

/**
 * The mission `scripts/mission-sf-proof.sh` plays on Splinter Faction has a
 * `teams` block that was typed into its document by hand. This makes the block
 * again the way the start conditions section of the editor does, so what the
 * engine proves about that mission holds for what an author would get (issue
 * #899).
 */
it("the editor writes the mission that is played on Splinter Faction", () => {
  const raw = JSON.parse(readFileSync(join(FIXTURES, "splinter.json"), "utf8"));
  // The document as a fresh scenario has it, before an author sets a start.
  raw.teams = {};
  let scenario = parseScenario(raw);
  if (!scenario) throw new Error("splinter.json is not a valid scenario");
  expect(scenario.teams).toEqual({});

  // The clicks, in the order an author makes them. The mission owns both starts,
  // so the game spawns no commander and runs no pre-game phase.
  scenario = addStartUnit(scenario, "player", "fedengineer_up1");
  scenario = setTeamAmount(scenario, "player", "resources", "metal", 750);
  scenario = setTeamAmount(scenario, "player", "resources", "energy", 750);
  scenario = setTeamNoCommander(scenario, "player", true);
  scenario = setTeamAmount(scenario, "enemy", "resources", "metal", 100);
  scenario = setTeamAmount(scenario, "enemy", "resources", "energy", 100);
  scenario = setTeamNoCommander(scenario, "enemy", true);

  expect(compileScenario(scenario)).toBe(
    readFileSync(join(FIXTURES, "missions/splinter/mission.lua"), "utf8"),
  );
});
