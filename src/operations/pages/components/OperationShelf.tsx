import { useLingui } from "@lingui/react/macro";
import { type ReactNode, type Ref, useEffect, useRef } from "react";
import { useReduceMotion } from "../../../general/display";
import type { Operation } from "../../operations";
import { OperationCard } from "./OperationCard";

const CARD_CLASS = "aspect-[3/4] h-[clamp(10rem,28vh,17rem)] shrink-0";

/**
 * One game's operations as a row of portrait cards, New operation first. It
 * scrolls sideways when they do not fit, and keeps the selected card in view.
 * Only the selected card is a tab stop, because Left and Right move along the
 * row.
 */
export function OperationShelf({
  operations,
  selectedKey,
  onSelect,
  newOperation,
  ref,
}: {
  operations: readonly Operation[];
  selectedKey: string;
  onSelect: (key: string) => void;
  /** The first card, a menu of ways to make a new operation. */
  newOperation: ReactNode;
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
        aria-label={t`Operations`}
        className="relative flex gap-4 overflow-x-auto px-6 pb-6 pt-2"
      >
        <li className={CARD_CLASS}>{newOperation}</li>
        {operations.map((op) => (
          <li key={op.key} data-card className={CARD_CLASS}>
            <OperationCard
              op={op}
              selected={op.key === selectedKey}
              onSelect={() => onSelect(op.key)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
