import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";
import { savedAt, saveFacts, sideColour, sideLabel } from "../../../saveFacts";
import { cannotResume, needsLabel, type SaveResume } from "../../../saveResume";
import type { SaveCard as Card } from "../../../saves";
import { tagLabel } from "../../../saveTag";
import { timeInShort } from "../../../saveTime";
import { SideDot } from "./SideDot";
import { useSavePicture } from "./useSavePicture";

/** Dots a watched game's line shows before it stops adding more. */
const MAX_DOTS = 8;

/**
 * One match on the shelf, as a portrait card: its map, a tag for what started
 * it, its title, who was playing and for how long, and when it was saved. A
 * button named by those and the state, and the only tab stop on the row while it
 * is selected, because Left and Right move along the row.
 */
export function SaveCard({
  card,
  selected,
  resume,
  onSelect,
}: {
  card: Card;
  selected: boolean;
  /** What Resume does for the save, which greys a card that cannot resume. */
  resume: SaveResume;
  onSelect: () => void;
}) {
  const { t } = useLingui();
  const { save, record } = card.newest;
  const picture = useSavePicture(save.mapName);
  const facts = saveFacts(save);
  const time = record?.seconds === undefined ? "" : timeInShort(record.seconds);
  const needs = needsLabel(resume);
  const saved = needs ?? savedAt(save.modifiedMs);
  const greyed = cannotResume(resume);
  const count = card.saves.length;
  const watching = facts.kind === "watched";
  const countText = plural(count, { one: "# save", other: "# saves" });
  const strip =
    facts.kind === "played"
      ? [facts.you]
      : facts.kind === "watched"
        ? facts.teams.flat()
        : [];

  const faction = facts.kind === "played" ? sideLabel(facts.you) : "";
  const watchingText = t`Watching`;
  const line = [watching ? watchingText : faction, time].filter(Boolean);
  const name = [
    card.title,
    faction,
    watching ? watchingText : "",
    time,
    count > 1 ? countText : "",
    needs ?? "",
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <button
      type="button"
      aria-label={name}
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
        greyed && "opacity-60 grayscale",
      )}
    >
      {picture ? (
        <img
          src={picture.url}
          alt=""
          className="absolute inset-0 size-full object-cover"
        />
      ) : (
        <span
          data-testid="card-art-loading"
          className="absolute inset-0 animate-pulse bg-foreground/10 motion-reduce:animate-none"
        />
      )}
      {card.tag && (
        <span className="absolute left-2 top-2 rounded bg-background/80 px-2 py-0.5 text-xs">
          {tagLabel(card.tag)}
        </span>
      )}
      {count > 1 && (
        <span
          aria-hidden
          className="absolute right-2 top-2 rounded bg-background/80 px-2 py-0.5 text-xs tabular-nums"
        >
          {countText}
        </span>
      )}
      <span className="relative flex flex-col gap-1.5 bg-linear-to-t from-background via-background/85 to-transparent p-3 pb-4 pt-10">
        <span className="line-clamp-2 text-sm font-semibold leading-snug [overflow-wrap:anywhere]">
          {card.title}
        </span>
        {line.length > 0 && (
          <span className="flex items-center gap-1.5 text-xs text-foreground/85">
            {facts.kind === "played" ? (
              <SideDot side={facts.you} />
            ) : (
              facts.kind === "watched" && (
                <span className="flex shrink-0 items-center gap-0.5">
                  {facts.teams
                    .flat()
                    .slice(0, MAX_DOTS)
                    .map((side, i) => (
                      <SideDot
                        // Sides repeat names and colours, so only the place tells them apart.
                        // biome-ignore lint/suspicious/noArrayIndexKey: the sides never reorder.
                        key={i}
                        side={side}
                      />
                    ))}
                </span>
              )
            )}
            <span className="min-w-0 truncate">{line.join(" · ")}</span>
          </span>
        )}
        {saved && <span className="text-xs text-foreground/70">{saved}</span>}
      </span>
      {strip.length > 0 && (
        <span
          aria-hidden
          data-testid="card-strip"
          className="absolute inset-x-0 bottom-0 flex h-1.5"
        >
          {strip.map((side, i) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: the sides never reorder.
              key={i}
              className="h-full flex-1"
              style={{ backgroundColor: sideColour(side) }}
            />
          ))}
        </span>
      )}
    </button>
  );
}
