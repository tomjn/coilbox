import type { CaptionCue } from "./captions";
import type { BriefingLine, CastMember } from "./model";

/** What importing a caption file would write. */
export interface CaptionImport {
  /** The new script, in start order. */
  lines: BriefingLine[];
  /** Speakers the cast did not have, each once. They have no portrait or colour. */
  added: CastMember[];
}

/** How two spellings of a name are compared. */
function nameKey(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * Turn a caption file's cues into a script for a campaign with this `cast`
 * (issue #6273).
 *
 * Cues are sorted by `start`, because WebVTT does not require them in order and
 * a script out of order reads as untimed. Cues that start together keep their
 * file order. A speaker's name is matched to the cast without regard to case
 * or surrounding spaces. A name the cast lacks becomes one new member, shared by
 * every cue that names it.
 */
export function planCaptionImport(
  cues: CaptionCue[],
  cast: CastMember[],
): CaptionImport {
  const known = new Map<string, CastMember>();
  for (const member of cast) {
    const key = nameKey(member.name);
    if (key !== "" && !known.has(key)) known.set(key, member);
  }
  const added: CastMember[] = [];
  const lines = [...cues]
    .sort((a, b) => a.start - b.start)
    .map((cue): BriefingLine => {
      const name = cue.speakerName?.trim() ?? "";
      let member = name === "" ? undefined : known.get(nameKey(name));
      if (name !== "" && !member) {
        member = { id: crypto.randomUUID(), name };
        known.set(nameKey(name), member);
        added.push(member);
      }
      return {
        id: crypto.randomUUID(),
        ...(member ? { speaker: member.id } : {}),
        text: cue.text,
        start: cue.start,
        end: cue.end,
      };
    });
  return { lines, added };
}
