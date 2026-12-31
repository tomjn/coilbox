import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { useId, useState } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { amountFor, incomeOf } from "../../extractors";
import { indoorSpots, lookFor } from "../../indoorSpots";
import {
  type MapPoint,
  type MetalSpot,
  marksOf,
  metalImageOutput,
} from "../../mapDoc";
import {
  allHaveMarks,
  amountText,
  deleteSpot,
  evenOut,
  keepMarks,
  type MirrorRule,
  medianMetal,
  moveSpot,
  nearestStart,
  sameMetal,
  setMetal,
  withAllMarks,
  withIndoor,
  withMarks,
} from "../../metalEdits";
import { useMirror } from "../../useMirror";
import { parseNumber as parse } from "./CommitField";
import { ExtractorFields } from "./ExtractorFields";
import { IndoorSpotFields } from "./IndoorSpotFields";
import { MarkField } from "./MarkField";
import type { MapToolPanelProps } from "./mapTools";
import { useMetalTool } from "./metalToolContext";
import { PlacedList } from "./PlacedList";
import { PlaceFields, round } from "./PlaceFields";
import { DeleteButton, PutDownButton } from "./ToolButtons";
import { ToolField } from "./ToolField";
import { ToolPart } from "./ToolPart";

/** What the Even out field starts at. */
const DEFAULT_PERCENT = "15";

/**
 * The Metal tool's panel: every spot in a list, the selected spot's position and
 * amount with how far it is from the nearest start, or the amount of the next one,
 * and Even out. Every change goes through `change`, so the rail's undo takes it back.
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
    extractor,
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

  const commitAmount = (n: number) => {
    setAmount(String(n));
    if (spot && selected !== null && n !== spot.metal) {
      setSpots(setMetal(spots, selected, n));
    }
  };

  const moveTo = (to: MapPoint) => {
    if (selected === null) return;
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

  const amountField = (
    <ToolField
      label={t`Metal`}
      value={spot ? String(spot.metal) : amount}
      onCommit={commitAmount}
      onEmpty={() => {
        // A spot that is there keeps its amount.
        if (!spot) setAmount("");
      }}
      invalid={askedForAmount > 0 && !spot && amount.trim() === ""}
      focusSignal={askedForAmount}
    />
  );
  const chosen = extractor?.chosen;
  // The selected spot's, or the next one's when its amount is typed.
  const metal = spot ? spot.metal : parse(amount);
  const income =
    chosen && metal !== null
      ? amountText(incomeOf(metal, chosen.extractsMetal))
      : "";
  const incomeField = chosen && (
    <ToolField
      label={t`Income`}
      unit={t`a second`}
      value={income}
      onCommit={(n) => commitAmount(amountFor(n, chosen.extractsMetal))}
      onEmpty={() => {
        if (!spot) setAmount("");
      }}
    />
  );
  const size = { width: worldWidth, height: worldHeight };
  const inside = spot && indoorSpots(doc, size).find((one) => one.of === spot);
  const marks = spot ? spot.marks : marksOf(doc, newMark);
  // A spot joined from several deposits has no one mark to give the others.
  const several = (marks?.length ?? 0) > 1;
  const markField = (
    <MarkField
      doc={doc}
      folder={folder}
      marks={marks ?? []}
      change={change}
      onChoose={(name, from) => {
        setNewMark(name);
        if (spot && selected !== null)
          change({
            ...from,
            metalSpots: withMarks(spots, selected, marksOf(from, name)),
          });
        // A picture that was added is listed with no spot to hold it.
        else if (from !== doc) change(from);
      }}
    >
      <Button
        size="sm"
        variant="outline"
        disabled={several || allHaveMarks(spots, marks)}
        onClick={() => {
          setNewMark(marks?.[0].picture ?? null);
          setSpots(withAllMarks(spots, marks));
        }}
      >
        <Trans>Use for all spots</Trans>
      </Button>
    </MarkField>
  );

  return (
    <div className="space-y-2">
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
      <PlacedList
        label={t`Metal spots`}
        items={spots}
        selected={selected}
        onPick={(i) => {
          select(i);
          focusOn(i);
        }}
      >
        {(s, i) =>
          t`${i + 1}. X ${round(s.x)}, Z ${round(s.z)}, metal ${amountText(s.metal)}`
        }
      </PlacedList>
      {spot && selected !== null ? (
        <ToolPart
          name={t`Spot ${selected + 1}`}
          end={
            <PutDownButton
              label={t`Clear selection`}
              onClick={() => select(null)}
            />
          }
        >
          <div className="flex flex-wrap gap-1">
            <PlaceFields at={spot} onMove={moveTo} />
            {amountField}
            {incomeField}
          </div>
          {chosen && (
            <p className="break-words text-xs">
              <Trans>
                {income} metal a second with {chosen.name}
              </Trans>
            </p>
          )}
          {inside ? (
            <IndoorSpotFields
              spot={inside}
              automatic={lookFor(spot.metal, medianMetal(spots))}
              onChange={(indoor) =>
                setSpots(withIndoor(spots, selected, indoor, rule))
              }
            />
          ) : (
            markField
          )}
          <div className="flex items-center gap-1.5">
            {distance !== null && (
              <p className="text-xs text-muted-foreground">
                <Trans>
                  {Math.round(distance)} elmos from the nearest start
                </Trans>
              </p>
            )}
            <span className="ml-auto shrink-0">
              <DeleteButton
                onClick={() => {
                  const edit = deleteSpot(spots, selected, rule);
                  setSpots(edit.spots);
                  select(edit.selected);
                }}
              />
            </span>
          </div>
        </ToolPart>
      ) : (
        <>
          {/* For the next spot. */}
          <div className="flex flex-wrap gap-1">
            {amountField}
            {incomeField}
          </div>
          {markField}
        </>
      )}
      {extractor && <ExtractorFields choice={extractor} />}
      {spots.length > 1 && (
        <div className="flex gap-1.5">
          <ToolField
            label={t`Within`}
            unit={t`% of the median`}
            value={percent}
            onCommit={(n) => setPercent(String(n))}
            // Even out goes on and off with it.
            onType={setPercent}
          />
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2"
            disabled={!changes}
            onClick={() => setSpots(evened)}
          >
            <Trans>Even out</Trans>
          </Button>
        </div>
      )}
      <fieldset className="pt-2">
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
