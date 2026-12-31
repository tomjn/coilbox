import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";
import { useEffect, useState } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { UnitModelResult } from "@/content/bindings";
import { featureName, indoorPiece } from "@/lego/indoorPieces";
import { frontPicture } from "@/lib/mapFeatures/featurePictures";
import { indoorName } from "../../indoorNames";
import { bayPiece, baysOf } from "../../roomMixes";
import { useRoomTool } from "./roomToolContext";
import { PutDownButton, TOGGLE } from "./ToolButtons";
import { ToolPart } from "./ToolPart";

/** A piece from the front, or a plain field while it is drawn. */
function PiecePicture({ model }: { model: UnitModelResult | undefined }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!model) return;
    let live = true;
    void frontPicture(model).then((drawn) => {
      if (live) setUrl(drawn);
    });
    return () => {
      live = false;
    };
  }, [model]);
  return url ? (
    <img src={url} alt="" className="h-9 w-full object-contain" />
  ) : (
    <span aria-hidden className="h-9 w-full" />
  );
}

/** The label of a piece without what sort of piece it is. */
const shortLabel = (piece: string) => {
  const label = indoorName(indoorPiece(piece).label);
  const name = label.slice(label.indexOf(",") + 1).trim();
  return name.charAt(0).toUpperCase() + name.slice(1);
};

/** The choices that are no piece: coilbox picks one, or there is no wall. */
const AUTO = "auto";
const NONE = "none";

/** The bays that can stand where the selected one is. */
export function RoomBayPart() {
  const { t } = useLingui();
  const { bay, chooseBay, dropBay, pieceModels } = useRoomTool();
  if (!bay) return null;
  const { kind, slanted, half, piece, chosen } = bay;
  const bays = half
    ? []
    : baysOf(kind, slanted).map((value) => {
        const name = bayPiece(kind, slanted, value);
        return { value, label: shortLabel(name), name };
      });
  const names = {
    wall: t({ message: "Wall", context: "a bay" }),
    deck: t({ message: "Deck edge", context: "a bay" }),
    hull: t({ message: "Hull", context: "a bay" }),
    rampart: t({ message: "Outer armour", context: "a bay" }),
  };
  const family = names[kind];
  const now = bays.find((one) => one.value === piece)?.label;
  // What stands there can be another than the one chosen, which has no slanted form.
  const value = chosen === undefined ? AUTO : (piece ?? NONE);
  const item = "h-auto min-w-0 flex-col gap-0.5 whitespace-normal p-1";
  return (
    <ToolPart
      name={now ? t`${family}: ${now}` : family}
      end={<PutDownButton label={t`Clear selection`} onClick={dropBay} />}
    >
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        spacing={1}
        className="grid w-full grid-cols-4"
        aria-label={t({ message: "Piece", context: "of a wall" })}
        value={value}
        onValueChange={(next) => {
          if (next) chooseBay(next === AUTO ? undefined : next);
        }}
      >
        <ToggleGroupItem
          value={AUTO}
          className={cn(TOGGLE, kind === "wall" ? "col-span-2" : "col-span-4")}
        >
          <Trans context="a piece that coilbox picks">Automatic</Trans>
        </ToggleGroupItem>
        {kind === "wall" && (
          <ToggleGroupItem value={NONE} className={cn(TOGGLE, "col-span-2")}>
            <Trans context="no wall">None</Trans>
          </ToggleGroupItem>
        )}
        {bays.map(({ value, label, name }) => (
          <ToggleGroupItem
            key={value}
            value={value}
            className={cn(TOGGLE, item)}
          >
            <PiecePicture model={pieceModels.get(featureName(name))} />
            <span className="w-full truncate text-center">{label}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </ToolPart>
  );
}
