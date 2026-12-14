import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { Plus, RotateCcw, X } from "lucide-react";
import { Field } from "@/components/Field";
import {
  COLOUR_DEFAULTS,
  type ColourKey,
  type MapinfoDraft,
  rgbToHex,
  SUN_DIR_DEFAULT,
} from "../../mapinfoForm";

/** A colour that is the default until the user picks one, with a way back. */
function ColourField({
  label,
  value,
  fallback,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  fallback: string;
  onChange: (hex: string) => void;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  return (
    <div className="flex items-end gap-1">
      <Field label={label} className="min-w-0 flex-1">
        <input
          type="color"
          className={`h-8 w-full rounded border border-input ${value === "" ? "opacity-50" : ""}`}
          value={value || fallback}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
        />
      </Field>
      {value !== "" && (
        <Button
          variant="ghost"
          size="icon"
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

/*
 * The fields the Compile page writes into `mapinfo.lua`, split across its
 * sections. Fully controlled. An empty field means the page has no opinion, so
 * an existing file keeps its value there and a new file gets the writer's
 * default.
 */

/** The map's name, description and author. */
export function IdentityOptions({
  value,
  onChange,
  outSuffix,
  disabled,
}: Props & { outSuffix: string }) {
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
      <Field label={t`Author`}>
        <Input
          value={value.author}
          onChange={(e) => set({ author: e.target.value })}
          disabled={disabled}
        />
      </Field>
    </div>
  );
}

/** The sky, fog, sun and ground lighting. */
export function SkyOptions(props: Props) {
  const { value, disabled } = props;
  const { t } = useLingui();
  const set = (p: Partial<MapinfoDraft>) => props.onChange({ ...value, ...p });
  return (
    <div className="space-y-4">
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
      <div className="grid grid-cols-3 gap-4">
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
    </div>
  );
}

/** The water's surface colour and opacity. */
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
          max={1}
          value={value.waterSurfaceAlpha}
          onChange={(e) =>
            props.onChange({ ...value, waterSurfaceAlpha: e.target.value })
          }
          disabled={disabled}
          placeholder="0.55"
        />
      </Field>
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

/** One row per team, in elmos. */
export function StartPositionOptions({ value, onChange, disabled }: Props) {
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
        onClick={() => set({ startRows: [...starts, { x: "", z: "" }] })}
        disabled={disabled}
      >
        <Plus /> <Trans>Add start position</Trans>
      </Button>
    </div>
  );
}
