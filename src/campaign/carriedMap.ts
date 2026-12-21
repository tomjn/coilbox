import { t } from "@lingui/core/macro";
import { describeError } from "@/i18n/uiError";
import {
  type HandmadeImportResult,
  importHandmadeMapFiles,
  listHandmadeMaps,
  loadHandmadeMap,
} from "../conquest/handmade/library";
import { refreshHandmadeMaps } from "../conquest/handmade/useHandmadeMaps";
import type { CampaignExportContents } from "./transfer";

/**
 * Install the hand-made map an imported campaign file carries (issue #5981),
 * before the campaign is saved. `ask` is asked whether to replace an installed
 * map with the same id when the two differ, and answers true to replace.
 *
 * Returns a sentence to show after the import when the map could not be
 * installed, or null. A map that cannot be installed never stops the campaign:
 * it then shows its missing map notice, as it would with no map carried.
 *
 * `installed` hears the id of a map this call installed where none was, so a
 * caller whose campaign import is then abandoned can take it out again. A map
 * the player chose to replace is not reported, because they asked for it.
 */
export async function installCarriedMap(
  parsed: CampaignExportContents,
  ask: (title: string) => Promise<boolean>,
  installed?: (id: string) => void,
): Promise<string | null> {
  const { mapFiles } = parsed;
  const source = parsed.campaign.map?.source;
  if (!mapFiles || source?.source !== "handmade" || source.id !== mapFiles.id) {
    return null;
  }
  let result: HandmadeImportResult;
  try {
    // A bundled map or a game's map cannot be replaced, and it is the copy
    // that came with the distribution or the game.
    const { maps } = await listHandmadeMaps();
    const listed = maps.find((m) => m.id === mapFiles.id);
    if (listed && listed.source !== "imported") return null;

    result = await importHandmadeMapFiles(mapFiles.files);
    if (result.status === "imported") installed?.(result.id);
    if (result.status === "exists") {
      const installed = await loadHandmadeMap(mapFiles.id);
      const same =
        installed.ok &&
        result.fingerprint !== undefined &&
        installed.doc.handmade?.fingerprint === result.fingerprint;
      if (same) return null;
      if (!(await ask(result.title))) return null;
      result = await importHandmadeMapFiles(mapFiles.files, { replace: true });
    }
  } catch (e) {
    // The map is never worth losing the campaign over.
    result = { status: "refused", message: describeError(e) };
  }
  // The list changes on an install, and on a failed read after one.
  await refreshHandmadeMaps().catch(() => {});

  const title = source.title || source.id;
  if (result.status === "invalid") {
    const reasons = result.errors.map((e) => e.message).join(" ");
    return t`The campaign's map "${title}" was not installed, because the map reader refuses it: ${reasons}`;
  }
  if (result.status === "refused") {
    const reason = result.message;
    return t`The campaign's map "${title}" was not installed. ${reason}`;
  }
  return null;
}
