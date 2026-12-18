import { playableMediaUrl } from "../../../lib/mediaStream";
import type { Voiceover } from "./useVoiceover";

/**
 * The page's one audio element, driven by {@link useVoiceover}. It has no
 * controls of its own. The player draws them.
 */
export function VoiceoverAudio({
  voiceover,
  src,
}: {
  voiceover: Voiceover;
  src: string;
}) {
  return (
    // biome-ignore lint/a11y/useMediaCaption: coilbox draws the voiceover's captions from the mission's script
    <audio ref={voiceover.ref} src={playableMediaUrl(src)} preload="auto" />
  );
}
