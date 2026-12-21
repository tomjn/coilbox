import { cn } from "@picoframe/frame";
import { CampaignArtImage } from "../../../campaign/pages/components/CampaignArtImage";
import { type Operation, operationTitle } from "../../operations";
import {
  operationLabel,
  operationProgress,
  operationStanding,
  operationTag,
} from "../../summary";
import { useOperationArt } from "../../useOperationArt";

/**
 * One operation on the shelf, as a portrait card: its picture, a tag for what
 * it is, its title, how it stands, and a bar when it is in progress. A button
 * named by the title and the state, and the only tab stop on the row while it
 * is selected, because Left and Right move along the row.
 */
export function OperationCard({
  op,
  selected,
  onSelect,
}: {
  op: Operation;
  selected: boolean;
  onSelect: () => void;
}) {
  const art = useOperationArt(op);
  const title = operationTitle(op);
  const progress = operationProgress(op);
  const finished =
    (op.kind === "conquest" || op.kind === "map") &&
    !!op.state &&
    op.state.status !== "active";

  return (
    <button
      type="button"
      aria-label={operationLabel(op, title)}
      aria-current={selected || undefined}
      tabIndex={selected ? 0 : -1}
      onClick={(e) => {
        // WebKit does not focus a button that is clicked, and Left and Right
        // carry on from the card that has focus.
        e.currentTarget.focus({ preventScroll: true });
        onSelect();
      }}
      className={cn(
        "group relative flex size-full flex-col justify-end overflow-hidden rounded-lg bg-muted text-left outline-offset-4 focus-visible:outline-2 focus-visible:outline-ring",
        selected
          ? "ring-2 ring-foreground ring-offset-2 ring-offset-background"
          : "ring-1 ring-foreground/20 hover:ring-foreground/60",
      )}
    >
      {art ? (
        <CampaignArtImage
          art={art}
          onError={art.onError}
          className={cn(op.kind === "lost" && "opacity-45 grayscale")}
        />
      ) : (
        <span
          data-testid="card-art-loading"
          className="absolute inset-0 animate-pulse bg-foreground/10 motion-reduce:animate-none"
        />
      )}
      <span className="absolute left-2 top-2 rounded bg-background/80 px-2 py-0.5 text-xs">
        {operationTag(op)}
      </span>
      <span className="relative flex flex-col gap-2 bg-linear-to-t from-background via-background/80 to-transparent p-3 pt-10">
        <span className="line-clamp-3 text-sm font-semibold leading-snug [overflow-wrap:anywhere]">
          {title}
        </span>
        <span
          className={cn(
            "text-xs",
            op.kind === "lost" || (finished && op.state?.status === "lost")
              ? "text-red-400"
              : finished
                ? "text-emerald-400"
                : "text-foreground/85",
          )}
        >
          {operationStanding(op)}
        </span>
        {progress && (
          <span
            aria-hidden
            className="block h-1.5 overflow-hidden rounded-full bg-foreground/20"
          >
            <span
              className="block h-full bg-emerald-400"
              style={{ width: `${progress.percent}%` }}
            />
          </span>
        )}
      </span>
    </button>
  );
}
