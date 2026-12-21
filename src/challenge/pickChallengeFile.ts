import { t } from "@lingui/core/macro";
import { open } from "@tauri-apps/plugin-dialog";
import { challengeImport } from "./bindings";

/**
 * Ask for a challenge file exported alongside the code (issue #476) and return
 * its text, or null when the dialog is cancelled. What follows is the same as
 * for a pasted code.
 */
export async function pickChallengeFile(): Promise<string | null> {
  const src = await open({
    title: t`Import challenge`,
    multiple: false,
    filters: [{ name: t`Coilbox challenge`, extensions: ["json"] }],
  });
  if (typeof src !== "string") return null;
  const { text } = await challengeImport({ src });
  return text;
}
