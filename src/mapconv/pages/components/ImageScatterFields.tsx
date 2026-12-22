import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import type { ComponentProps } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { GEO_VENT } from "../../featureEdits";
import { CHANNELS, type Channel } from "../../scatterImage";
import { CommitField, parseNumber } from "./CommitField";
import { useFeatureTool } from "./featureToolContext";
import { PathField } from "./PathField";
import { GroundRuleFields, TypeList } from "./ScatterFields";

/**
 * "Scatter from an image" in the Features panel (issue #6085): the image, what
 * its red, green and blue channels place, the ground to leave bare, how many
 * features that comes to, and Apply.
 */
export function ImageScatterFields({
  units,
}: {
  units: ComponentProps<typeof TypeList>["units"];
}) {
  const { t } = useLingui();
  const { image, types, typesLoading, source } = useFeatureTool();
  const names: Record<Channel, string> = {
    red: t`Red`,
    green: t`Green`,
    blue: t`Blue`,
  };
  const count = image.placed.length;
  const vents = image.placed.filter((f) => f.name === GEO_VENT).length;

  return (
    <>
      <PathField
        label={t`Image`}
        value={image.path}
        onChange={image.setPath}
        preview
        filters={[
          {
            name: t`Images`,
            extensions: ["png", "bmp", "tga", "jpg", "jpeg", "tif", "tiff"],
          },
        ]}
      />
      {image.error && (
        <p role="alert" className="text-sm text-destructive">
          {image.error}
        </p>
      )}
      {CHANNELS.map((channel) => (
        <fieldset key={channel} className="space-y-2">
          <legend className="mb-2 text-sm font-medium">{names[channel]}</legend>
          <TypeList
            features={types}
            loading={typesLoading}
            source={source}
            units={units}
            types={image.channels[channel].types}
            onChange={(types) => image.setChannel(channel, { types })}
          />
          <CommitField
            label={t`Chance (%)`}
            value={String(image.channels[channel].chance)}
            onCommit={(text) => {
              const n = parseNumber(text);
              if (n !== null)
                image.setChannel(channel, {
                  chance: Math.min(100, Math.max(0, n)),
                });
            }}
          />
        </fieldset>
      ))}
      {image.canMarkVents && (
        <div className="flex items-center gap-2">
          <Switch
            id="mapconv-image-vents"
            checked={image.vents}
            onCheckedChange={image.setVents}
          />
          <Label htmlFor="mapconv-image-vents" className="text-sm font-normal">
            <Trans>Low alpha marks vents</Trans>
          </Label>
        </div>
      )}
      <GroundRuleFields />
      {image.path !== "" && (
        <p role="status" className="text-sm">
          {image.reading ? (
            <Trans>Reading the image</Trans>
          ) : (
            <>
              <Plural
                value={count}
                one="# feature would be added."
                other="# features would be added."
              />{" "}
              {vents > 0 && (
                <Plural
                  value={vents}
                  one="# of them is a geothermal vent."
                  other="# of them are geothermal vents."
                />
              )}
            </>
          )}
        </p>
      )}
      <Button size="sm" disabled={count === 0} onClick={image.apply}>
        <Trans>Apply</Trans>
      </Button>
    </>
  );
}
