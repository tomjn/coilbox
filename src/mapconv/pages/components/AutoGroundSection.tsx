import { Trans, useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";
import { CheckField } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { FIRST_MATERIAL, rulesOf } from "../../autoGround";
import type { MapDoc, RuleName } from "../../mapDoc";
import { materialName } from "../../materialText";
import type { MaterialsState } from "../../useMaterials";
import { allMaterials, useMaterialThumbs } from "./materialThumbs";
import { ruleName } from "./ruleText";
import { ToolField } from "./ToolField";

/** The rules that lay a material on the ground by its slope and its height above the water
 *  (issue #7359), each with a switch, its material and its numbers. */
export function AutoGroundSection({
  doc,
  materials,
  floorIsPainted,
  isDry,
  needsHeights,
  disabled = false,
}: {
  doc: MapDoc;
  materials: MaterialsState;
  /** Paint the sea floor covers the ground under water. */
  floorIsPainted: boolean;
  /** No ground is under water. */
  isDry: boolean;
  /** The map has no Min height or no Max height, so no rule can be worked out. */
  needsHeights: boolean;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const { thumb, error } = useMaterialThumbs(materials.pictures);
  const { whyNot, busy } = materials;
  const off = disabled || busy || whyNot !== null;
  const rules = rulesOf(doc);
  const all = allMaterials(doc);
  const { slopes, shore, seaBed } = rules;

  const angle = (n: number) => Math.min(90, Math.max(0, n));
  const length = (n: number) => Math.max(0, n);
  const field = (
    label: string,
    unit: string,
    value: number,
    onCommit: (n: number) => void,
  ) => (
    <ToolField
      {...{ label, unit, onCommit }}
      value={String(value)}
      disabled={off}
    />
  );
  const rule = (name: RuleName, fields?: ReactNode, note?: ReactNode) => {
    const { on, material } = rules[name];
    const works = on && !(name === "seaBed" && floorIsPainted);
    const label = ruleName(name);
    return (
      <section aria-label={label} className="space-y-2">
        <CheckField
          label={label}
          checked={works}
          onChange={(on) => materials.rule(name, { on })}
          disabled={off || (name === "seaBed" && floorIsPainted)}
        />
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
        {works && (
          <div className="space-y-2 pl-6">
            <OptionSelect
              size="sm"
              ariaLabel={t`Material`}
              value={
                all.find(({ id }) => id === material)?.id ??
                FIRST_MATERIAL[name]
              }
              onValueChange={(material) => materials.rule(name, { material })}
              disabled={off}
              options={all.map((one) => ({
                value: one.id,
                label: materialName(one),
                icon: thumb(one),
              }))}
            />
            {fields && <div className="flex flex-wrap gap-1">{fields}</div>}
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="space-y-4">
      {whyNot && <p className="text-sm text-muted-foreground">{whyNot}</p>}
      {needsHeights && (
        <p className="text-sm text-muted-foreground">
          <Trans>Needs a Min height and a Max height, under Terrain.</Trans>
        </p>
      )}
      {(materials.error ?? error) && (
        <p role="alert" className="break-words text-sm text-destructive">
          {materials.error ?? error}
        </p>
      )}
      {rule(
        "slopes",
        <>
          {field(t`Starts at`, "°", slopes.from, (n) =>
            materials.rule("slopes", { from: angle(n) }),
          )}
          {field(t`Full at`, "°", slopes.to, (n) =>
            materials.rule("slopes", { to: angle(n) }),
          )}
        </>,
      )}
      {rule(
        "shore",
        <>
          {field(t`On land`, t`elmos`, shore.land, (n) =>
            materials.rule("shore", { land: length(n) }),
          )}
          {field(t`Into the water`, t`elmos`, shore.water, (n) =>
            materials.rule("shore", { water: length(n) }),
          )}
          {field(t`Greatest height`, t`elmos`, shore.height, (n) =>
            materials.rule("shore", { height: length(n) }),
          )}
          {field(t`Steepest ground`, "°", shore.steepest, (n) =>
            materials.rule("shore", { steepest: angle(n) }),
          )}
        </>,
      )}
      {rule(
        "seaBed",
        undefined,
        floorIsPainted ? (
          <Trans>
            Off while Paint the sea floor is on, under Sky and light.
          </Trans>
        ) : seaBed.on && isDry ? (
          <Trans>The map has no ground under water.</Trans>
        ) : undefined,
      )}
    </div>
  );
}
