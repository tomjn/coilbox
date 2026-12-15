import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn, Input } from "@picoframe/frame";
import { useEffect, useRef, useState } from "react";
import { Field } from "@/components/Field";
import type { MetalSpot } from "../../mapDoc";
import {
  deleteSpot,
  evenOut,
  type MirrorRule,
  moveSpot,
  nearestStart,
  setMetal,
} from "../../metalEdits";
import { useMirror } from "../../useMirror";
import type { MapToolPanelProps } from "./mapTools";
import { useMetalTool } from "./metalToolContext";

/** What the Even out field starts at. */
const DEFAULT_PERCENT = "15";

/** The number a field holds, or null when it holds none. */
function parse(text: string): number | null {
  if (text.trim() === "") return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/**
 * A text field that keeps what is typed until Enter or the field loses focus,
 * so a number typed digit by digit is one change and one undo step. A value that
 * is not a number goes back to what the field held.
 */
function CommitField({
  label,
  value,
  onCommit,
  invalid,
  focusSignal,
}: {
  label: string;
  value: string;
  /** Called with the typed text when it differs from `value`. */
  onCommit: (text: string) => void;
  invalid?: boolean;
  /** Focus the field whenever this changes from its first value. */
  focusSignal?: number;
}) {
  const [draft, setDraft] = useState(value);
  const wrap = useRef<HTMLDivElement>(null);
  // The value under the field changes when another spot is selected or an undo
  // changes it.
  useEffect(() => setDraft(value), [value]);
  const first = useRef(focusSignal);
  useEffect(() => {
    if (focusSignal !== first.current)
      wrap.current?.querySelector("input")?.focus();
  }, [focusSignal]);
  const commit = () => {
    if (draft !== value) onCommit(draft);
    // Whatever the commit made of it, the field shows the value it is given.
    setDraft(value);
  };
  return (
    <div ref={wrap}>
      <Field label={label}>
        <Input
          inputMode="decimal"
          value={draft}
          aria-invalid={invalid || undefined}
          className={cn(invalid && "border-destructive")}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            }
          }}
        />
      </Field>
    </div>
  );
}

/**
 * The Metal tool's panel: the selected spot's position and amount, how far it is
 * from the nearest start, every spot in a list, and Even out. Every change goes
 * through `change`, so the rail's undo takes it back.
 */
export function MetalToolPanel({ doc, change }: MapToolPanelProps) {
  const { t } = useLingui();
  const {
    selected,
    select,
    amount,
    setAmount,
    askedForAmount,
    starts,
    measured,
    layout,
    layoutError,
    focusOn,
  } = useMetalTool();
  const { symmetry, worldWidth, worldHeight, mirror } = useMirror();
  const rule: MirrorRule = { symmetry, worldWidth, worldHeight, on: mirror };
  const spots = doc.metalSpots;
  const spot = selected !== null ? spots[selected] : undefined;
  const [percent, setPercent] = useState(DEFAULT_PERCENT);

  const offer: { spots: MetalSpot[]; label: string } | null =
    spots.length > 0
      ? null
      : layout.length > 0
        ? {
            spots: layout,
            label: t`Use the ${layout.length} spots in map_metal_layout.lua`,
          }
        : measured.length > 0
          ? {
              spots: measured,
              label: t`Use the ${measured.length} spots in the metal map`,
            }
          : null;

  const setSpots = (next: MetalSpot[]) => change({ ...doc, metalSpots: next });

  const commitAmount = (text: string) => {
    const n = parse(text);
    if (n === null) {
      if (text.trim() === "" && !spot) setAmount("");
      return;
    }
    setAmount(String(n));
    if (spot && selected !== null && n !== spot.metal) {
      setSpots(setMetal(spots, selected, n));
    }
  };

  const commitAxis = (axis: "x" | "z") => (text: string) => {
    const n = parse(text);
    if (n === null || !spot || selected === null || n === spot[axis]) return;
    const to = { x: spot.x, z: spot.z, [axis]: n };
    const edit = moveSpot(spots, selected, to, rule);
    setSpots(edit.spots);
    select(edit.selected);
  };

  const distance = spot ? nearestStart(spot, starts) : null;
  const evenPercent = parse(percent);
  const evened =
    evenPercent !== null && evenPercent >= 0
      ? evenOut(spots, evenPercent)
      : spots;
  const changes = evened.some((s, i) => s.metal !== spots[i].metal);
  const round = (n: number) => String(Math.round(n * 100) / 100);

  return (
    <div className="space-y-4">
      {offer && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setSpots(offer.spots);
            select(null);
          }}
        >
          {offer.label}
        </Button>
      )}
      {layoutError && (
        <p className="break-words text-xs text-destructive">{layoutError}</p>
      )}
      <CommitField
        label={t`Metal`}
        value={spot ? String(spot.metal) : amount}
        onCommit={commitAmount}
        invalid={askedForAmount > 0 && !spot && amount.trim() === ""}
        focusSignal={askedForAmount}
      />
      {spot && selected !== null && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <CommitField
              label={t`X`}
              value={round(spot.x)}
              onCommit={commitAxis("x")}
            />
            <CommitField
              label={t`Z`}
              value={round(spot.z)}
              onCommit={commitAxis("z")}
            />
          </div>
          <p className="text-sm">
            {distance === null ? (
              <Trans>No start positions</Trans>
            ) : (
              <Trans>{Math.round(distance)} elmos from the nearest start</Trans>
            )}
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              const edit = deleteSpot(spots, selected, rule);
              setSpots(edit.spots);
              select(edit.selected);
            }}
          >
            <Trans>Delete spot</Trans>
          </Button>
        </>
      )}
      {spots.length > 0 && (
        <ul aria-label={t`Metal spots`} className="max-h-48 overflow-auto">
          {spots.map((s, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: spots have no id, and the list is replaced as a whole on every change
            <li key={i}>
              <Button
                size="sm"
                variant={i === selected ? "default" : "ghost"}
                className="w-full justify-start font-normal"
                aria-pressed={i === selected}
                onClick={() => {
                  select(i);
                  focusOn(i);
                }}
              >
                {t`${i + 1}. X ${round(s.x)}, Z ${round(s.z)}, metal ${round(s.metal)}`}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {spots.length > 1 && (
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Field label={t`Within percent of the median`}>
              <Input
                inputMode="decimal"
                value={percent}
                onChange={(e) => setPercent(e.target.value)}
              />
            </Field>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={!changes}
            onClick={() => setSpots(evened)}
          >
            <Trans>Even out</Trans>
          </Button>
        </div>
      )}
    </div>
  );
}
