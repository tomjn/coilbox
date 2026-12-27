import { useLingui } from "@lingui/react/macro";
import { useEffect } from "react";
import { ImportChallengeForm as SharedImportChallengeForm } from "../../../challenge/ImportChallengeForm";
import { conquestImportIdentity } from "../../../challenge/identity";
import { resolveBranding, useBrandingCatalog } from "../../../content/branding";
import { useUnitsyncScan } from "../../../content/config";
import { useMapEligibility } from "../../../content/mapEligibility";
import { usePreferredTarget } from "../../../play/config";
import { challengeGameRequirement } from "../../../play/gameOffer";
import {
  candidateGames,
  resolveGameByShortname,
} from "../../../play/installedGames";
import { useGameCatalog } from "../../../play/useGameCatalog";
import { getGameMatcher, getProfile } from "../../../profile/profile";
import { conquestSave } from "../../bindings";
import { substitutedMapCount } from "../../challenge";
import {
  refreshGalaxies,
  useConquestState,
  useGalaxies,
} from "../../conquests";
import {
  type ConquestImportSettings,
  decodeConquestImport,
  isHandmadeChallenge,
  loadChallengeMap,
} from "../../handmade/challenge";
import { handmadeConquestDoc, handmadeRun } from "../../handmade/conquest";
import { holdHandmadeChallenge } from "../../handmade/heldChallenge";
import { challengeGalaxyOffThread } from "../../landJobs";
import { mergeConquestNames } from "../../names";

/**
 * Paste a challenge code, resolve it against the recipient's own install, and
 * generate the identical map locally (issue #376). `installedGame` is
 * resolved from the decoded settings, not from the wizard's own game picker,
 * because a challenge names its own game. Wraps the shared
 * `ImportChallengeForm` (issue #2441) with conquest's own decode and finish.
 * Warpath's counterpart is `ImportChallengeForm.tsx`.
 *
 * A game that is not installed is offered for download by the shared form's
 * content gate before `finish` runs (issues #387 and #3368). The gate fetches the
 * name `resolveGameDownload` gives it. The "not installed" error in `finish`
 * only fires if the gate was passed without the game arriving.
 */
export function ConquestImportChallengeForm({
  onImported,
  initialCode,
}: {
  onImported: (id: string) => void;
  /** A confirmed `coilbox://` import code to prefill and run once (issue #388). */
  initialCode?: string;
}) {
  const { t } = useLingui();
  const { target } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const brandingEntries = useBrandingCatalog();
  const gameCatalog = useGameCatalog();
  const { eligible } = useMapEligibility();
  const { galaxies } = useGalaxies();
  const { file } = useConquestState();

  const {
    run: runScan,
    data: scanData,
    loading: scanLoading,
    error: scanError,
  } = scan;
  useEffect(() => {
    if (!scanData && !scanLoading && !scanError) runScan();
  }, [scanData, scanLoading, scanError, runScan]);

  const finish = async (settings: ConquestImportSettings) => {
    const matcher = getGameMatcher();
    const games = (scanData?.games ?? []).filter(
      (g) => !matcher || matcher(g.name),
    );
    // Names and branding only. Which game each battle launches is decided at
    // launch (`decideLaunchGame`), so an ambiguous code is not guessed here.
    const installedGame =
      resolveGameByShortname(settings.game, games) ??
      candidateGames(settings.game, games)[0];
    if (!installedGame) {
      if (scanError) {
        const reason = scanError;
        throw new Error(
          t`The content scan failed, so installed games are not listed: ${reason}`,
        );
      }
      const shortname = settings.game.shortname;
      throw new Error(
        t`This challenge needs "${shortname}", which isn't installed. Install it from Content → Games, then try again.`,
      );
    }

    const maps = eligible(scanData?.maps ?? []).map((m) => ({
      name: m.name,
      width: m.width,
      height: m.height,
    }));

    // A challenge on a hand-made map needs that map installed here, in the
    // version the challenge was made on. Nothing is generated in its place,
    // because that would be a different challenge under the same code.
    if (isHandmadeChallenge(settings)) {
      const checked = await loadChallengeMap(settings.map, installedGame.name);
      if (!checked.ok) throw new Error(checked.message);
      const { map } = checked;
      const mapTitle = map.title;
      const mapId = map.id;
      if (galaxies.some((g) => g.galaxy.id === map.id)) {
        throw new Error(
          t`The hand-made map "${mapTitle}" has the id "${mapId}", which another map in your list already uses, so it cannot be opened. Delete that map on Operations, then import this code again.`,
        );
      }
      if (file.conquests[map.id]) {
        throw new Error(
          t`You already have a conquest on the hand-made map "${mapTitle}", and a map holds one conquest at a time. Abandon that conquest on Operations, then import this code again.`,
        );
      }
      // The conquest starts on the map's own page, once the player has picked
      // a faction there. The seed only picks stand-ins here, for the count of
      // battle maps this install lacks.
      holdHandmadeChallenge(settings);
      const preview = handmadeConquestDoc(
        map,
        handmadeRun(
          map,
          {
            seed: 0,
            fogOfWar: settings.fogOfWar === true,
            threatLevel: settings.threatLevel ?? 0,
            named: settings.nodeMaps,
          },
          maps,
        ),
      );
      return { id: map.id, doc: preview };
    }

    const brandingEntry = resolveBranding(brandingEntries, installedGame);
    const names = mergeConquestNames(
      getProfile().conquest,
      brandingEntry?.conquest,
    );

    const id = `generated-${crypto.randomUUID()}`;
    const doc = await challengeGalaxyOffThread(settings, { maps, names }, id);
    await conquestSave({
      id,
      json: JSON.stringify({ ...doc, importedChallenge: true }),
    });
    await refreshGalaxies();
    return { id, doc };
  };

  return (
    <SharedImportChallengeForm
      helpText={t`Paste a challenge code shared by another player to generate the identical map on your own install. A challenge made on a hand-made map needs that map installed here.`}
      substitutedNote={t`You do not have every map this challenge names. Those locations say which map they should have used.`}
      initialCode={initialCode}
      decode={decodeConquestImport}
      identityOf={conquestImportIdentity}
      buildRequirement={(settings) =>
        challengeGameRequirement(settings.game, gameCatalog)
      }
      finish={finish}
      countSubstitutedMaps={substitutedMapCount}
      onImported={onImported}
    />
  );
}
