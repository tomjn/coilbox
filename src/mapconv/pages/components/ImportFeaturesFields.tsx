import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { ChevronRight } from "lucide-react";
import { OptionSelect } from "@/components/OptionSelect";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import type { FeatureImportSource } from "../../bindings";
import { useFeatureTool } from "./featureToolContext";
import { PathField } from "./PathField";

/**
 * "Import" in the Features panel (issue #6086): which tool's files to read, the
 * files, and what the read came to.
 */
export function ImportFeaturesFields() {
  const { t } = useLingui();
  const { importer } = useFeatureTool();
  const { source, report } = importer;
  const sources: { value: FeatureImportSource; label: string }[] = [
    { value: "featureMap", label: t`PyMapConv feature map` },
    { value: "placement", label: t`PyMapConv placement file` },
    { value: "springboard", label: t`SpringBoard model.lua` },
  ];
  const lua = [{ name: t`Lua files`, extensions: ["lua"] }];

  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex w-full items-center gap-1 rounded-sm py-1 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronRight
          className="size-4 group-data-[state=open]:rotate-90"
          aria-hidden
        />
        <Trans>Import</Trans>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 pt-3">
        <OptionSelect
          ariaLabel={t`What to import`}
          value={source}
          onValueChange={(value) => {
            const picked = sources.find((s) => s.value === value);
            if (picked) importer.setSource(picked.value);
          }}
          options={sources}
          size="sm"
        />
        {source === "featureMap" ? (
          <>
            <PathField
              label={t`Feature map`}
              value={importer.path}
              onChange={importer.setPath}
              preview
              filters={[
                {
                  name: t`Images`,
                  extensions: ["png", "bmp", "tga", "tif", "tiff"],
                },
              ]}
            />
            <PathField
              label={t`Feature list`}
              value={importer.listPath}
              onChange={importer.setListPath}
              filters={[{ name: t`Text files`, extensions: ["txt"] }]}
            />
          </>
        ) : (
          <PathField
            label={
              source === "placement" ? t`Placement file` : t`SpringBoard model`
            }
            value={importer.path}
            onChange={importer.setPath}
            filters={source === "placement" ? undefined : lua}
          />
        )}
        <Button
          size="sm"
          disabled={!importer.ready || importer.busy}
          onClick={importer.run}
        >
          <Trans>Import features</Trans>
        </Button>
        {importer.error && (
          <p role="alert" className="break-words text-sm text-destructive">
            {importer.error}
          </p>
        )}
        {report && (
          <div role="status" className="space-y-1 text-sm">
            <p>
              <Plural
                value={report.added}
                one="Added # feature."
                other="Added # features."
              />{" "}
              <Plural
                value={report.skippedLines}
                one="Skipped # line."
                other="Skipped # lines."
              />
            </p>
            {report.skippedPixels > 0 && (
              <p>
                <Plural
                  value={report.skippedPixels}
                  one="# pixel names no line in the feature list."
                  other="# pixels name no line in the feature list."
                />
              </p>
            )}
            {report.offMap > 0 && (
              <p>
                <Plural
                  value={report.offMap}
                  one="Left out # feature that is off the map."
                  other="Left out # features that are off the map."
                />
              </p>
            )}
            {report.errors.length > 0 && (
              <ul className="max-h-24 overflow-auto text-xs text-muted-foreground">
                {report.errors.map((error) => (
                  <li key={error} className="break-words">
                    {error}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {report?.grassFrom &&
          (report.grassSaved ? (
            <p className="text-sm">
              <Trans>The blue channel is now the grass map.</Trans>
            </p>
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="h-auto whitespace-normal"
              disabled={importer.busy}
              onClick={importer.saveGrass}
            >
              <Trans>Use the blue channel as the grass map</Trans>
            </Button>
          ))}
      </CollapsibleContent>
    </Collapsible>
  );
}
