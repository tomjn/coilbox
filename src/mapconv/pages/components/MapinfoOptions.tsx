import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { Plus, RotateCcw, X } from "lucide-react";
import { CheckField, Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { useHubAccount } from "@/hub/account";
import { useHubUrl } from "@/hub/config";
import { rgbToHex } from "../../../play/participants";
import type { MapinfoRead } from "../../bindings";
import {
  COLOUR_DEFAULTS,
  type ColourKey,
  emptyTerrainRow,
  type MapinfoDraft,
  NUMBER_DEFAULTS,
  SUN_DIR_DEFAULT,
  type TerrainRow,
} from "../../mapinfoForm";
import { hasNoFog } from "../../noFog";

/** A colour that is the default until the user picks one, with a way back. */
export function ColourField({
  label,
  value,
  fallback,
  onChange,
  disabled,
  resettable = true,
  canReset = value !== "",
  hint,
}: {
  resettable?: boolean;
  /** For a stored value the swatch cannot show, which `value` leaves empty. */
  canReset?: boolean;
  hint?: string;
  label: string;
  value: string;
  fallback: string;
  onChange: (hex: string) => void;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  return (
    <div className="flex items-end gap-1">
      <Field label={label} hint={hint} className="min-w-0 flex-1">
        <input
          type="color"
          className={`h-8 w-full rounded border border-input ${value === "" ? "opacity-50" : ""}`}
          value={value || fallback}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
        />
      </Field>
      {resettable && canReset && (
        <Button
          variant="ghost"
          size="icon"
          // A hint under the swatch makes the row taller, so the button is held
          // level with the swatch rather than the row's bottom.
          className={hint ? "mt-4 self-start" : undefined}
          aria-label={t`Reset ${label}`}
          onClick={() => onChange("")}
          disabled={disabled}
        >
          <RotateCcw size={14} />
        </Button>
      )}
    </div>
  );
}

interface Props {
  value: MapinfoDraft;
  onChange: (next: MapinfoDraft) => void;
  disabled?: boolean;
}

/** A colour field for one of the draft's colours. */
function DraftColour({
  value,
  onChange,
  disabled,
  field,
  label,
}: Props & { field: ColourKey; label: string }) {
  return (
    <ColourField
      label={label}
      value={value[field]}
      fallback={rgbToHex(COLOUR_DEFAULTS[field])}
      onChange={(hex) => onChange({ ...value, [field]: hex })}
      disabled={disabled}
    />
  );
}

type NumberKey =
  | "gravity"
  | "tidalStrength"
  | "maxMetal"
  | "extractorRadius"
  | "minWind"
  | "maxWind"
  | "fogStart"
  | "fogEnd"
  | "cloudDensity"
  | "waterDamage"
  | "groundShadowDensity"
  | "unitShadowDensity";

/** A number field for one of the draft's numbers, with the engine's default as its placeholder. */
function DraftNumber({
  value,
  onChange,
  disabled,
  field,
  label,
  step = "any",
  min,
  max,
  empty = NUMBER_DEFAULTS[field],
}: Props & {
  field: NumberKey;
  label: string;
  step?: string;
  min?: number;
  max?: number;
  /** What the map gets while the field is empty. */
  empty?: number;
}) {
  return (
    <Field label={label}>
      <Input
        type="number"
        step={step}
        min={min}
        max={max}
        value={value[field]}
        onChange={(e) => onChange({ ...value, [field]: e.target.value })}
        disabled={disabled}
        placeholder={String(empty)}
      />
    </Field>
  );
}

type FlagKey = "notDeformable" | "voidWater" | "autoShowMetal";

/** The draft stores "no opinion" as an empty string, which a select item cannot be. */
const MAP_DEFAULT = "default";

/** One of the draft's yes or no switches. */
function DraftFlag({
  value,
  onChange,
  disabled,
  field,
  label,
}: Props & { field: FlagKey; label: string }) {
  return (
    <TriState
      label={label}
      value={value[field]}
      onChange={(next) => onChange({ ...value, [field]: next })}
      disabled={disabled}
    />
  );
}

/** A yes or no the map may leave to the engine's default. */
function TriState({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  return (
    <Field label={label}>
      <OptionSelect
        ariaLabel={label}
        value={value === "" ? MAP_DEFAULT : value}
        onValueChange={(v) => onChange(v === MAP_DEFAULT ? "" : v)}
        disabled={disabled}
        options={[
          { value: MAP_DEFAULT, label: t`Map default` },
          { value: "true", label: t`On` },
          { value: "false", label: t`Off` },
        ]}
      />
    </Field>
  );
}

/*
 * The fields the Compile page writes into `mapinfo.lua`, split across its
 * sections. Fully controlled. An empty field means the page has no opinion, so
 * an existing file keeps its value there and a new file gets the writer's
 * default.
 */

/** Puts the name of the hub account in the Author field. Nothing while signed out. */
function HubAuthor({
  onUse,
  disabled,
}: {
  onUse: (name: string) => void;
  disabled?: boolean;
}) {
  const name = useHubAccount(useHubUrl()).account?.name;
  if (!name) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      className="max-w-full self-start"
      onClick={() => onUse(name)}
      disabled={disabled}
    >
      <span className="truncate">
        <Trans>Use {name}</Trans>
      </span>
    </Button>
  );
}

/** The map's name, description, author and version. */
export function IdentityOptions({
  value,
  onChange,
  outSuffix,
  disabled,
  offerAuthor = false,
}: Props & {
  outSuffix: string;
  /** Offer the name of the hub account while Author is empty. */
  offerAuthor?: boolean;
}) {
  const { t } = useLingui();
  const set = (p: Partial<MapinfoDraft>) => onChange({ ...value, ...p });
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <Field label={t`Name`}>
          <Input
            value={value.name}
            onChange={(e) => set({ name: e.target.value })}
            disabled={disabled}
            placeholder={outSuffix}
          />
        </Field>
        <Field label={t`Short name`}>
          <Input
            value={value.shortname}
            onChange={(e) => set({ shortname: e.target.value })}
            disabled={disabled}
            placeholder={outSuffix}
          />
        </Field>
      </div>
      <Field label={t`Description`}>
        <Input
          value={value.description}
          onChange={(e) => set({ description: e.target.value })}
          disabled={disabled}
        />
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Field label={t`Author`}>
            <Input
              value={value.author}
              onChange={(e) => set({ author: e.target.value })}
              disabled={disabled}
            />
          </Field>
          {offerAuthor && value.author === "" && (
            <HubAuthor
              onUse={(author) => set({ author })}
              disabled={disabled}
            />
          )}
        </div>
        <Field label={t`Version`}>
          <Input
            value={value.version}
            onChange={(e) => set({ version: e.target.value })}
            disabled={disabled}
            placeholder="1.0"
          />
        </Field>
      </div>
    </div>
  );
}

/** The sky, fog, sun and ground lighting. */
export function SkyOptions({
  file = null,
  onNoFog,
  fogUnread = false,
  ...props
}: Props & {
  /** What the map's own file says, for the fields that are empty. */
  file?: MapinfoRead | null;
  /** Without it the fog can only be looked at. */
  onNoFog?: (on: boolean) => void;
  /** Whether that file has yet to be read, so its fog is not known. */
  fogUnread?: boolean;
}) {
  const { value, disabled } = props;
  const { t } = useLingui();
  const noFog = hasNoFog(value, file);
  const set = (p: Partial<MapinfoDraft>) => props.onChange({ ...value, ...p });
  return (
    <div className="space-y-4">
      <CheckField
        label={t`No fog`}
        checked={noFog}
        onChange={(on) => onNoFog?.(on)}
        disabled={disabled || fogUnread || !onNoFog}
      />
      <div className="grid grid-cols-2 gap-4">
        <DraftColour {...props} field="skyColor" label={t`Sky colour`} />
        <DraftColour {...props} field="fogColor" label={t`Fog colour`} />
        <DraftColour {...props} field="sunColor" label={t`Sun colour`} />
        <DraftColour
          {...props}
          field="groundAmbientColor"
          label={t`Ground ambient`}
        />
        <DraftColour
          {...props}
          field="groundDiffuseColor"
          label={t`Ground diffuse`}
        />
      </div>
      <div className="grid grid-cols-3 gap-2">
        {(["X", "Y", "Z"] as const).map((axis, i) => (
          <Field key={axis} label={t`Sun direction ${axis}`}>
            <Input
              type="number"
              step="0.1"
              value={value.sunDir[i]}
              onChange={(e) => {
                const next: MapinfoDraft["sunDir"] = [...value.sunDir];
                next[i] = e.target.value;
                set({ sunDir: next });
              }}
              disabled={disabled}
              placeholder={String(SUN_DIR_DEFAULT[i])}
            />
          </Field>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-4">
        {!noFog && (
          <>
            <DraftNumber
              {...props}
              field="fogStart"
              label={t`Fog start`}
              step="0.05"
            />
            <DraftNumber
              {...props}
              field="fogEnd"
              label={t`Fog end`}
              step="0.05"
            />
          </>
        )}
        <DraftColour {...props} field="cloudColor" label={t`Cloud colour`} />
        <DraftNumber
          {...props}
          field="cloudDensity"
          label={t`Cloud density`}
          step="0.05"
          min={0}
        />
        <DraftColour
          {...props}
          field="groundSpecularColor"
          label={t`Ground specular`}
        />
        <DraftNumber
          {...props}
          field="groundShadowDensity"
          label={t`Ground shadow density`}
          step="0.05"
          min={0}
          max={1}
        />
        <DraftColour
          {...props}
          field="unitAmbientColor"
          label={t`Unit ambient`}
        />
        <DraftColour
          {...props}
          field="unitDiffuseColor"
          label={t`Unit diffuse`}
        />
        <DraftColour
          {...props}
          field="unitSpecularColor"
          label={t`Unit specular`}
        />
        <DraftNumber
          {...props}
          field="unitShadowDensity"
          label={t`Unit shadow density`}
          step="0.05"
          min={0}
          max={1}
        />
      </div>
    </div>
  );
}

/** The water's colours, opacity and damage, and whether it is void. */
export function WaterOptions(props: Props) {
  const { value, disabled } = props;
  const { t } = useLingui();
  return (
    <div className="grid grid-cols-2 gap-4">
      <DraftColour
        {...props}
        field="waterSurfaceColor"
        label={t`Water colour`}
      />
      <Field label={t`Water opacity`}>
        <Input
          type="number"
          step="0.05"
          min={0}
          value={value.waterSurfaceAlpha}
          onChange={(e) =>
            props.onChange({ ...value, waterSurfaceAlpha: e.target.value })
          }
          disabled={disabled}
          placeholder="0.55"
        />
      </Field>
      <DraftColour {...props} field="waterPlaneColor" label={t`Plane colour`} />
      <DraftColour {...props} field="waterBaseColor" label={t`Base colour`} />
      <DraftColour {...props} field="waterMinColor" label={t`Minimum colour`} />
      <div className="col-span-2 grid grid-cols-3 gap-4">
        {(["red", "green", "blue"] as const).map((channel, i) => (
          <Field
            key={channel}
            label={
              channel === "red"
                ? t`Red absorption`
                : channel === "green"
                  ? t`Green absorption`
                  : t`Blue absorption`
            }
          >
            <Input
              type="number"
              step="0.001"
              min={0}
              value={value.waterAbsorb[i]}
              onChange={(e) => {
                const next: MapinfoDraft["waterAbsorb"] = [
                  ...value.waterAbsorb,
                ];
                next[i] = e.target.value;
                props.onChange({ ...value, waterAbsorb: next });
              }}
              disabled={disabled}
              placeholder="0"
            />
          </Field>
        ))}
      </div>
      <DraftNumber
        {...props}
        field="waterDamage"
        label={t`Water damage`}
        min={0}
      />
      <DraftFlag {...props} field="voidWater" label={t`Void water`} />
    </div>
  );
}

/** Wind, gravity, tides and whether the ground can be deformed. */
export function GameplayOptions(props: Props) {
  const { t } = useLingui();
  return (
    <div className="grid grid-cols-2 gap-4">
      <DraftNumber {...props} field="minWind" label={t`Minimum wind`} min={0} />
      <DraftNumber {...props} field="maxWind" label={t`Maximum wind`} min={0} />
      <DraftNumber {...props} field="gravity" label={t`Gravity`} min={0} />
      <DraftNumber
        {...props}
        field="tidalStrength"
        label={t`Tidal strength`}
        min={0}
      />
      <DraftFlag
        {...props}
        field="notDeformable"
        label={t`Terrain is not deformable`}
      />
    </div>
  );
}

/** How much metal a spot gives, how far an extractor reaches, and whether
 *  the metal view opens by itself. */
export function MetalOptions({
  emptyMaxMetal,
  emptyExtractorRadius,
  ...props
}: Props & {
  /** What Maximum metal is while its field is empty. */
  emptyMaxMetal?: number;
  /** The same for Extractor radius. */
  emptyExtractorRadius?: number;
}) {
  const { t } = useLingui();
  return (
    <div className="grid grid-cols-2 gap-4">
      <DraftNumber
        {...props}
        field="maxMetal"
        label={t`Maximum metal`}
        empty={emptyMaxMetal}
        step="0.01"
        min={0}
      />
      <DraftNumber
        {...props}
        field="extractorRadius"
        label={t`Extractor radius`}
        empty={emptyExtractorRadius}
        min={0}
      />
      <DraftFlag
        {...props}
        field="autoShowMetal"
        label={t`Show metal automatically`}
      />
    </div>
  );
}

/** How hard the ground is to dig into, for the Terrain section. */
export function TerrainHardnessField({ value, onChange, disabled }: Props) {
  const { t } = useLingui();
  return (
    <Field label={t`Terrain hardness`}>
      <Input
        type="number"
        step="0.1"
        min={0}
        value={value.terrainHardness}
        onChange={(e) =>
          onChange({ ...value, terrainHardness: e.target.value })
        }
        disabled={disabled}
        placeholder="1"
      />
    </Field>
  );
}

/** One row per team, in elmos. A new row starts at `newAt`, the map's centre,
 *  so it is on the preview at once, ready to drag. */
export function StartPositionOptions({
  value,
  onChange,
  disabled,
  newAt,
}: Props & { newAt?: { x: number; z: number } }) {
  const { t } = useLingui();
  const set = (p: Partial<MapinfoDraft>) => onChange({ ...value, ...p });
  const starts = value.startRows ?? [];
  const setStart = (i: number, p: Partial<{ x: string; z: string }>) =>
    set({
      startRows: starts.map((s, j) => (j === i ? { ...s, ...p } : s)),
    });
  return (
    <div className="space-y-3">
      {starts.map((pos, i) => {
        const team = i + 1;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity beyond their team number
          <div key={i} className="flex items-center gap-2">
            <span className="w-14 shrink-0 text-sm text-muted-foreground">
              <Trans>Team {team}</Trans>
            </span>
            <Input
              type="number"
              aria-label={t`Team ${team} X`}
              placeholder="x"
              value={pos.x}
              onChange={(e) => setStart(i, { x: e.target.value })}
              disabled={disabled}
            />
            <Input
              type="number"
              aria-label={t`Team ${team} Z`}
              placeholder="z"
              value={pos.z}
              onChange={(e) => setStart(i, { z: e.target.value })}
              disabled={disabled}
            />
            <span className="shrink-0 text-xs text-muted-foreground">
              <Trans>elmos</Trans>
            </span>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t`Remove team ${team}`}
              onClick={() =>
                set({
                  startRows: starts.filter((_, j) => j !== i),
                })
              }
              disabled={disabled}
            >
              <X size={14} />
            </Button>
          </div>
        );
      })}
      <Button
        variant="outline"
        size="sm"
        onClick={() =>
          set({
            startRows: [
              ...starts,
              newAt
                ? { x: String(newAt.x), z: String(newAt.z) }
                : { x: "", z: "" },
            ],
          })
        }
        disabled={disabled}
      >
        <Plus /> <Trans>Add start position</Trans>
      </Button>
    </div>
  );
}

/** One row per terrain type, each named by its typemap index. */
export function TerrainTypeOptions({ value, onChange, disabled }: Props) {
  const { t } = useLingui();
  const rows = value.terrainRows ?? [];
  const setRows = (terrainRows: TerrainRow[]) =>
    onChange({ ...value, terrainRows });
  const setRow = (i: number, p: Partial<TerrainRow>) =>
    setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const speed = (
    i: number,
    row: TerrainRow,
    field: "tank" | "kbot" | "hover" | "ship",
    label: string,
  ) => (
    <Field label={label}>
      <Input
        type="number"
        step="0.1"
        min={0}
        value={row[field]}
        onChange={(e) => setRow(i, { [field]: e.target.value })}
        disabled={disabled}
        placeholder={String(NUMBER_DEFAULTS.terrainSpeed)}
      />
    </Field>
  );
  return (
    <div className="space-y-3">
      {rows.map((row, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the index field is editable, so it cannot be the key
        <div key={i} className="space-y-3 rounded border border-input p-3">
          <div className="flex items-end gap-2">
            <Field label={t`Type index`} className="w-28 shrink-0">
              <Input
                type="number"
                step="1"
                min={0}
                max={255}
                placeholder="0-255"
                value={row.index}
                onChange={(e) => setRow(i, { index: e.target.value })}
                disabled={disabled}
              />
            </Field>
            <Field label={t`Name`} className="min-w-0 flex-1">
              <Input
                value={row.name}
                onChange={(e) => setRow(i, { name: e.target.value })}
                disabled={disabled}
                placeholder="Default"
              />
            </Field>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t`Remove terrain type ${row.index}`}
              onClick={() => setRows(rows.filter((_, j) => j !== i))}
              disabled={disabled}
            >
              <X size={14} />
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <Field label={t`Hardness`}>
              <Input
                type="number"
                step="0.1"
                min={0}
                value={row.hardness}
                onChange={(e) => setRow(i, { hardness: e.target.value })}
                disabled={disabled}
                placeholder={String(NUMBER_DEFAULTS.terrainHardness)}
              />
            </Field>
            <TriState
              label={t`Receives tracks`}
              value={row.receiveTracks}
              onChange={(receiveTracks) => setRow(i, { receiveTracks })}
              disabled={disabled}
            />
            {speed(i, row, "tank", t`Tank speed`)}
            {speed(i, row, "kbot", t`Kbot speed`)}
            {speed(i, row, "hover", t`Hover speed`)}
            {speed(i, row, "ship", t`Ship speed`)}
          </div>
        </div>
      ))}
      <Button
        variant="outline"
        size="sm"
        onClick={() => setRows([...rows, { ...emptyTerrainRow }])}
        disabled={disabled}
      >
        <Plus /> <Trans>Add terrain type</Trans>
      </Button>
    </div>
  );
}
