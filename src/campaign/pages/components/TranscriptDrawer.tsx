import { useLingui } from "@lingui/react/macro";
import { Button, Drawer } from "@picoframe/frame";
import { ScrollText } from "lucide-react";
import { useState } from "react";
import type { BriefingLine, CastMember } from "../../model";
import { SpeakerLine } from "./SpeakerLine";

/** The lines a transcript lists: those with something other than spaces in them. */
export function linesWithText(script: BriefingLine[] | undefined) {
  return (script ?? []).filter((line) => line.text.trim() !== "");
}

/**
 * A Transcript button that opens a drawer listing every line of the script with
 * its speaker. It is there whether or not the script is timed and whether or
 * not the mission has a voiceover. Nothing when no line has text.
 */
export function TranscriptLink({
  campaignId,
  cast,
  script,
}: {
  campaignId: string;
  cast: CastMember[] | undefined;
  script: BriefingLine[] | undefined;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const lines = linesWithText(script);
  if (lines.length === 0) return null;

  return (
    <>
      <Button type="button" variant="ghost" onClick={() => setOpen(true)}>
        <ScrollText className="size-4" aria-hidden />
        {t`Transcript`}
      </Button>
      <Drawer
        open={open}
        onOpenChange={setOpen}
        title={t`Transcript`}
        width="28rem"
      >
        <ol className="flex flex-col gap-4">
          {lines.map((line) => (
            <li key={line.id}>
              <SpeakerLine
                line={line}
                cast={cast}
                campaignId={campaignId}
                size="transcript"
              />
            </li>
          ))}
        </ol>
      </Drawer>
    </>
  );
}
