import { Trans, useLingui } from "@lingui/react/macro";
import { LandformList, namedLandforms } from "./LandformList";
import { LandformMaterials } from "./LandformMaterials";
import type { MapToolPanelProps } from "./mapTools";
import { useRampTool } from "./rampToolContext";
import { DeleteButton, PutDownButton } from "./ToolButtons";
import { ToolField } from "./ToolField";
import { ToolPart } from "./ToolPart";

const round = (n: number) => String(Math.round(n * 100) / 100);

/**
 * The Ramp tool's panel (issue #7356): the ramps and paths with the top one first, and the
 * sizes and the two ends of the selected ramp.
 */
export function RampToolPanel({ doc }: MapToolPanelProps) {
  const { t } = useLingui();
  const tool = useRampTool();
  const landforms = namedLandforms(doc);
  const chosen = landforms.find(
    ({ landform }) => landform.id === tool.selected,
  );
  const ramp = chosen?.landform.kind === "ramp" ? chosen.landform : null;

  const length = (label: string, key: "width" | "side" | "runIn" | "runOut") =>
    ramp && (
      <ToolField
        label={label}
        unit={t`elmos`}
        value={round(ramp[key])}
        onCommit={(n) => {
          if (n > 0 || (n === 0 && key !== "width")) tool.edit({ [key]: n });
        }}
      />
    );
  const end = (label: string, key: "from" | "to") => {
    if (!ramp) return null;
    const field = (
      label: string,
      axis: "x" | "z" | "height",
      unit?: string,
    ) => (
      <ToolField
        label={label}
        unit={unit}
        value={round(ramp[key][axis])}
        onCommit={(n) => tool.edit({ [key]: { ...ramp[key], [axis]: n } })}
      />
    );
    return (
      <fieldset className="min-w-0">
        <legend className="mb-1 text-xs text-muted-foreground">{label}</legend>
        <div className="flex flex-wrap gap-1">
          {field(t`X`, "x")}
          {field(t`Z`, "z")}
          {field(t`Height`, "height", t`elmos`)}
        </div>
      </fieldset>
    );
  };

  return (
    <div className="space-y-2">
      {tool.whyNot && (
        <p className="text-xs text-muted-foreground">{tool.whyNot}</p>
      )}
      <LandformList landforms={landforms} tool={tool} />
      {chosen && (
        <ToolPart
          name={chosen.name}
          end={<PutDownButton label={t`Clear selection`} onClick={tool.drop} />}
        >
          {ramp && (
            <>
              <div className="flex flex-wrap gap-1">
                {length(t`Width`, "width")}
                {ramp.bank === undefined ? (
                  length(t`Side slope width`, "side")
                ) : (
                  <ToolField
                    label={t`Side angle`}
                    unit={t`degrees`}
                    value={round((Math.atan(ramp.bank) * 180) / Math.PI)}
                    onCommit={(n) => {
                      if (n > 0 && n < 90)
                        tool.edit({ bank: Math.tan((n * Math.PI) / 180) });
                    }}
                  />
                )}
              </div>
              <div className="flex flex-wrap gap-1">
                {length(t`Run in`, "runIn")}
                {length(t`Run out`, "runOut")}
              </div>
              <LandformMaterials
                doc={doc}
                landform={ramp}
                state={tool.materials}
              />
              {end(t({ message: "Start", context: "of a ramp" }), "from")}
              {end(t({ message: "End", context: "of a ramp" }), "to")}
            </>
          )}
          {tool.past && (
            <p role="status" className="text-xs text-muted-foreground">
              {tool.past === "max" ? (
                <Trans>
                  The ramp stops at Max height, which is set under Terrain.
                </Trans>
              ) : (
                <Trans>
                  The ramp stops at Min height, which is set under Terrain.
                </Trans>
              )}
            </p>
          )}
          <div className="flex justify-end">
            <DeleteButton onClick={tool.remove} />
          </div>
        </ToolPart>
      )}
    </div>
  );
}
