import { Trans } from "@lingui/react/macro";
import { buttonVariants, cn } from "@picoframe/frame";
import { Plus } from "lucide-react";
import { Link } from "react-router";
import { BUTTON_CLASS } from "../../../campaign/pages/components/CampaignStage";

/**
 * The address of the New operation page (issue #6369), on `game` when there is
 * one. The card passes the game the Operations page has selected.
 */
export function newOperationPath(game: string | null | undefined): string {
  return game
    ? `/operations/new?game=${encodeURIComponent(game)}`
    : "/operations/new";
}

/** The first card on the shelf. */
export function NewOperationCard({ to }: { to: string }) {
  return (
    <Link
      to={to}
      className="flex size-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-foreground/30 bg-background/60 text-sm font-medium outline-offset-4 hover:border-foreground/60 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <Plus className="size-6" aria-hidden />
      <Trans>New operation</Trans>
    </Link>
  );
}

/** The button the empty page shows in place of the card. */
export function NewOperationButton({ to }: { to: string }) {
  return (
    <Link to={to} className={cn(buttonVariants(), BUTTON_CLASS)}>
      <Plus className="mr-1.5 size-4" aria-hidden />
      <Trans>New operation</Trans>
    </Link>
  );
}
