import { useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Trash2 } from "lucide-react";
import { useMemo } from "react";
import { useGameUnits } from "@/content/useGameUnits";
import { FeaturePickerButton } from "@/scenario/pages/components/FeaturePicker";
import { isVent } from "../../featureEdits";
import { marksOf, type PointOverlay } from "../../mapDoc";
import type { MirrorRule } from "../../metalEdits";
import {
  addKind,
  canPickAgain,
  changeKind,
  deleteKind,
  pickAgain,
} from "../../overlayEdits";
import { useMirror } from "../../useMirror";
import { MarkField } from "./MarkField";
import type { MapToolPanelProps } from "./mapTools";
import { usePointTool } from "./pointToolContext";
import { ToolButton } from "./ToolButtons";
import { ToolField } from "./ToolField";
import { ToolPart } from "./ToolPart";

/** The kinds of the selected overlay: the feature of each and the value it is
 *  for (issue #7241), and its picture on the ground (issue #7243). */
export function PointKinds({
  doc,
  change,
  index,
  overlay,
}: MapToolPanelProps & { index: number; overlay: PointOverlay }) {
  const { t } = useLingui();
  const { types, typesLoading, source, gameName, folder } = usePointTool();
  const { symmetry, worldWidth, worldHeight, mirror } = useMirror();
  const rule: MirrorRule = { symmetry, worldWidth, worldHeight, on: mirror };
  const { units } = useGameUnits(gameName);
  const unitNames = useMemo(
    () => new Set(units.map((u) => u.name.toLowerCase())),
    [units],
  );
  // A vent is a spot the engine knows about, which the Features tool places.
  const offered = useMemo(
    () => types.filter((f) => !isVent(f.name) && !f.piece),
    [types],
  );

  return (
    <ToolPart name={t`Kinds`} end={null}>
      {overlay.kinds.map((kind, i) => {
        const set = (
          next: { feature?: string; picture?: string; from?: number },
          from = doc,
        ) => change(changeKind(from, index, kind.id, next, rule));
        return (
          <fieldset
            key={kind.id}
            className="min-w-0 space-y-1.5 rounded-md border border-border p-2"
          >
            <legend className="sr-only">{t`Kind ${i + 1}`}</legend>
            <div className="flex items-center gap-1">
              {/* With a feature picked the button shares a row with its clear one. */}
              <div className="min-w-0 flex-1 [&>span]:flex [&>span]:w-full">
                <FeaturePickerButton
                  features={offered}
                  units={unitNames}
                  value={kind.feature ?? ""}
                  onValueChange={(feature) => set({ feature })}
                  onClear={() => set({ feature: undefined })}
                  clearLabel={t`Clear the feature of kind ${i + 1}`}
                  loading={typesLoading}
                  source={source}
                  className="w-full min-w-0"
                />
              </div>
              <ToolButton
                icon={Trash2}
                label={t`Delete kind ${i + 1}`}
                plain
                onClick={() => change(deleteKind(doc, index, kind.id, rule))}
              />
            </div>
            {kind.feature && (
              <p className="text-xs text-muted-foreground">
                {t`Placed by the game`}
              </p>
            )}
            <MarkField
              doc={doc}
              folder={folder}
              marks={marksOf(doc, kind.picture ?? null) ?? []}
              change={change}
              onChoose={(name, from) =>
                set({ picture: name ?? undefined }, from)
              }
            />
            <div className="flex">
              <ToolField
                label={t({ message: "From", context: "lowest value" })}
                value={kind.from === undefined ? "" : String(kind.from)}
                onCommit={(from) => set({ from })}
                onEmpty={() => set({ from: undefined })}
              />
            </div>
          </fieldset>
        );
      })}
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2"
          onClick={() => change(addKind(doc, index, rule))}
        >
          {t`Add kind`}
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2"
          disabled={!canPickAgain(overlay)}
          onClick={() => change(pickAgain(doc, index, rule))}
        >
          {t`Pick again`}
        </Button>
      </div>
    </ToolPart>
  );
}
