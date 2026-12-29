import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import { useId } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { LandformList, namedLandforms } from "./LandformList";
import { LandformMaterials } from "./LandformMaterials";
import type { MapToolPanelProps } from "./mapTools";
import { usePathTool } from "./pathToolContext";
import { CHOSEN, DeleteButton, PutDownButton } from "./ToolButtons";
import { ToolField } from "./ToolField";
import { ToolPart } from "./ToolPart";

const round = (n: number) => String(Math.round(n * 100) / 100);

/** The chosen one looks like that of a list. */
const WAY = cn(
  "h-auto min-h-7 min-w-0 flex-1 whitespace-normal px-1 py-1 text-xs",
  "data-[state=on]:border-primary data-[state=on]:bg-accent",
  "data-[state=on]:text-foreground",
);

/** In the order of the panel. */
const MODES = ["change", "level", "follow", "none"] as const;

/**
 * The Path tool's panel (issue #7357): the ramps and paths with the top one first, what the
 * selected path does to the ground, and its chosen point.
 */
export function PathToolPanel({ doc }: MapToolPanelProps) {
  const { t } = useLingui();
  const id = useId();
  const tool = usePathTool();
  const landforms = namedLandforms(doc);
  const chosen = landforms.find(
    ({ landform }) => landform.id === tool.selected,
  );
  const path = chosen?.landform.kind === "path" ? chosen.landform : null;
  const point = path && tool.point !== null ? path.points[tool.point] : null;
  const number = (tool.point ?? 0) + 1;
  const pathName = chosen?.name ?? t`New path`;
  const name = point ? t`${pathName}, point ${number}` : pathName;
  const modes = {
    change: t`Raise or lower`,
    level: t`One height`,
    follow: t`Height of each point`,
    none: t`None`,
  };
  const elmos = t`elmos`;

  return (
    <div className="space-y-2">
      {tool.whyNot && (
        <p className="text-xs text-muted-foreground">{tool.whyNot}</p>
      )}
      <LandformList landforms={landforms} tool={tool} />
      {(chosen || tool.adding) && (
        <ToolPart
          name={name}
          end={
            tool.adding ? (
              <PutDownButton
                label={t`Stop adding`}
                keyName="Esc"
                onClick={() => tool.setAdding(false)}
              />
            ) : (
              <PutDownButton label={t`Clear selection`} onClick={tool.drop} />
            )
          }
        >
          {path && (
            <>
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor={id} className="text-xs font-normal">
                  <Trans>Curved</Trans>
                </Label>
                <Switch
                  id={id}
                  checked={path.curved}
                  onCheckedChange={(curved) => tool.edit({ curved })}
                />
              </div>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                spacing={1}
                className="w-full items-stretch"
                aria-label={t`What the path does to the ground`}
                value={path.mode}
                onValueChange={(value) => {
                  const mode = MODES.find((one) => one === value);
                  if (mode) tool.edit({ mode });
                }}
              >
                {MODES.map((mode) => (
                  <ToggleGroupItem key={mode} value={mode} className={WAY}>
                    {modes[mode]}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              {path.mode === "change" && (
                <div className="flex">
                  <ToolField
                    label={t`Raise by`}
                    unit={elmos}
                    value={round(path.amount)}
                    onCommit={(amount) => tool.edit({ amount })}
                  />
                </div>
              )}
              {path.mode === "level" && (
                <div className="flex">
                  <ToolField
                    label={t`Height`}
                    unit={elmos}
                    value={round(path.height)}
                    onCommit={(height) => tool.edit({ height })}
                  />
                </div>
              )}
              <div className="flex flex-wrap gap-1">
                <ToolField
                  label={t`Width`}
                  unit={elmos}
                  value={round(path.width)}
                  onCommit={(width) => {
                    if (width > 0) tool.edit({ width });
                  }}
                />
                <ToolField
                  label={t`Side slope width`}
                  unit={elmos}
                  value={round(path.side)}
                  onCommit={(side) => {
                    if (side >= 0) tool.edit({ side });
                  }}
                />
              </div>
              <LandformMaterials
                doc={doc}
                landform={path}
                state={tool.materials}
              />
              <fieldset className="min-w-0">
                <legend className="mb-1 text-xs text-muted-foreground">
                  <Trans>Rough edges</Trans>
                </legend>
                <div className="flex flex-wrap gap-1">
                  <ToolField
                    label={t`Strength`}
                    unit={elmos}
                    value={round(path.rough.strength)}
                    onCommit={(strength) => {
                      if (strength >= 0) tool.edit({ rough: { strength } });
                    }}
                  />
                  <ToolField
                    label={t`Size`}
                    unit={elmos}
                    value={round(path.rough.size)}
                    onCommit={(size) => {
                      if (size > 0) tool.edit({ rough: { size } });
                    }}
                  />
                </div>
              </fieldset>
              {point && (
                <fieldset className="min-w-0">
                  <legend className="mb-1 text-xs text-muted-foreground">
                    {t`Point ${number}`}
                  </legend>
                  <div className="flex flex-wrap gap-1">
                    <ToolField
                      label={t`X`}
                      value={round(point.x)}
                      onCommit={(x) => tool.editPoint({ x })}
                    />
                    <ToolField
                      label={t`Z`}
                      value={round(point.z)}
                      onCommit={(z) => tool.editPoint({ z })}
                    />
                    {path.mode === "follow" && (
                      <ToolField
                        label={t`Height`}
                        unit={elmos}
                        value={round(point.height)}
                        onCommit={(height) => tool.editPoint({ height })}
                      />
                    )}
                    <ToolField
                      label={t`Width`}
                      unit={elmos}
                      value={
                        point.width === undefined ? "" : round(point.width)
                      }
                      onCommit={(width) => {
                        if (width > 0) tool.editPoint({ width });
                      }}
                      onEmpty={() => tool.editPoint({ width: undefined })}
                    />
                  </div>
                </fieldset>
              )}
            </>
          )}
          {tool.past && (
            <p role="status" className="text-xs text-muted-foreground">
              {tool.past === "max" ? (
                <Trans>
                  The path stops at Max height, which is set under Terrain.
                </Trans>
              ) : (
                <Trans>
                  The path stops at Min height, which is set under Terrain.
                </Trans>
              )}
            </p>
          )}
          {chosen && (
            <div className="flex flex-wrap gap-1.5">
              {path && (
                <Button
                  size="sm"
                  variant="outline"
                  className={cn("h-7 px-2", tool.adding && CHOSEN)}
                  aria-pressed={tool.adding}
                  onClick={() => tool.setAdding(!tool.adding)}
                >
                  <Trans>Add points</Trans>
                </Button>
              )}
              <span className="ml-auto">
                <DeleteButton onClick={tool.remove} />
              </span>
            </div>
          )}
        </ToolPart>
      )}
    </div>
  );
}
