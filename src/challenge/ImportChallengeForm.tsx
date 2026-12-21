import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { open } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import { describeError } from "@/i18n/uiError";
import { identify } from "../container/container";
import { rememberCarriedShortname } from "../container/shortnames";
import { ResolveContentGate } from "../content/pages/components/ResolveContentDrawer";
import type { ContentRequirement } from "../content/resolveContent";
import { notify } from "../notify/notify";
import type { PlayTarget } from "../play/config";
import { usePreferredTarget } from "../play/config";
import { challengeImport } from "./bindings";
import { ChallengeCodeInput } from "./ChallengeCodeInput";
import {
  type ChallengeDecodeResult,
  challengeDecodeErrorMessage,
} from "./code";
import { ImportedCodeRecord } from "./ImportedCodeRecord";
import { ImportHoldDrawer } from "./ImportHoldDrawer";
import { ImportHold } from "./importHold";
import { codeFromPaste } from "./record";

/**
 * Paste a challenge code, resolve it against the recipient's own install, and
 * generate the identical thing locally (issue #376), offering to download the
 * challenge's game first if it isn't installed (issue #387). Shared by
 * conquest's `ConquestImportChallengeForm.tsx` and warpath's `ImportChallengeForm.tsx`
 * (issue #2441): both wrap this with their own `decode` and `finish`, which is
 * where a galaxy and a run genuinely stop looking alike (branding and map
 * names for one, a commander build graph and a skirmish AI pick for the
 * other).
 */
export function ImportChallengeForm<TSettings, TDoc>({
  helpText,
  /** What a substituted map replaced, for the notify body, e.g. "systems" or
   * "encounters" (issue #1393). */
  substitutedNoun,
  initialCode,
  decode,
  identityOf,
  buildRequirement,
  finish,
  countSubstitutedMaps,
  onImported,
}: {
  helpText: string;
  /** The challenge's identity (see `./identity.ts`), to show your own best
   * result for the code pasted in the box. */
  identityOf: (settings: TSettings) => string;
  substitutedNoun: string;
  /** A confirmed `coilbox://` import code to prefill and run once (issue #388). */
  initialCode?: string;
  decode: (code: string) => ChallengeDecodeResult<TSettings>;
  /** Best-effort match for the resolve gate (issue #387). */
  buildRequirement: (settings: TSettings) => ContentRequirement;
  /** Resolve the installed game, generate, save, and return the new id plus
   * the saved doc (for the substituted-map count below). Throws to report a
   * missing install or a generation failure back through the drawer. Throws an
   * `ImportHold` to stop before saving and ask the player (issue #3488), and
   * is called again with `accepted` once they choose to create it anyway. */
  finish: (
    settings: TSettings,
    target: PlayTarget,
    accepted: boolean,
  ) => Promise<{ id: string; doc: TDoc }>;
  countSubstitutedMaps: (doc: TDoc) => number;
  onImported: (id: string) => void;
}) {
  const { t } = useLingui();
  const { target, loading: targetLoading } = usePreferredTarget();
  const [pending, setPending] = useState<TSettings | null>(null);

  const [held, setHeld] = useState<{
    settings: TSettings;
    hold: ImportHold;
  } | null>(null);
  const [holdBusy, setHoldBusy] = useState(false);
  const [holdError, setHoldError] = useState<string | null>(null);

  /** Returns false when `finish` stopped to ask the player, true once imported. */
  const runFinish = async (
    settings: TSettings,
    accepted = false,
  ): Promise<boolean> => {
    if (!target) throw new Error(t`Install an engine first.`);
    let saved: { id: string; doc: TDoc };
    try {
      saved = await finish(settings, target, accepted);
    } catch (e) {
      if (e instanceof ImportHold) {
        setHeld({ settings, hold: e });
        return false;
      }
      throw e;
    }
    const { id, doc } = saved;
    // Say so when this install could not supply every map the challenge names
    // (issue #1393). This is the one moment somebody is watching, and a
    // stand-in they never heard about is exactly the surprise the naming
    // exists to stop.
    const substituted = countSubstitutedMaps(doc);
    if (substituted > 0) {
      void notify({
        title: plural(substituted, {
          one: "Imported with # substituted map",
          other: "Imported with # substituted maps",
        }),
        body: t`You do not have every map this challenge names. Those ${substitutedNoun} say which map they should have used.`,
      });
    }
    onImported(id);
    return true;
  };

  // The drawer's two ways on. Either may stop again with a new hold, or fail,
  // and the drawer stays open for both.
  const resumeHeld = async (accepted: boolean) => {
    if (!held) return;
    setHoldBusy(true);
    setHoldError(null);
    try {
      if (await runFinish(held.settings, accepted)) setHeld(null);
    } catch (e) {
      setHoldError(describeError(e));
    } finally {
      setHoldBusy(false);
    }
  };

  // Decode the code, then either finish straight away (game already
  // installed, no pointless prompt) or hand off to the resolve gate, which
  // offers the download and calls `runFinish` once it clears (#387).
  const importChallenge = async (pasted: string) => {
    // A shared code may carry a line of text under it, which is not part of it.
    const code = codeFromPaste(pasted);
    const result = decode(code);
    if (!result.ok) {
      throw new Error(challengeDecodeErrorMessage(result.error));
    }
    // A challenge that pins a build names it both ways, so take its word for
    // the shortname (issue #1383). One that pins none teaches nothing.
    rememberCarriedShortname(identify(code).game);
    setPending(result.settings);
  };

  // Open a challenge file exported alongside the code (#476), the rest of the
  // import (decode, resolve, generate) is identical to a pasted code.
  const pickChallengeFile = async (): Promise<string | null> => {
    const src = await open({
      title: t`Import challenge`,
      multiple: false,
      filters: [{ name: t`Coilbox challenge`, extensions: ["json"] }],
    });
    if (typeof src !== "string") return null;
    const { text } = await challengeImport({ src });
    return text;
  };

  return (
    <>
      <ChallengeCodeInput
        helpText={helpText}
        initialCode={initialCode}
        onImport={importChallenge}
        onPickFile={pickChallengeFile}
        preview={(code) => (
          <ImportedCodeRecord
            code={code}
            decode={decode}
            identityOf={identityOf}
          />
        )}
      />
      {pending && (
        <ResolveContentGate
          title={t`Set up this challenge`}
          requirements={[buildRequirement(pending)]}
          target={target ?? undefined}
          targetLoading={targetLoading}
          onContinue={() => runFinish(pending).then(() => setPending(null))}
          onCancel={() => setPending(null)}
        />
      )}
      {held && (
        <ImportHoldDrawer
          hold={held.hold}
          busy={holdBusy}
          error={holdError}
          onRetry={() => void resumeHeld(false)}
          onAccept={() => void resumeHeld(true)}
          onCancel={() => setHeld(null)}
        />
      )}
    </>
  );
}
