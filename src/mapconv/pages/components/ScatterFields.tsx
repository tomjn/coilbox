import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { X } from "lucide-react";
import type { ComponentProps } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { FeaturePickerButton } from "@/scenario/pages/components/FeaturePicker";
import { MIN_SPACING } from "../../scatter";
import { useFeatureTool } from "./featureToolContext";
import { ToolField } from "./ToolField";

/** A set of feature types to take from: the picker, and a chip for each. */
export function TypeList({
  features,
  units,
  loading,
  source,
  modal,
  disabled,
  types,
  onChange,
  label,
  removeLabel,
}: Pick<
  ComponentProps<typeof FeaturePickerButton>,
  "features" | "units" | "loading" | "source" | "modal" | "disabled"
> & {
  types: string[];
  onChange: (types: string[]) => void;
  /** The chips' list, where it is not the types to scatter. */
  label?: string;
  /** A chip's name, where it does not stop a scatter. */
  removeLabel?: (name: string) => string;
}) {
  const { t } = useLingui();
  const remove = removeLabel ?? ((name: string) => t`Stop scattering ${name}`);
  return (
    <>
      <FeaturePickerButton
        features={features}
        units={units}
        value=""
        onValueChange={(name) => {
          if (!types.includes(name)) onChange([...types, name]);
        }}
        onClear={() => {}}
        loading={loading}
        source={source}
        modal={modal}
        disabled={disabled}
        className="w-full"
      />
      {types.length > 0 && (
        <ul
          aria-label={label ?? t`Types to scatter`}
          className="flex flex-wrap gap-1"
        >
          {types.map((name) => (
            <li key={name}>
              <Button
                size="sm"
                variant="secondary"
                className="gap-1 font-normal"
                disabled={disabled}
                title={remove(name)}
                aria-label={remove(name)}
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

  const distance = (key: "metalDistance" | "startDistance") => (n: number) =>
    setScatter({ [key]: Math.max(0, n) });

  return (
    <>
      <div className="flex">
        <ToolField
          label={t`Max slope`}
          unit="°"
          value={scatter.maxSlope === null ? "" : String(scatter.maxSlope)}
          onCommit={(n) => setScatter({ maxSlope: Math.max(0, n) })}
          onEmpty={() => setScatter({ maxSlope: null })}
        />
      </div>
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
      <div className="flex flex-wrap gap-1">
        <ToolField
          label={t`Keep off metal`}
          unit={t`elmos`}
          value={String(scatter.metalDistance)}
          onCommit={distance("metalDistance")}
        />
        <ToolField
          label={t`Keep off starts`}
          unit={t`elmos`}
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
  const { scatter, setScatter, types, typesLoading, source } = useFeatureTool();

  /** Commit a distance in elmos, raised to the least spacing when below it. */
  const distance = (key: "radius" | "spacing") => (n: number) =>
    setScatter({ [key]: Math.max(MIN_SPACING, n) });

  return (
    <>
      <TypeList
        features={types}
        loading={typesLoading}
        source={source}
        units={units}
        types={scatter.types}
        onChange={(types) => setScatter({ types })}
      />
      <div className="flex flex-wrap gap-1">
        <ToolField
          label={t`Brush radius`}
          unit={t`elmos`}
          value={String(scatter.radius)}
          onCommit={distance("radius")}
        />
        <ToolField
          label={t`Spacing`}
          unit={t`elmos`}
          value={String(scatter.spacing)}
          onCommit={distance("spacing")}
        />
      </div>
      <GroundRuleFields />
    </>
  );
}
