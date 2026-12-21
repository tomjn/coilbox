import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";
import { Dices, PencilRuler, Plus, Rocket } from "lucide-react";
import type { ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/**
 * The ways to make something new, until the New operation page replaces them.
 * A mode a distribution hides is not offered, and neither is Draw a map when
 * the map editor is hidden. Each opens the drawer it opened on the old pages.
 */
export interface NewOperationChoices {
  onNewConquest?: () => void;
  onNewWarpath?: () => void;
  onDrawMap?: () => void;
}

function Items({
  onNewConquest,
  onNewWarpath,
  onDrawMap,
}: NewOperationChoices) {
  return (
    <>
      {onNewConquest && (
        <DropdownMenuItem onSelect={onNewConquest}>
          <Dices className="size-4" aria-hidden /> <Trans>New conquest</Trans>
        </DropdownMenuItem>
      )}
      {onNewWarpath && (
        <DropdownMenuItem onSelect={onNewWarpath}>
          <Rocket className="size-4" aria-hidden /> <Trans>New warpath</Trans>
        </DropdownMenuItem>
      )}
      {onDrawMap && (
        <DropdownMenuItem onSelect={onDrawMap}>
          <PencilRuler className="size-4" aria-hidden />{" "}
          <Trans>Draw a map</Trans>
        </DropdownMenuItem>
      )}
    </>
  );
}

/** The first card on the shelf. */
export function NewOperationCard({
  open,
  onOpenChange,
  ...choices
}: NewOperationChoices & {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <NewOperationMenu {...choices} open={open} onOpenChange={onOpenChange}>
      <button
        type="button"
        tabIndex={-1}
        className={cn(
          "flex size-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-foreground/30 bg-background/60 text-sm font-medium outline-offset-4 hover:border-foreground/60 focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:border-foreground",
        )}
      >
        <Plus className="size-6" aria-hidden />
        <Trans>New operation</Trans>
      </button>
    </NewOperationMenu>
  );
}

/** A menu around any trigger, so the empty page can use its own button. */
export function NewOperationMenu({
  children,
  open,
  onOpenChange,
  ...choices
}: NewOperationChoices & {
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const { t } = useLingui();
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-52"
        aria-label={t`New operation`}
      >
        <Items {...choices} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
