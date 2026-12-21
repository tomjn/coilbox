import { Trans, useLingui } from "@lingui/react/macro";
import { save } from "@tauri-apps/plugin-dialog";
import { challengeExport } from "../../../challenge/bindings";
import { ChallengeShare } from "../../../challenge/ChallengeShare";
import { galaxyIdentity } from "../../../challenge/identity";
import { ErrorBanner } from "../../../content/pages/components/states";
import {
  encodeConquestChallenge,
  encodeConquestChallengeFile,
} from "../../challenge";
import {
  encodeHandmadeChallenge,
  encodeHandmadeChallengeFile,
} from "../../handmade/challenge";
import { handmadeConquestDoc, readHandmadeRun } from "../../handmade/conquest";
import type { HandmadeMapSummary } from "../../handmade/library";
import { useHandmadeMap } from "../../handmade/useHandmadeMaps";
import type { ConquestState, GalaxyDoc } from "../../model";
import { MapErrorList } from "./MapErrorList";

/**
 * The challenge code for a conquest on a hand-made map. The card is drawn
 * from the manifest alone, so the map is read here, when the code is asked
 * for: its fingerprint comes from the read.
 */
export function HandmadeChallengeShare({
  map,
  state,
}: {
  map: HandmadeMapSummary;
  state: ConquestState;
}) {
  const { t } = useLingui();
  const { loading, result, failure } = useHandmadeMap(map.id);
  if (loading) {
    return (
      <p className="p-4 text-sm text-muted-foreground">
        <Trans>Reading the map…</Trans>
      </p>
    );
  }
  const run = readHandmadeRun(state);
  const mapTitle = map.title;
  if (!result?.ok || !run) {
    return (
      <div className="flex flex-col gap-2 p-4">
        <ErrorBanner
          message={`${t`No challenge code can be made, because the map "${mapTitle}" could not be read.`}${failure ? ` ${failure}` : ""}`}
        />
        {result && !result.ok && <MapErrorList errors={result.errors} />}
      </div>
    );
  }
  const galaxy = handmadeConquestDoc(result.doc, run);
  const exportChallengeFile = async () => {
    const fileText = encodeHandmadeChallengeFile(galaxy);
    if (!fileText) return;
    const dest = await save({
      title: t`Export challenge`,
      defaultPath: `${galaxy.title || "challenge"}.json`,
      filters: [{ name: t`Coilbox challenge`, extensions: ["json"] }],
    });
    if (!dest) return;
    await challengeExport({ text: fileText, dest });
  };
  return (
    <ChallengeShare
      identity={galaxyIdentity(galaxy)}
      code={encodeHandmadeChallenge(galaxy) ?? ""}
      title={galaxy.title}
      helpText={t`Anyone who pastes this code into Import challenge plays this map with the same settings, so results are directly comparable. They need the same game and the same version of this map installed. The code does not carry the map.`}
      onExportFile={exportChallengeFile}
    />
  );
}

/**
 * The challenge code for a generated map. Only a procedurally generated map
 * carries the seed a code needs (issue #376), so a bundled map has none and
 * `encodeConquestChallenge` says so with null.
 */
export function GalaxyChallengeShare({
  galaxy,
  title,
}: {
  galaxy: GalaxyDoc;
  title: string;
}) {
  const { t } = useLingui();
  const exportChallengeFile = async () => {
    const fileText = encodeConquestChallengeFile(galaxy);
    if (!fileText) return;
    const dest = await save({
      title: t`Export challenge`,
      defaultPath: `${title || "challenge"}.json`,
      filters: [{ name: t`Coilbox challenge`, extensions: ["json"] }],
    });
    if (!dest) return;
    await challengeExport({ text: fileText, dest });
  };
  return (
    <ChallengeShare
      identity={galaxyIdentity(galaxy)}
      code={encodeConquestChallenge(galaxy) ?? ""}
      title={title}
      helpText={t`Anyone who pastes this code into Import challenge (needs the same game installed) plays the identical map, so results are directly comparable.`}
      onExportFile={exportChallengeFile}
    />
  );
}
