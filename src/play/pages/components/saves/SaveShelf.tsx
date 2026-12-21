import { useLingui } from "@lingui/react/macro";
import { type Ref, useEffect, useRef } from "react";
import { useReduceMotion } from "../../../../general/display";
import type { SaveResume } from "../../../saveResume";
import type { SaveCard as Card } from "../../../saves";
import { SaveCard } from "./SaveCard";

const CARD_CLASS = "aspect-[3/4] h-[clamp(10rem,28vh,17rem)] shrink-0";

/**
 * One game's cards as a row of portrait cards, newest first. It scrolls sideways
 * when they do not fit, and keeps the selected card in view. Only the selected
 * card is a tab stop, because Left and Right move along the row.
 */
export function SaveShelf({
  cards,
  selectedKey,
  resumes,
  onSelect,
  ref,
}: {
  cards: readonly Card[];
  selectedKey: string;
  /** What Resume does for each card, by card key. */
  resumes: ReadonlyMap<string, SaveResume>;
  onSelect: (key: string) => void;
  ref: Ref<HTMLDivElement>;
}) {
  const { t } = useLingui();
  const reduceMotion = useReduceMotion();
  const list = useRef<HTMLUListElement>(null);
  const opened = useRef(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the selection is what moves the row. The effect reads the card it landed on from the page.
  useEffect(() => {
    const row = list.current;
    const card = row?.querySelector<HTMLElement>("[aria-current]");
    if (!row || !card) return;
    row.scrollTo({
      left: card.offsetLeft - (row.clientWidth - card.offsetWidth) / 2,
      behavior: opened.current && !reduceMotion ? "smooth" : "auto",
    });
    opened.current = true;
  }, [selectedKey, reduceMotion]);

  return (
    <div ref={ref} className="relative">
      <ul
        ref={list}
        aria-label={t`Saved games`}
        className="relative flex gap-4 overflow-x-auto px-6 pb-6 pt-2"
      >
        {cards.map((card) => (
          <li key={card.key} data-card className={CARD_CLASS}>
            <SaveCard
              card={card}
              selected={card.key === selectedKey}
              resume={resumes.get(card.key) ?? { kind: "checking" }}
              onSelect={() => onSelect(card.key)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
