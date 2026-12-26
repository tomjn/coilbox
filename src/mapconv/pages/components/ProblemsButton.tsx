/**
 * The action bar's count of what is wrong with the map, opening the list with a
 * Show button for each (issue #6097). Nothing when there is nothing wrong.
 */

import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { AlertCircle, AlertTriangle } from "lucide-react";
import { useId, useRef, useState } from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { formatNumber } from "@/lib/format";
import type { Problem, ProblemPlace } from "../../problems";
import { BarTip } from "./BarTip";
import { LearnMore, WIKI } from "./Help";

export function ProblemsButton({
  problems,
  onShow,
}: {
  problems: Problem[];
  onShow: (where: ProblemPlace) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const [open, setOpen] = useState(false);
  // The focus goes to what is shown, and not back to this button.
  const showing = useRef(false);
  if (problems.length === 0) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <BarTip tip={t`Problems`}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-amber-600 dark:text-amber-400"
          >
            <AlertTriangle />{" "}
            <span className="sr-only">
              <Trans>Problems</Trans>
            </span>{" "}
            {formatNumber(problems.length)}
          </Button>
        </PopoverTrigger>
      </BarTip>
      <PopoverContent
        side="top"
        align="start"
        aria-label={t`Problems`}
        className="max-h-96 w-96 overflow-auto p-0"
        onCloseAutoFocus={(event) => {
          if (showing.current) event.preventDefault();
          showing.current = false;
        }}
      >
        <ul className="divide-y divide-border">
          {problems.map((p, n) => (
            <li
              // Two start boxes of one name say the same thing of two places.
              key={`${p.text} ${p.where.at?.x} ${p.where.at?.z}`}
              className="flex items-start gap-2 p-2.5 text-sm"
            >
              {p.level === "error" ? (
                <AlertCircle
                  size={15}
                  role="img"
                  aria-label={t`Error`}
                  className="mt-0.5 shrink-0 text-destructive"
                />
              ) : (
                <AlertTriangle
                  size={15}
                  role="img"
                  aria-label={t`Warning`}
                  className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400"
                />
              )}
              <p className="min-w-0 flex-1 break-words">
                <span id={`${id}-text-${n}`}>{p.text}</span>{" "}
                {p.learnMore === "sizes" && (
                  <LearnMore href={WIKI.sizes} label={t`Map sizes`} />
                )}
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="shrink-0"
                // Each is called Show, so its name says for what.
                id={`${id}-show-${n}`}
                aria-labelledby={`${id}-show-${n} ${id}-text-${n}`}
                onClick={() => {
                  setOpen(false);
                  showing.current = true;
                  onShow(p.where);
                }}
              >
                <Trans>Show</Trans>
              </Button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
