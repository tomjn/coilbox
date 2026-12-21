import { useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { open } from "@tauri-apps/plugin-dialog";
import { MapPlus } from "lucide-react";
import { useState } from "react";
import { ChallengeCodeInput } from "../../../challenge/ChallengeCodeInput";
import { challengeMode } from "../../../challenge/challengeMode";
import { challengeDecodeErrorMessage } from "../../../challenge/code";
import { pickChallengeFile } from "../../../challenge/pickChallengeFile";
import { codeFromPaste } from "../../../challenge/record";
import { decodeConquestImport } from "../../../conquest/handmade/challenge";
import { ConquestImportChallengeForm } from "../../../conquest/pages/components/ConquestImportChallengeForm";
import { ImportMapForm } from "../../../conquest/pages/components/ImportMapForm";
import { nextDrawerKey } from "../../../general/drawerKey";
import { decodeWarpathChallenge } from "../../../runlite/challenge";
import { ImportChallengeForm as WarpathImportChallengeForm } from "../../../runlite/pages/components/ImportChallengeForm";

type Mode = "conquest" | "warpath";

type Step =
  | { at: "enter" }
  /** The mode's own importer, given the code to run. */
  | { at: "challenge"; mode: Mode; code: string; key: number }
  | { at: "map"; zipPath: string; key: number };

/**
 * The Import drawer (issue #6368): a challenge code or file of either mode, or
 * a map zip. The code's own `payload.mode` picks the importer, so the player
 * does not need to know which mode a code is for. What each importer does
 * after reading the code is unchanged.
 */
export function ImportForm({
  hidden,
  initialCode,
  onImported,
  onOpenMap,
  onClose,
}: {
  /** The modes this distribution does not offer. */
  hidden: { conquest: boolean; warpath: boolean };
  /** A confirmed `coilbox://import` code to fill in and run once. */
  initialCode?: string;
  /** A challenge was imported as this mode's operation `id`. */
  onImported: (mode: Mode, id: string) => void;
  onOpenMap: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const [step, setStep] = useState<Step>({ at: "enter" });

  /** Work out the code's mode and hand it to that mode's importer. */
  const readCode = async (pasted: string) => {
    // A shared code may carry a line of text under it, which is not part of it.
    const code = codeFromPaste(pasted);
    const mode = challengeMode(code);
    if (mode === "conquest" && hidden.conquest) {
      throw new Error(
        t`This challenge is for Conquest, and this copy of coilbox does not offer Conquest.`,
      );
    }
    if (mode === "warpath" && hidden.warpath) {
      throw new Error(
        t`This challenge is for Warpath, and this copy of coilbox does not offer Warpath.`,
      );
    }
    if (!mode) {
      // Not a challenge. The first mode on offer says so, as it always has.
      const result = hidden.conquest
        ? decodeWarpathChallenge(code)
        : decodeConquestImport(code);
      throw new Error(
        challengeDecodeErrorMessage(
          result.ok ? "unknown-format" : result.error,
        ),
      );
    }
    // A fresh form every time, because the last one may still be mounted and
    // would keep the code it already ran (issue #1395).
    setStep({ at: "challenge", mode, code, key: nextDrawerKey() });
  };

  const pickMapZip = async () => {
    const zipPath = await open({
      title: t`Import map`,
      multiple: false,
      filters: [{ name: t`Hand-made map`, extensions: ["zip"] }],
    });
    if (typeof zipPath !== "string") return;
    setStep({ at: "map", zipPath, key: nextDrawerKey() });
  };

  if (step.at === "map") {
    return (
      <ImportMapForm
        key={step.key}
        zipPath={step.zipPath}
        onClose={onClose}
        onOpenMap={onOpenMap}
      />
    );
  }
  if (step.at === "challenge") {
    return step.mode === "conquest" ? (
      <ConquestImportChallengeForm
        key={step.key}
        initialCode={step.code}
        onImported={(id) => onImported("conquest", id)}
      />
    ) : (
      <WarpathImportChallengeForm
        key={step.key}
        initialCode={step.code}
        onImported={(id) => onImported("warpath", id)}
      />
    );
  }
  return (
    <>
      <ChallengeCodeInput
        initialCode={initialCode}
        onImport={readCode}
        onPickFile={pickChallengeFile}
      />
      {!(hidden.conquest && hidden.warpath) && (
        <div className="border-t p-4">
          <Button variant="outline" className="w-full" onClick={pickMapZip}>
            <MapPlus className="mr-1.5 size-4" aria-hidden />
            {t`Import a map zip…`}
          </Button>
        </div>
      )}
    </>
  );
}
