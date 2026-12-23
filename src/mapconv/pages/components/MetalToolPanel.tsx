import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { useId, useState } from "react";
import { Field } from "@/components/Field";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { type MetalSpot, marksOf, metalImageOutput } from "../../mapDoc";
import {
  deleteSpot,
  evenOut,
  keepMarks,
  type MirrorRule,
  moveSpot,
  nearestStart,
  sameMetal,
  setMetal,
  withMarks,
} from "../../metalEdits";
import { useMirror } from "../../useMirror";
import { CommitField, parseNumber as parse } from "./CommitField";
import { MarkField } from "./MarkField";
import type { MapToolPanelProps } from "./mapTools";
import { useMetalTool } from "./metalToolContext";

/** What the Even out field starts at. */
const DEFAULT_PERCENT = "15";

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
    layoutKept,
    authorSpots,
    folder,
    newMark,
    setNewMark,
    focusOn,
  } = useMetalTool();
  const { symmetry, worldWidth, worldHeight, mirror } = useMirror();
  const rule: MirrorRule = { symmetry, worldWidth, worldHeight, on: mirror };
  const spots = doc.metalSpots;
  const spot = selected !== null ? spots[selected] : undefined;
  const [percent, setPercent] = useState(DEFAULT_PERCENT);
  const imageId = useId();
  const layoutId = useId();

  const fromLayout = (found: MetalSpot[]) => ({
    spots: found,
    label: t`Use the ${found.length} spots in map_metal_layout.lua`,
  });
  // The author's file, which was not written over, is offered even when spots
  // are placed, until they are the same.
  const authorDiffers =
    authorSpots.length > 0 && !sameMetal(authorSpots, spots);
  const offer: { spots: MetalSpot[]; label: string } | null = authorDiffers
    ? fromLayout(authorSpots)
    : spots.length > 0
      ? null
      : layout.length > 0
        ? fromLayout(layout)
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
            setSpots(keepMarks(offer.spots, spots));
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
      <MarkField
        doc={doc}
        folder={folder}
        marks={(spot ? spot.marks : marksOf(doc, newMark)) ?? []}
        onChoose={(name) => {
          setNewMark(name);
          if (spot && selected !== null)
            setSpots(withMarks(spots, selected, marksOf(doc, name)));
        }}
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
      <fieldset>
        <legend className="mb-2 text-sm font-medium">
          <Trans>Write the spots as</Trans>
        </legend>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={imageId} className="font-normal">
            <Trans>Metal map image</Trans>
          </Label>
          <Switch
            id={imageId}
            checked={metalImageOutput(doc)}
            onCheckedChange={(on) =>
              change({ ...doc, outputs: { ...doc.outputs, metalImage: on } })
            }
          />
        </div>
        <div className="mt-2 flex items-center justify-between gap-3">
          <Label htmlFor={layoutId} className="font-normal">
            <Trans>Zero-K layout file</Trans>
          </Label>
          <Switch
            id={layoutId}
            checked={doc.outputs.metalLayout === true}
            onCheckedChange={(on) =>
              change({ ...doc, outputs: { ...doc.outputs, metalLayout: on } })
            }
          />
        </div>
        {layoutKept && (
          <p className="mt-2 break-words text-xs text-destructive">
            {layoutKept}
          </p>
        )}
      </fieldset>
    </div>
  );
}
