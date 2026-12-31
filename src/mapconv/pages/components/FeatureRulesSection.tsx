import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Mountain, TreePine } from "lucide-react";
import { useMemo, useState } from "react";
import { CheckField } from "@/components/Field";
import { useGameUnits } from "@/content/useGameUnits";
import { formatList, formatNumber } from "@/lib/format";
import { isVent } from "../../featureEdits";
import {
  addFeatureRule,
  changeFeatureRule,
  type FeatureRuleChange,
  newRule,
  type RuleKind,
  removeFeatureRule,
  rulesIn,
  takeOverRule,
} from "../../featureRuleEdits";
import {
  type FeatureRule,
  type MapDoc,
  OWN_GROUND,
  placesFeatures,
} from "../../mapDoc";
import { coverOf, usedMaterials } from "../../materialEdits";
import { materialName } from "../../materialText";
import { MIN_SPACING } from "../../scatter";
import type { CompileFeatures } from "../../useCompileFeatures";
import type { RuledFeatures } from "../../useFeatureRules";
import type { MaterialsState } from "../../useMaterials";
import { FieldHelp } from "./Help";
import { allMaterials, useMaterialThumbs } from "./materialThumbs";
import { TypeList } from "./ScatterFields";
import { DeleteButton, ListRow, PutDownButton } from "./ToolButtons";
import { ToolField } from "./ToolField";
import { ToolPart } from "./ToolPart";

/** The rules that place features by the shape of the land and its materials (issue #7426):
 *  a list, and the numbers of the one that is open. */
export function FeatureRulesSection({
  doc,
  change,
  onAdd,
  ruled,
  files,
  materials,
  map,
  whyNot,
  fault,
  warning,
  disabled = false,
}: {
  doc: MapDoc;
  /** Changes the document as one step for undo. */
  change: (next: MapDoc) => void;
  /** A rule was added, so its features have to show. */
  onAdd: () => void;
  ruled: RuledFeatures;
  /** The types to pick from, and what the project's own files place. */
  files: Pick<
    CompileFeatures,
    | ("types" | "typesLoading" | "source" | "gameName")
    | ("fromFiles" | "authorsOwn" | "loading" | "errors")
  >;
  materials: Pick<MaterialsState, "pictures">;
  /** The sides of the map in elmos. */
  map: { width: number; height: number };
  /** What the map has to have before a rule can work. */
  whyNot: string | null;
  /** Why the rules make nothing. */
  fault: string | null;
  /** What there is to say of how many features the map has. */
  warning: string | null;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const [opened, setOpened] = useState<string | null>(null);
  const rules = rulesIn(doc);
  const rule = rules.find(({ id }) => id === opened);
  const off = disabled || whyNot !== null;
  const { units } = useGameUnits(files.gameName);
  const unitNames = useMemo(
    () => new Set(units.map((unit) => unit.name.toLowerCase())),
    [units],
  );
  // A vent is a place to build on, so its place is for the author to choose.
  const types = useMemo(
    () => files.types.filter((f) => !isVent(f.name) && !f.piece),
    [files.types],
  );
  const nameOf = (one: FeatureRule) =>
    one.types.length > 0
      ? formatList(one.types, "unit")
      : t`No features chosen`;
  const add = (kind: RuleKind) => {
    const next = newRule(doc, kind, map);
    change(addFeatureRule(doc, next, files.fromFiles));
    setOpened(next.id);
    onAdd();
  };
  const takesFiles = !placesFeatures(doc);

  return (
    <div className="space-y-3">
      {whyNot && <p className="text-sm text-muted-foreground">{whyNot}</p>}
      {fault && (
        <p role="alert" className="break-words text-sm text-destructive">
          {fault}
        </p>
      )}
      {takesFiles &&
        files.errors.map((error) => (
          <p key={error} className="break-words text-sm text-destructive">
            {error}
          </p>
        ))}
      {rules.length > 0 && (
        <>
          <ul aria-label={t`Rules`} className="space-y-0.5">
            {rules.map((one) => (
              <li key={one.id}>
                <ListRow
                  on={one.id === opened}
                  className="justify-between gap-2"
                  onClick={() => setOpened(one.id === opened ? null : one.id)}
                >
                  <span className="truncate">{nameOf(one)}</span>
                  <span className="shrink-0 tabular-nums">
                    {formatNumber(ruled.byRule.get(one.id)?.length ?? 0)}
                  </span>
                </ListRow>
              </li>
            ))}
          </ul>
          <p role="status" className="px-2 text-xs text-muted-foreground">
            {ruled.busy && !off ? (
              <Trans>Working out the features…</Trans>
            ) : (
              <Plural
                value={ruled.all.length}
                one="# feature from the rules"
                other="# features from the rules"
              />
            )}
          </p>
        </>
      )}
      {warning && (
        <p
          role="status"
          className="px-2 text-xs text-amber-600 dark:text-amber-400"
        >
          {warning}
        </p>
      )}
      {rule && (
        <ToolPart
          name={nameOf(rule)}
          end={
            <PutDownButton
              label={t`Clear selection`}
              onClick={() => setOpened(null)}
            />
          }
        >
          <TypeList
            features={types}
            units={unitNames}
            loading={files.typesLoading}
            source={files.source}
            disabled={off}
            types={rule.types}
            onChange={(types) =>
              change(changeFeatureRule(doc, rule.id, { types }))
            }
            label={t`Features to pick from`}
            removeLabel={(name) => t`Take ${name} out of the rule`}
          />
          <RuleFields
            {...{ doc, rule, materials }}
            disabled={off}
            onChange={(by) => change(changeFeatureRule(doc, rule.id, by))}
          />
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2"
              disabled={off || ruled.busy || fault !== null}
              title={t`Turns them into features that you can select and move, and takes the rule away`}
              onClick={() =>
                change(
                  takeOverRule(doc, rule.id, ruled.byRule.get(rule.id) ?? []),
                )
              }
            >
              <Trans>Make them mine</Trans>
            </Button>
            <span className="ml-auto">
              <DeleteButton
                disabled={disabled}
                onClick={() => change(removeFeatureRule(doc, rule.id))}
              />
            </span>
          </div>
        </ToolPart>
      )}
      {files.authorsOwn > 0 && (
        <p className="text-xs text-muted-foreground">
          <Plural
            value={files.authorsOwn}
            one="The map has Lua of its own that places # feature. That stays as it is, and once there is a rule the 3D view does not show it."
            other="The map has Lua of its own that places # features. Those stay as they are, and once there is a rule the 3D view does not show them."
          />
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {(["trees", "rocks"] as const).map((kind) => (
          <Button
            key={kind}
            size="sm"
            variant="outline"
            className="h-7 px-2"
            // The first rule takes them into the project.
            disabled={off || (takesFiles && files.loading)}
            onClick={() => add(kind)}
          >
            {kind === "trees" ? <TreePine /> : <Mountain />}
            {kind === "trees" ? t`Add trees` : t`Add rocks`}
          </Button>
        ))}
        <FieldHelp label={t`Automatic features`}>
          <p>
            <Trans>
              A rule places features by the shape of the land and its materials,
              and follows both when they change. What you place yourself is
              never moved.
            </Trans>
          </p>
          <p>
            <Trans>
              Add trees starts with the numbers for a forest, and Add rocks with
              those for boulders at the foot of a cliff. You can change all of
              them. The first rule takes the features of a features file into
              the project.
            </Trans>
          </p>
        </FieldHelp>
      </div>
    </div>
  );
}

/** What a rule goes by. */
function RuleFields({
  doc,
  rule,
  materials,
  disabled,
  onChange,
}: {
  doc: MapDoc;
  rule: FeatureRule;
  materials: Pick<MaterialsState, "pictures">;
  disabled: boolean;
  onChange: (change: FeatureRuleChange) => void;
}) {
  const { t } = useLingui();
  const { thumb } = useMaterialThumbs(materials.pictures);
  const grows = new Set(rule.materials);
  // The author's own picture does not show under a cover.
  const hasOwn = grows.has(OWN_GROUND) || !coverOf(doc);
  const used = new Set(usedMaterials(doc).map(({ id }) => id));
  const grounds = allMaterials(doc).filter(
    ({ id }) => used.has(id) || grows.has(id),
  );
  const growOn = (id: string, on: boolean) =>
    onChange({
      materials: on
        ? [...rule.materials, id]
        : rule.materials.filter((one) => one !== id),
    });

  type Key = {
    [key in keyof FeatureRuleChange]-?: FeatureRuleChange[key] extends
      | number
      | undefined
      ? key
      : never;
  }[keyof FeatureRuleChange];
  const field = (
    label: string,
    unit: string,
    key: Key,
    [least, most]: [number, number] = [0, Number.POSITIVE_INFINITY],
    empty?: number | null,
  ) => {
    const value = rule[key];
    const isEmpty = value === undefined || value === empty;
    return (
      <ToolField
        {...{ label, unit, disabled }}
        value={isEmpty && empty !== undefined ? "" : String(value ?? "")}
        onCommit={(n) =>
          onChange({ [key]: Math.min(most, Math.max(least, n)) })
        }
        onEmpty={
          empty === undefined
            ? undefined
            : () => onChange({ [key]: empty ?? undefined })
        }
      />
    );
  };
  const angle: [number, number] = [0, 90];
  const share: [number, number] = [0, 100];
  const anyHeight: [number, number] = [
    Number.NEGATIVE_INFINITY,
    Number.POSITIVE_INFINITY,
  ];
  const elmos = t`elmos`;

  return (
    <>
      <fieldset className="space-y-2 py-1" disabled={disabled}>
        <legend className="mb-1.5 text-xs font-medium">
          <Trans>Only on</Trans>
        </legend>
        {hasOwn && (
          <CheckField
            label={t`Your ground picture`}
            checked={grows.has(OWN_GROUND)}
            onChange={(on) => growOn(OWN_GROUND, on)}
            disabled={disabled}
          />
        )}
        {grounds.map((one) => (
          <div key={one.id} className="flex items-center gap-2">
            {thumb(one)}
            <CheckField
              label={materialName(one)}
              checked={grows.has(one.id)}
              onChange={(on) => growOn(one.id, on)}
              disabled={disabled}
            />
          </div>
        ))}
      </fieldset>
      <div className="flex flex-wrap gap-1">
        {field(t`Density`, "%", "density", share)}
        {field(t`Spacing`, elmos, "spacing", [
          MIN_SPACING,
          Number.POSITIVE_INFINITY,
        ])}
        {field(t`In groups`, "%", "groups", share)}
        {field(t`Slope from`, "°", "slopeFrom", angle)}
        {field(t`Slope to`, "°", "slopeTo", angle)}
        {field(t`Height from`, elmos, "heightFrom", anyHeight, null)}
        {field(t`Height to`, elmos, "heightTo", anyHeight, null)}
        {field(t`Near a cliff`, elmos, "cliffDistance", undefined, 0)}
        {rule.cliffDistance > 0 &&
          field(t`Slope of a cliff`, "°", "cliffSlope", angle)}
        {field(t`Keep off metal`, elmos, "metalDistance")}
        {field(t`Keep off starts`, elmos, "startDistance")}
      </div>
      <div className="space-y-2 py-1">
        <CheckField
          label={t`Keep off ramps and paths`}
          checked={rule.avoidRoads}
          onChange={(avoidRoads) => onChange({ avoidRoads })}
          disabled={disabled}
        />
        <CheckField
          label={t`Keep away from other features`}
          checked={rule.avoidFeatures}
          onChange={(avoidFeatures) => onChange({ avoidFeatures })}
          disabled={disabled}
        />
      </div>
    </>
  );
}
