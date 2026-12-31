/**
 * One condition or action, and the parameters it takes.
 *
 * Every field is built from the parameter's entry in `triggerTypes.ts` rather
 * than from the name of the type it belongs to, so a condition or action added
 * to that table arrives with a form and no change here. A game's own types
 * arrive the same way: `missions/extensions.lua` declares the same parameter
 * shape, and `stepTypes` hands the two over as one table (#776). A type neither
 * declares has no entry to build a form from, so its parameters are shown as
 * they are and kept as they are rather than being dropped.
 *
 * The rule the whole panel exists for: a parameter that names something in the
 * document is a dropdown over that registry. A zone is picked, never typed, so
 * it cannot be a zone that does not exist.
 *
 * Capability gating (#765) hangs off the same table: it decides which types the
 * picker below offers and which it greys out, and needs nothing from the fields.
 */

import type { MessageDescriptor } from "@lingui/core";
import { t as coreT, msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import {
  ArrowDown,
  ArrowUp,
  MapPin,
  Plus,
  TriangleAlert,
  X,
} from "lucide-react";
import { useId, useState } from "react";
import { OptionSelect } from "@/components/OptionSelect";
import { Switch } from "@/components/ui/switch";
import type { UnitDatasetEntry } from "@/content/bindings";
import { UnitPickerButton } from "@/content/pages/components/UnitPicker";
import { lowerMidSentence } from "@/i18n/midSentence";
import { useFieldText } from "@/lib/useFieldText";
import type { ExtensionTypes } from "../../extensions";
import {
  amountVar,
  type Point,
  type Scenario,
  type ScenarioParam,
  type TriggerStep,
} from "../../model";
import {
  ACTION_GROUP_ORDER,
  CONDITION_GROUP_ORDER,
  GAME_TYPE_GROUP,
  groupLabel,
  isUnitDefParam,
  type ParamSpec,
  TYPE_DESCRIPTIONS,
  TYPE_GROUPS,
} from "../../triggerTypes";
import type { MissionIssue } from "../../validate";
import { OrderRow } from "./GroupControls";
import {
  huntableTeams,
  orderOfKind,
  targetOptions,
  withOrder,
  withoutOrder,
} from "./groups";
import { FieldProblem } from "./panels";
import { TeamSelect } from "./TeamSelect";
import { paramProblem } from "./triggerProblems";
import {
  ordersParam,
  type PointTarget,
  paramOrders,
  registryOptions,
  type StepList,
  type StepRef,
  stepDefaults,
  stepLabel,
  stepTypes,
} from "./triggers";

/* -------------------------------------------------------------------------- *
 * Reading a stored parameter. The document holds JSON, so every field narrows
 * what it was given rather than trusting it.
 * -------------------------------------------------------------------------- */

const asNumber = (v: ScenarioParam | undefined): number | undefined =>
  typeof v === "number" ? v : undefined;

const asString = (v: ScenarioParam | undefined): string =>
  typeof v === "string" ? v : "";

const asStrings = (v: ScenarioParam | undefined): string[] =>
  Array.isArray(v)
    ? v.filter((item): item is string => typeof item === "string")
    : [];

function asPoint(v: ScenarioParam | undefined): Point | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const { x, z } = v as Record<string, ScenarioParam>;
  return typeof x === "number" && typeof z === "number" ? { x, z } : null;
}

/**
 * The accessible name for one parameter's control: the step type, its plain
 * label, and its schema key when the label says something the key does not,
 * so an author reading Mission Lua can still trace the field back to what
 * compiled it (issue #2274). The key is left out when the label already is
 * it, so a field like `zone` is not read out twice.
 */
function paramAccessibleName(
  typeLabel: string,
  name: string,
  friendly: string,
): string {
  return friendly === name
    ? coreT`${typeLabel} ${friendly}`
    : coreT`${typeLabel} ${friendly}, ${name}`;
}

/** The value a `default` in a parameter's spec substitutes when the field is
 *  left empty, as a placeholder ("default 1"), or a plain word saying the
 *  field can be left out when no fixed value is known (`min` and `max` mean
 *  unbounded, not a particular number). Required fields show nothing, since
 *  there is nothing to leave out. */
function emptyPlaceholder(
  optional: boolean,
  defaultValue?: number | string,
): string {
  if (!optional) return "";
  return defaultValue === undefined
    ? coreT`optional`
    : coreT`default ${defaultValue}`;
}

/** Whether the map is waiting for the point this field asked for. */
function isAsking(picking: PointTarget | null, want: PointTarget): boolean {
  return (
    picking !== null &&
    picking.param === want.param &&
    picking.order === want.order &&
    picking.ref.triggerId === want.ref.triggerId &&
    picking.ref.list === want.ref.list &&
    picking.ref.index === want.ref.index
  );
}

/* -------------------------------------------------------------------------- *
 * The step.
 * -------------------------------------------------------------------------- */

export function StepRow({
  step,
  at,
  scenario,
  extensions,
  unsupported,
  units,
  unitsLoading,
  issues,
  picking,
  onPick,
  onParam,
  onNegate,
  onLatch,
  onMove,
  onRemove,
}: {
  step: TriggerStep;
  /** Where this step sits, which is what a point pick is written back to. */
  at: StepRef;
  scenario: Scenario;
  /** The types the scenario's game declares for itself. */
  extensions: ExtensionTypes;
  /** Why the runtime that will play this scenario cannot run this step, or
   *  undefined when it can. */
  unsupported: string | undefined;
  units: UnitDatasetEntry[];
  unitsLoading: boolean;
  /** What the validator has found wrong with the mission, so a parameter
   *  naming a reference that does not resolve can say so next to itself
   *  (issue #2287). */
  issues: MissionIssue[];
  /** What the map is being asked for, or null when it is not waiting. */
  picking: PointTarget | null;
  onPick: (target: PointTarget | null) => void;
  /** Set one parameter, or take it out when the value is undefined. */
  onParam: (name: string, value: ScenarioParam | undefined) => void;
  /** Read this condition the other way round, or null on an action, which has
   *  no truth to turn over. */
  onNegate: ((negate: boolean) => void) | null;
  /** Count this condition as holding once it has held, or null on an action. */
  onLatch: ((latched: boolean) => void) | null;
  /** Move the step within its list, or null where order carries no meaning. */
  onMove: ((delta: number) => void) | null;
  onRemove: () => void;
}) {
  const { t } = useLingui();
  const spec = stepTypes(at.list, extensions)[step.type];
  const typeLabel = stepLabel(step.type, extensions);

  return (
    <li className="rounded-md border border-border/60 bg-muted/20 p-2">
      <div className="flex items-center gap-1.5">
        {/* Ahead of "not", because what is remembered is the condition as
            "not" leaves it. */}
        {onLatch && (
          <Button
            size="sm"
            variant={step.latched ? "default" : "outline"}
            className="h-6 shrink-0 px-1.5 text-[11px]"
            aria-pressed={step.latched === true}
            title={
              step.latched
                ? t`Holds for the rest of the mission once it has held. Press to ask about now again.`
                : t`Count this condition as holding for the rest of the mission once it has held.`
            }
            onClick={() => onLatch(step.latched !== true)}
          >
            <Trans>has happened</Trans>
          </Button>
        )}
        {/* The row reads "not units in zone" when it is on, which is the
            sentence the trigger makes. A button rather than a checkbox because
            it is one word that is either there or is not, and because the
            condition's own name has to stay the widest thing in the row. */}
        {onNegate && (
          <Button
            size="sm"
            variant={step.negate ? "default" : "outline"}
            className="h-6 shrink-0 px-1.5 text-[11px]"
            aria-pressed={step.negate === true}
            title={
              step.negate
                ? t`Holds while this condition does not. Press to read it the right way up again.`
                : t`Read this condition the other way round, so it holds while the condition does not.`
            }
            onClick={() => onNegate(step.negate !== true)}
          >
            <Trans>not</Trans>
          </Button>
        )}
        <span className="min-w-0 flex-1 truncate text-xs font-medium">
          {typeLabel}
        </span>
        {!spec && (
          <span
            className="flex items-center gap-1 text-[11px] text-amber-300"
            title={t`Coilbox has no form for this type, so its parameters are shown and kept as they are.`}
          >
            <TriangleAlert className="size-3.5" /> <Trans>unknown type</Trans>
          </span>
        )}
        {unsupported && (
          <span
            className="flex items-center gap-1 text-[11px] text-amber-300"
            title={t`The runtime that would play this scenario does not implement this type, so the mission is refused at launch until the game's runtime catches up or the step goes.`}
          >
            <TriangleAlert className="size-3.5" />{" "}
            {lowerMidSentence(unsupported)}
          </span>
        )}
        {onMove && (
          <>
            <Button
              size="sm"
              variant="ghost"
              className="size-7 p-0"
              aria-label={t`Move up`}
              onClick={() => onMove(-1)}
            >
              <ArrowUp className="size-3.5" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="size-7 p-0"
              aria-label={t`Move down`}
              onClick={() => onMove(1)}
            >
              <ArrowDown className="size-3.5" />
            </Button>
          </>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="size-7 p-0 text-destructive hover:text-destructive"
          aria-label={t`Remove ${typeLabel}`}
          onClick={onRemove}
        >
          <X className="size-3.5" />
        </Button>
      </div>

      {spec ? (
        <div className="mt-1.5 flex flex-col gap-1.5">
          {Object.entries(spec).map(([name, param]) => (
            <ParamField
              key={name}
              // Reseed a typed box when the selection moves to another step.
              fieldKey={`${at.triggerId}#${at.list}#${at.index}#${name}`}
              name={name}
              spec={param}
              value={step.params[name]}
              typeLabel={typeLabel}
              at={at}
              scenario={scenario}
              units={units}
              unitsLoading={unitsLoading}
              issues={issues}
              picking={picking}
              onPick={onPick}
              onChange={(value) => onParam(name, value)}
            />
          ))}
        </div>
      ) : (
        <ul className="mt-1.5 space-y-0.5 font-mono text-[11px] text-muted-foreground">
          {Object.entries(step.params).map(([name, value]) => (
            <li key={name} className="truncate">
              {name} = {JSON.stringify(value)}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** The palette's value for "At the start". The colon keeps it apart from any
 *  type name a game could declare. */
const AT_THE_START_OPTION = "coilbox:at_the_start";

/**
 * One condition or action added to the end of a list.
 *
 * A type that cannot be used is greyed with the reason rather than left out, so
 * the list says what the runtime can do and what it would take to do the rest.
 * There are two reasons, and the runtime's comes first because it is the one the
 * author cannot fix by editing the document: the target runtime does not
 * implement the type (#765), or its references have nothing to point at yet.
 *
 * A type the game declares itself (#776) is offered on the same footing as
 * coilbox's own, and is never gated: the game implements it, so the game can run
 * it. What it looks like is the game's to say, so its declared description is
 * shown where a built-in type shows its own (issue #2286). A game's type that
 * ships no description of its own says so rather than falling back to a list of
 * its parameter names, which is not a description of what the type does.
 *
 * The options are banded by `TYPE_GROUPS` (issue #2273) so the dropdown reads as
 * a handful of short named lists rather than one long undifferentiated one. A
 * game's own type carries no band of its own, so it falls back to
 * `GAME_TYPE_GROUP`, offered after every built-in band rather than dropped or
 * left to sort wherever its name happens to land.
 */
export function AddStep({
  list,
  scenario,
  extensions,
  unitDefs,
  gate,
  atTheStart,
  onAdd,
}: {
  list: StepList;
  scenario: Scenario;
  /** The types the scenario's game declares for itself. */
  extensions: ExtensionTypes;
  unitDefs: string[];
  /** Why each type the target runtime cannot run is unavailable, by type name. */
  gate: Record<string, string>;
  /** The "At the start" entry, on the conditions list only. It is not a type,
   *  because picking it empties the list rather than adding to it. */
  atTheStart?: { active: boolean; onPick: () => void };
  onAdd: (step: TriggerStep) => void;
}) {
  const { t } = useLingui();
  const table = stepTypes(list, extensions);
  const declared =
    list === "conditions" ? extensions.conditions : extensions.actions;
  const groupOrder =
    list === "conditions" ? CONDITION_GROUP_ORDER : ACTION_GROUP_ORDER;
  const groupRank = new Map<string, number>(
    groupOrder.map((group, index) => [group, index]),
  );
  const startOption = atTheStart && {
    value: AT_THE_START_OPTION,
    label: t`At the start`,
    description: t`Fires once, as soon as the mission starts. Replaces this trigger's other conditions.`,
    trailing: atTheStart.active ? t`Already set` : undefined,
    disabled: atTheStart.active,
    group: "Time",
  };
  const typeOptions = Object.entries(table).map(([type, spec]) => {
    const defaults = stepDefaults(spec, { scenario, unitDefs });
    const reason = gate[type] ?? defaults.needs;
    return {
      value: type,
      label: stepLabel(type, extensions),
      description:
        declared[type]?.description ??
        TYPE_DESCRIPTIONS[type] ??
        t`No description.`,
      trailing: reason,
      disabled: reason !== undefined,
      group: TYPE_GROUPS[type] ?? GAME_TYPE_GROUP,
    };
  });
  const options = (startOption ? [startOption, ...typeOptions] : typeOptions)
    .sort(
      (a, b) =>
        (groupRank.get(a.group) ?? groupOrder.length) -
        (groupRank.get(b.group) ?? groupOrder.length),
    )
    .map((option) => ({ ...option, group: groupLabel(option.group) }));

  return (
    <OptionSelect
      size="sm"
      value=""
      placeholder={
        list === "conditions" ? t`Add a condition` : t`Add an action`
      }
      options={options}
      onValueChange={(type) => {
        if (type === AT_THE_START_OPTION) {
          atTheStart?.onPick();
          return;
        }
        if (gate[type] || !table[type]) return;
        const defaults = stepDefaults(table[type], { scenario, unitDefs });
        if (defaults.params) onAdd({ type, params: defaults.params });
      }}
    />
  );
}

/* -------------------------------------------------------------------------- *
 * One parameter.
 * -------------------------------------------------------------------------- */

function ParamField({
  fieldKey,
  name,
  spec,
  value,
  typeLabel,
  at,
  scenario,
  units,
  unitsLoading,
  issues,
  picking,
  onPick,
  onChange,
}: {
  fieldKey: string;
  name: string;
  spec: ParamSpec;
  value: ScenarioParam | undefined;
  /** What the step's type is called, for naming the control. */
  typeLabel: string;
  at: StepRef;
  scenario: Scenario;
  units: UnitDatasetEntry[];
  unitsLoading: boolean;
  /** What the validator has found wrong with the mission, so a reference this
   *  parameter names that does not resolve can say so right here rather than
   *  leaving that to the drawer alone (issue #2287). */
  issues: MissionIssue[];
  picking: PointTarget | null;
  onPick: (target: PointTarget | null) => void;
  onChange: (value: ScenarioParam | undefined) => void;
}) {
  const { t } = useLingui();
  const friendly = spec.label ?? name;
  const label = paramAccessibleName(typeLabel, name, friendly);
  // An optional parameter that is set can be put back to whatever the runtime
  // does by default, which is what leaving it out means.
  const clearable = spec.optional === true && value !== undefined;
  const problem = paramProblem(issues, at, name);
  const describedBy = useId();

  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-start gap-2">
        <span className="w-20 shrink-0 pt-1 text-right text-[11px] text-muted-foreground">
          {friendly}
        </span>
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <ParamControl
            key={fieldKey}
            label={label}
            name={name}
            spec={spec}
            value={value}
            at={at}
            scenario={scenario}
            units={units}
            unitsLoading={unitsLoading}
            ariaInvalid={problem !== null}
            describedBy={describedBy}
            picking={picking}
            onPick={onPick}
            onChange={onChange}
          />
        </div>
        <Button
          size="sm"
          variant="ghost"
          className={`size-7 shrink-0 p-0 ${clearable ? "" : "invisible"}`}
          aria-label={t`Clear ${label}`}
          disabled={!clearable}
          onClick={() => onChange(undefined)}
        >
          <X className="size-3.5" />
        </Button>
      </div>
      <FieldProblem id={describedBy} problem={problem} />
    </div>
  );
}

function ParamControl({
  label,
  name,
  spec,
  value,
  at,
  scenario,
  units,
  unitsLoading,
  ariaInvalid,
  describedBy,
  picking,
  onPick,
  onChange,
}: {
  label: string;
  name: string;
  spec: ParamSpec;
  value: ScenarioParam | undefined;
  at: StepRef;
  scenario: Scenario;
  units: UnitDatasetEntry[];
  unitsLoading: boolean;
  /** Whether the validator has flagged this parameter, for the registry
   *  pickers below that can carry `aria-invalid` (issue #2287). */
  ariaInvalid: boolean;
  /** The id of this field's message paragraph, `FieldProblem`'s. */
  describedBy: string;
  picking: PointTarget | null;
  onPick: (target: PointTarget | null) => void;
  onChange: (value: ScenarioParam | undefined) => void;
}) {
  const { t } = useLingui();
  const friendly = spec.label ?? name;
  const options = registryOptions(scenario, spec.kind);
  if (options) {
    if (spec.kind === "teamId") {
      return (
        <TeamSelect
          participants={scenario.setup.participants}
          value={asString(value)}
          onValueChange={onChange}
          className="w-full"
          ariaLabel={label}
          ariaInvalid={ariaInvalid}
          describedBy={describedBy}
        />
      );
    }
    return (
      <OptionSelect
        size="sm"
        value={asString(value)}
        onValueChange={onChange}
        options={options}
        disabled={options.length === 0}
        placeholder={
          options.length === 0 ? t`Nothing to pick yet` : t`Pick a ${friendly}`
        }
        ariaLabel={label}
        ariaInvalid={ariaInvalid}
        describedBy={describedBy}
      />
    );
  }

  switch (spec.kind) {
    case "number":
      return (
        <NumberField
          label={label}
          value={asNumber(value)}
          optional={spec.optional === true}
          placeholder={emptyPlaceholder(spec.optional === true, spec.default)}
          onChange={onChange}
        />
      );
    case "amount":
      return (
        <AmountField
          label={label}
          value={value}
          optional={spec.optional === true}
          vars={Object.keys(scenario.vars).sort()}
          ariaInvalid={ariaInvalid}
          describedBy={describedBy}
          onChange={onChange}
        />
      );
    case "boolean":
      return (
        <Switch
          aria-label={label}
          checked={value === true}
          onCheckedChange={(on) => onChange(on)}
        />
      );
    case "enum":
      return (
        <OptionSelect
          size="sm"
          value={asString(value)}
          onValueChange={onChange}
          options={(spec.values ?? []).map((v) => ({ value: v, label: v }))}
          placeholder={
            spec.optional
              ? emptyPlaceholder(true, spec.default)
              : t`Pick a ${friendly}`
          }
          ariaLabel={label}
        />
      );
    case "point":
      return (
        <PointField
          label={label}
          point={asPoint(value)}
          asking={isAsking(picking, { ref: at, param: name })}
          ariaInvalid={ariaInvalid}
          describedBy={describedBy}
          onAsk={(on) => onPick(on ? { ref: at, param: name } : null)}
        />
      );
    case "strings":
      return (
        <StringsField
          label={label}
          values={asStrings(value)}
          units={isUnitDefParam(name) ? units : null}
          unitsLoading={unitsLoading}
          onChange={onChange}
        />
      );
    case "orders":
      return (
        <OrdersField
          label={label}
          name={name}
          at={at}
          scenario={scenario}
          orders={value}
          picking={picking}
          onPick={onPick}
          onChange={onChange}
        />
      );
    default:
      // A plain string. A unit type is picked from the game, because the engine
      // needs the internal name and nobody remembers "armestor".
      return isUnitDefParam(name) ? (
        <UnitPickerButton
          units={units}
          value={asString(value)}
          loading={unitsLoading}
          size="sm"
          onValueChange={onChange}
        />
      ) : (
        <TextField
          label={label}
          value={asString(value)}
          optional={spec.optional === true}
          onChange={onChange}
        />
      );
  }
}

/** A number, held while it is being typed and written when the box is left,
 *  because every change to the document is saved. An empty box clears an
 *  optional parameter and goes back to what it was for a required one. */
function NumberField({
  label,
  value,
  optional,
  placeholder,
  onChange,
}: {
  label: string;
  value: number | undefined;
  optional: boolean;
  placeholder: string;
  onChange: (value: ScenarioParam | undefined) => void;
}) {
  const stored = value === undefined ? "" : String(value);
  const [text, setText] = useFieldText(stored);

  const commit = () => {
    const trimmed = text.trim();
    if (trimmed === "") {
      if (optional) return onChange(undefined);
      return setText(stored);
    }
    const next = Number(trimmed);
    if (!Number.isFinite(next)) {
      return setText(stored);
    }
    setText(String(next));
    if (next !== value) onChange(next);
  };

  return (
    <Input
      aria-label={label}
      type="number"
      value={text}
      placeholder={placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      className="h-7 w-28 text-xs"
    />
  );
}

/** What an amount is picked as. The stored value says which without a flag,
 *  but the control needs a name for each side of the choice. */
const AMOUNT_SIDES: { value: string; label: MessageDescriptor }[] = [
  { value: "number", label: msg`a number` },
  { value: "var", label: msg`a variable` },
];

/**
 * A number, or the variable to read one out of (issue #808).
 *
 * Two controls rather than one list of numbers and names, because a var called
 * `5` and the number 5 are different things and a single box could not tell an
 * author which they had picked. Switching to a variable with none declared is
 * offered and refused rather than hidden, so the choice says what the format
 * allows.
 */
function AmountField({
  label,
  value,
  optional,
  vars,
  ariaInvalid,
  describedBy,
  onChange,
}: {
  label: string;
  value: ScenarioParam | undefined;
  optional: boolean;
  /** The scenario's variable names, in the order the picker lists them. */
  vars: string[];
  ariaInvalid: boolean;
  describedBy: string;
  onChange: (value: ScenarioParam | undefined) => void;
}) {
  const { t, i18n } = useLingui();
  const named = amountVar(value);

  return (
    <>
      <OptionSelect
        size="sm"
        className="w-28 shrink-0"
        value={named === null ? "number" : "var"}
        options={AMOUNT_SIDES.map((side) => ({
          ...side,
          label: i18n._(side.label),
          disabled: side.value === "var" && vars.length === 0,
          trailing:
            side.value === "var" && vars.length === 0
              ? t`Needs a variable`
              : undefined,
        }))}
        onValueChange={(side) => {
          if (side === "var") {
            if (vars[0]) onChange({ var: vars[0] });
          } else {
            onChange(asNumber(value) ?? 0);
          }
        }}
        ariaLabel={t`${label}, number or variable`}
        ariaInvalid={ariaInvalid}
        describedBy={describedBy}
      />
      {named === null ? (
        <NumberField
          label={label}
          value={asNumber(value)}
          optional={optional}
          placeholder={emptyPlaceholder(optional)}
          onChange={onChange}
        />
      ) : (
        <OptionSelect
          size="sm"
          value={named}
          options={vars.map((name) => ({ value: name, label: name }))}
          onValueChange={(name) => onChange({ var: name })}
          placeholder={t`Pick a variable for ${label}`}
          ariaLabel={label}
          ariaInvalid={ariaInvalid}
          describedBy={describedBy}
        />
      )}
    </>
  );
}

/** A string, committed the same way a number is. A required one never goes back
 *  empty, because an empty required parameter is a document that will not
 *  load. */
function TextField({
  label,
  value,
  optional,
  onChange,
}: {
  label: string;
  value: string;
  optional: boolean;
  onChange: (value: ScenarioParam | undefined) => void;
}) {
  const { t } = useLingui();
  const [text, setText] = useFieldText(value);

  const commit = () => {
    const trimmed = text.trim();
    if (trimmed === "") {
      if (optional) return onChange(undefined);
      return setText(value);
    }
    setText(trimmed);
    if (trimmed !== value) onChange(trimmed);
  };

  return (
    <Input
      aria-label={label}
      value={text}
      placeholder={optional ? t`optional` : ""}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      className="h-7 text-xs"
    />
  );
}

/** A list of strings. Unit types are picked from the game, anything else is
 *  typed and added with Enter. */
function StringsField({
  label,
  values,
  units,
  unitsLoading,
  onChange,
}: {
  label: string;
  values: string[];
  /** The game's units when the list holds unit types, null when it does not. */
  units: UnitDatasetEntry[] | null;
  unitsLoading: boolean;
  onChange: (value: ScenarioParam) => void;
}) {
  const { t } = useLingui();
  const [typed, setTyped] = useState("");

  const add = (item: string) => {
    const next = item.trim();
    if (next && !values.includes(next)) onChange([...values, next]);
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      {values.length > 0 && (
        <ul className="flex flex-wrap gap-1">
          {values.map((item) => (
            <li
              key={item}
              className="flex items-center gap-1 rounded border border-border/60 bg-card px-1.5 py-0.5 font-mono text-[11px]"
            >
              {item}
              <button
                type="button"
                aria-label={t`Remove ${item}`}
                className="text-muted-foreground hover:text-destructive"
                onClick={() => onChange(values.filter((v) => v !== item))}
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {units ? (
        <UnitPickerButton
          units={units}
          value=""
          loading={unitsLoading}
          placeholder={t`Add a unit type`}
          size="sm"
          onValueChange={add}
        />
      ) : (
        <Input
          aria-label={label}
          value={typed}
          placeholder={t`Type and press Enter`}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            add(typed);
            setTyped("");
          }}
          className="h-7 text-xs"
        />
      )}
    </div>
  );
}

/** A point on the map, which is clicked rather than typed. The button arms the
 *  map through the same bar a patrol path is drawn with.
 *
 *  Not a single input, so the accessible name built for it (issue #2299) names
 *  the pair of button and coordinates rather than either alone: a `role="group"`
 *  wrapper, the same way `ButtonGroup` names a cluster of buttons, rather than a
 *  `<fieldset>` since neither child is a form control that needs one. */
function PointField({
  label,
  point,
  asking,
  ariaInvalid,
  describedBy,
  onAsk,
}: {
  label: string;
  point: Point | null;
  asking: boolean;
  /** Whether the validator has flagged this point, for example off the map
   *  (issue #2343). Every other parameter kind already carries this through
   *  to its own control. This was the one left silent to a screen reader,
   *  though `FieldProblem`'s message was already on screen next to it. */
  ariaInvalid?: boolean;
  /** The id of this field's message paragraph, `FieldProblem`'s. */
  describedBy?: string;
  onAsk: (on: boolean) => void;
}) {
  const { t } = useLingui();
  return (
    // biome-ignore lint/a11y/useSemanticElements: a button and its readout are a role=group cluster, not a form <fieldset>
    <div
      role="group"
      aria-label={label}
      aria-invalid={ariaInvalid}
      aria-describedby={describedBy}
      className="flex min-w-0 flex-1 items-center gap-1.5"
    >
      <Button
        size="sm"
        variant={asking ? "default" : "outline"}
        className="h-7 gap-1.5 px-2 text-xs"
        onClick={() => onAsk(!asking)}
      >
        <MapPin className="size-3.5" />
        {asking ? t`Click the map` : t`Pick on the map`}
      </Button>
      <span className="font-mono text-[11px] text-muted-foreground">
        {point ? `${point.x}, ${point.z}` : t`nowhere yet`}
      </span>
    </div>
  );
}

/** The orders a `give_orders` action hands a group, edited with the same row a
 *  group's own orders are.
 *
 *  A list of rows plus an "add" button, not a single input, so the accessible
 *  name built for it (issue #2299) names the whole list via `role="group"`
 *  rather than any one row inside it. */
function OrdersField({
  label,
  name,
  at,
  scenario,
  orders: raw,
  picking,
  onPick,
  onChange,
}: {
  label: string;
  name: string;
  at: StepRef;
  scenario: Scenario;
  orders: ScenarioParam | undefined;
  picking: PointTarget | null;
  onPick: (target: PointTarget | null) => void;
  onChange: (value: ScenarioParam) => void;
}) {
  const orders = paramOrders(raw);
  const targets = targetOptions(scenario);
  const teams = huntableTeams(scenario.setup.participants);

  return (
    // biome-ignore lint/a11y/useSemanticElements: a list of order rows and an "add" button are a role=group cluster, not a form <fieldset>
    <div
      role="group"
      aria-label={label}
      className="flex min-w-0 flex-1 flex-col gap-1.5"
    >
      {orders.length === 0 && (
        <p className="text-[11px] text-muted-foreground">
          <Trans>
            With no orders the group carries on with what it was already doing.
          </Trans>
        </p>
      )}
      {orders.map((order, index) => (
        <OrderRow
          // biome-ignore lint/suspicious/noArrayIndexKey: an order has no id and its place in the list is what names it, in the document and in a point pick alike
          key={`${index}-${order.kind}`}
          order={order}
          targets={targets}
          teams={teams}
          drawing={isAsking(picking, { ref: at, param: name, order: index })}
          onDraw={(on) =>
            onPick(on ? { ref: at, param: name, order: index } : null)
          }
          onChange={(next) =>
            onChange(ordersParam(withOrder(orders, index, next)))
          }
          onRemove={() => {
            if (isAsking(picking, { ref: at, param: name, order: index })) {
              onPick(null);
            }
            onChange(ordersParam(withoutOrder(orders, index)));
          }}
        />
      ))}
      <Button
        size="sm"
        variant="outline"
        className="h-7 w-full gap-1.5 px-2 text-xs"
        onClick={() => onChange(ordersParam([...orders, orderOfKind("move")]))}
      >
        <Plus className="size-3.5" /> <Trans>Add an order</Trans>
      </Button>
    </div>
  );
}
