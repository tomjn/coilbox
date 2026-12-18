import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";

/** The full text behind the "No captions" badge. */
export function untimedScriptWarning(): string {
  return t`The script has lines without a start time, or out of order, so no captions will show over the voiceover.`;
}

/** The full text behind the "Shown as Dossier" badge. */
export function layoutFallbackWarning(): string {
  return t`This mission uses the Transmission layout but its script has no line with text, so its briefing is drawn as a Dossier.`;
}

const BADGE_CLASS =
  "gap-1 border-amber-600/40 text-amber-600 dark:border-amber-500/40 dark:text-amber-500";

/**
 * The mission has a voiceover and a script that cannot drive captions. Drawn
 * like {@link StaleScenarioBadge}: a badge to notice, with the whole sentence
 * on hover and for a screen reader (issue #6273).
 */
export function UntimedScriptBadge() {
  return (
    <Badge
      variant="outline"
      title={untimedScriptWarning()}
      className={BADGE_CLASS}
    >
      <TriangleAlert className="size-3" aria-hidden="true" />
      <Trans>No captions</Trans>
      <span className="sr-only"> {untimedScriptWarning()}</span>
    </Badge>
  );
}

/** The mission asks for Transmission and has nothing to show in it. */
export function LayoutFallbackBadge() {
  return (
    <Badge
      variant="outline"
      title={layoutFallbackWarning()}
      className={BADGE_CLASS}
    >
      <TriangleAlert className="size-3" aria-hidden="true" />
      <Trans>Shown as Dossier</Trans>
      <span className="sr-only"> {layoutFallbackWarning()}</span>
    </Badge>
  );
}
