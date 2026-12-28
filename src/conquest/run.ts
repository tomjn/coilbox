import { t } from "@lingui/core/macro";
import { useCallback, useMemo, useState } from "react";
import type { UnitsOwner } from "../campaign/units";
import type { SkirmishAi } from "../content/bindings";
import type { ReplayProvenance } from "../content/replayUserState";
import type { SkirmishDraft } from "../play/drafts";
import type { GameAiConfig } from "../play/gameAi";
import type { GameChoice, InstalledGame } from "../play/installedGames";
import {
  conquestScenarioDifficulty,
  scenarioLevel,
} from "../play/scenarioDifficulty";
import { PLAYER_NAME, useBattleRun } from "../play/useBattleRun";
import { getCachedConquestState, useConquestState } from "./conquests";
import { conquestGameRef, withGameChoice } from "./gameChoice";
import { scenarioToPlay, withScenarioWon } from "./handmade/conquest";
import {
  type ConquestState,
  type GalaxyDoc,
  type GalaxyNode,
  reconcileState,
} from "./model";
import { advanceAfterBattle } from "./rules";
import { synthesizeBattle } from "./synthesize";

export type { BattleRequirement, BattleRunPhase } from "../play/useBattleRun";

/**
 * Drive one strategic battle: resolve the launch target and the galaxy's game
 * (newest installed version of its shortname), synthesize the skirmish for
 * the contested node, launch, detect the outcome from the replay (manual
 * prompt on ambiguity), then advance the conquest state through the full
 * post-battle pipeline and persist it.
 *
 * The launch/detect/manual-prompt state machine itself is
 * `play/useBattleRun`, shared with warpath's `useRunEncounter`. Only the
 * conquest-specific pieces (the disabled-unit-only snapshot, and advancing
 * through `advanceAfterBattle`) live here.
 *
 * A location on a hand-made map can name a scenario. The player's first attack
 * there plays it in place of the skirmish, through the launch a campaign
 * mission uses, and a win is recorded so it is not played twice. A defence of
 * that location, and any attack after the win, is a skirmish on the scenario's
 * map. See `scenarioToPlay`.
 */
export function useConquestBattleRun(
  galaxy: GalaxyDoc,
  state: ConquestState | undefined,
  node: GalaxyNode | undefined,
  liveMode: "attack" | "defend",
) {
  const { saveFor } = useConquestState();
  // The mode the battle was started in and who it was against. Both follow the
  // conquest as it is now until then. A won attack makes the location the
  // player's, and a defence turns into an attack once its incursion is gone.
  const [begun, setBegun] = useState<{
    mode: "attack" | "defend";
    enemyFactionId: string | undefined;
  } | null>(null);
  const mode = begun?.mode ?? liveMode;
  const enemyFactionId = begun
    ? begun.enemyFactionId
    : mode === "defend"
      ? state?.incursions.find((i) => i.nodeId === node?.id)?.factionId
      : node && state?.owners[node.id];
  const scenario =
    state && node ? scenarioToPlay(state, node, mode) : undefined;

  // The node battle as a launchable skirmish snapshot: the synthesized roster
  // plus the node's disabled-unit restrictions, so "Save as preset" and the
  // live launch capture exactly the same fight. Conquest has no per-team perks.
  const snapshot = useCallback(
    (
      installedGame: InstalledGame,
      ais: SkirmishAi[],
      aiConfig: GameAiConfig | undefined,
    ): SkirmishDraft | null => {
      if (!state || !node) return null;
      const draft = synthesizeBattle(galaxy, state, node.id, mode, {
        playerName: PLAYER_NAME,
        gameName: installedGame.name,
        ais,
        aiConfig,
      });
      if (!draft) return null;
      const disabledUnits = node.battle.disabledUnits;
      return disabledUnits && disabledUnits.length > 0
        ? { ...draft, restrictions: { disabledUnits } }
        : draft;
    },
    [galaxy, state, node, mode],
  );

  // Only ever invoked once `hasDomainState` (below) has gated on `state` and
  // `node` both being present, so the guard here is defensive rather than a
  // reachable path. It also lets TypeScript narrow past the two `| undefined`s.
  const resolveOutcome = useCallback(
    (outcome: "victory" | "defeat"): ConquestState => {
      if (!state || !node) {
        throw new Error("resolveOutcome called before state/node were ready");
      }
      // The conquest as it is now. A battle takes a while, and the player can
      // have ended turns or given the conquest up since it began.
      const saved = getCachedConquestState(galaxy.id);
      if (!saved || saved.seed !== state.seed || saved.status !== "active") {
        throw new Error(
          t`This conquest is over, so the battle was not counted.`,
        );
      }
      const now = reconcileState(galaxy, saved);
      const next = advanceAfterBattle(galaxy, now, node.id, mode, outcome);
      // Only a win retires the scenario. After a defeat it is still there to
      // be tried again.
      return scenario && outcome === "victory"
        ? withScenarioWon(next, node.id)
        : next;
    },
    [galaxy, state, node, mode, scenario],
  );

  const persist = useCallback(
    (next: ConquestState) => saveFor(galaxy.id, next),
    [saveFor, galaxy.id],
  );

  const storedWith = useCallback(
    (failed: ConquestState): ConquestState | undefined => {
      const saved = getCachedConquestState(galaxy.id);
      const battle = failed.history.at(-1);
      const held =
        saved?.seed === failed.seed &&
        saved.history.some(
          (h) =>
            h.turn === battle?.turn &&
            h.nodeId === battle.nodeId &&
            h.mode === battle.mode &&
            h.outcome === battle.outcome,
        );
      return held ? saved : undefined;
    },
    [galaxy.id],
  );

  // The player's answer about which game the run uses is saved on its state.
  const onGameChoice = useCallback(
    async (choice: GameChoice) => {
      if (!state) return;
      await saveFor(galaxy.id, withGameChoice(state, choice));
    },
    [saveFor, galaxy.id, state],
  );

  const provenance: ReplayProvenance = {
    mode: "conquest",
    galaxyId: galaxy.id,
    nodeId: node?.id,
  };

  // A scenario is set on its own map whatever the location's battle says: a
  // map swapped in for an excluded one applies to the skirmish only.
  const mapName = scenario?.doc.setup.mapName ?? node?.battle.mapName ?? "";

  // The level comes from the threat level the conquest was started at and the
  // location's own difficulty (issue #3593). Only a hand-made map has scenario
  // locations, and its conquest saves the threat level in `handmade`.
  const scenarioDifficulty = scenarioLevel(scenario?.doc, () =>
    conquestScenarioDifficulty(
      state?.handmade?.threatLevel ?? 0,
      node?.difficulty ?? 0,
    ),
  );

  // The builder units the conquest began with (issue #4518).
  const units = useMemo(
    (): UnitsOwner | undefined =>
      state?.units
        ? { scope: "conquest", id: galaxy.id, units: state.units }
        : undefined,
    [galaxy.id, state?.units],
  );

  const battle = useBattleRun<ConquestState>({
    launchMode: "conquest",
    screen: `/operations/conquest/${encodeURIComponent(galaxy.id)}`,
    gameRef: conquestGameRef(galaxy, state),
    declinedGameUpdate: state?.declinedGameUpdate,
    onGameChoice,
    mapName,
    canStartExtra: !!state && !!node && state.status === "active",
    hasDomainState: !!state && !!node,
    snapshot,
    resolveOutcome,
    persist,
    storedWith,
    provenance,
    scenario,
    scenarioDifficulty,
    units,
  });
  const { start: startBattle } = battle;
  const start = useCallback(async () => {
    setBegun({ mode, enemyFactionId });
    await startBattle();
  }, [mode, enemyFactionId, startBattle]);

  return {
    ...battle,
    start,
    /** Whether this battle is an attack or a defence, fixed once it starts. */
    mode,
    /** The faction fought, fixed with `mode`. It names no faction for a location
     * nobody owns. */
    enemyFactionId,
    /** The scenario this fight plays, or undefined for a skirmish. */
    scenario: scenario?.doc,
    /** The level the scenario plays at, or undefined when it has none. */
    scenarioDifficulty,
    /** The map the fight is on. */
    mapName,
  };
}
