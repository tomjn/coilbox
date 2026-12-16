import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { X } from "lucide-react";
import type { ComponentProps } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { FeaturePickerButton } from "@/scenario/pages/components/FeaturePicker";
import { MIN_SPACING } from "../../scatter";
import { CommitField, parseNumber } from "./CommitField";
import { useFeatureTool } from "./featureToolContext";

/** A set of feature types to take from: the picker, and a chip for each. */
export function TypeList({
  units,
  types,
  onChange,
}: {
  units: ComponentProps<typeof FeaturePickerButton>["units"];
  types: string[];
  onChange: (types: string[]) => void;
}) {
  const { t } = useLingui();
  const tool = useFeatureTool();
  return (
    <>
      <FeaturePickerButton
        features={tool.types}
        units={units}
        value=""
        onValueChange={(name) => {
          if (!types.includes(name)) onChange([...types, name]);
        }}
        onClear={() => {}}
        loading={tool.typesLoading}
        source={tool.source}
        className="w-full"
      />
      {types.length > 0 && (
        <ul aria-label={t`Types to scatter`} className="flex flex-wrap gap-1">
          {types.map((name) => (
            <li key={name}>
              <Button
                size="sm"
                variant="secondary"
                className="gap-1 font-normal"
                title={t`Stop scattering ${name}`}
                aria-label={t`Stop scattering ${name}`}
                onClick={() => onChange(types.filter((n) => n !== name))}
              >
                {name}
                <X className="size-3.5 shrink-0" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** The ground to leave bare: slope, water, metal and starts. The brush and the
 *  image scatter share them. */
export function GroundRuleFields() {
  const { t } = useLingui();
  const { scatter, setScatter, scatterNeedsHeights } = useFeatureTool();

  const distance =
    (key: "metalDistance" | "startDistance") => (text: string) => {
      const n = parseNumber(text);
      if (n !== null) setScatter({ [key]: Math.max(0, n) });
    };

  return (
    <>
      <CommitField
        label={t`Max slope (degrees)`}
        value={scatter.maxSlope === null ? "" : String(scatter.maxSlope)}
        onCommit={(text) => {
          const n = parseNumber(text);
          if (n !== null) setScatter({ maxSlope: Math.max(0, n) });
          else if (text.trim() === "") setScatter({ maxSlope: null });
        }}
      />
      <div className="flex items-center gap-2">
        <Switch
          id="mapconv-scatter-dry"
          checked={scatter.keepDry}
          onCheckedChange={(keepDry) => setScatter({ keepDry })}
        />
        <Label htmlFor="mapconv-scatter-dry" className="text-sm font-normal">
          <Trans>Keep out of water</Trans>
        </Label>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <CommitField
          label={t`Keep off metal (elmos)`}
          value={String(scatter.metalDistance)}
          onCommit={distance("metalDistance")}
        />
        <CommitField
          label={t`Keep off starts (elmos)`}
          value={String(scatter.startDistance)}
          onCommit={distance("startDistance")}
        />
      </div>
      {scatterNeedsHeights && (
        <p role="status" className="text-sm text-muted-foreground">
          <Trans>
            The map's heights are not known. Set the heightmap and its height
            range, or clear Max slope and turn Keep out of water off.
          </Trans>
        </p>
      )}
    </>
  );
}

/**
 * The scatter brush's settings in the Features panel (issue #6084): the types to
 * take from, the brush's size, and the ground to leave bare.
 */
export function ScatterFields({
  units,
}: {
  units: ComponentProps<typeof FeaturePickerButton>["units"];
}) {
  const { t } = useLingui();
  const { scatter, setScatter } = useFeatureTool();

  /** Commit a distance in elmos, ignoring anything below the least spacing. */
  const distance = (key: "radius" | "spacing") => (text: string) => {
    const n = parseNumber(text);
    if (n !== null) setScatter({ [key]: Math.max(MIN_SPACING, n) });
  };

  return (
    <>
      <TypeList
        units={units}
        types={scatter.types}
        onChange={(types) => setScatter({ types })}
      />
      <div className="grid grid-cols-2 gap-3">
        <CommitField
          label={t`Brush radius (elmos)`}
          value={String(scatter.radius)}
          onCommit={distance("radius")}
        />
        <CommitField
          label={t`Spacing (elmos)`}
          value={String(scatter.spacing)}
          onCommit={distance("spacing")}
        />
      </div>
      <GroundRuleFields />
    </>
  );
}
