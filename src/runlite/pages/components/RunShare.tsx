import { useLingui } from "@lingui/react/macro";
import { save } from "@tauri-apps/plugin-dialog";
import { challengeExport } from "@/challenge/bindings";
import { ChallengeShare } from "@/challenge/ChallengeShare";
import { runIdentity } from "@/challenge/identity";
import {
  encodeWarpathChallenge,
  encodeWarpathChallengeFile,
} from "../../challenge";
import type { RogueliteRun } from "../../model";

/** The challenge code for a warpath run, and a file to share it by. */
export function RunChallengeShare({ run }: { run: RogueliteRun }) {
  const { t } = useLingui();
  const exportChallengeFile = async () => {
    const dest = await save({
      title: t`Export challenge`,
      defaultPath: `${run.settings.game.shortname || "warpath"}-challenge.json`,
      filters: [{ name: t`Coilbox challenge`, extensions: ["json"] }],
    });
    if (!dest) return;
    await challengeExport({ text: encodeWarpathChallengeFile(run), dest });
  };
  return (
    <ChallengeShare
      identity={runIdentity(run)}
      code={encodeWarpathChallenge(run)}
      title={run.name}
      helpText={t`Anyone who pastes this code into Import challenge (needs the same game installed) plays the identical warpath, so results are directly comparable.`}
      onExportFile={exportChallengeFile}
    />
  );
}
