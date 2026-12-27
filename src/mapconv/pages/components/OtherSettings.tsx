import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { AlertTriangle, Plus, X } from "lucide-react";
import { useState } from "react";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { rgbToHex } from "../../../play/participants";
import type { MapinfoSetting } from "../../bindings";
import { hexToRgb } from "../../mapinfoForm";
import {
  addKey,
  emptyRaw,
  isColour,
  OTHER_KEYS,
  type OtherEdit,
  type SettingKind,
  type SettingRow,
  settingId,
  settingRows,
  withEdit,
  withRemoved,
} from "../../mapinfoSettings";
import { ColourField } from "./MapinfoOptions";

/** A colour's parts as `#rrggbb`, or empty while one does not read. */
function hexOf(parts: string[]): string {
  const [r, g, b] = parts.map((p) => (p.trim() === "" ? Number.NaN : +p));
  return [r, g, b].every(Number.isFinite) ? rgbToHex([r, g, b]) : "";
}

function SettingField({
  row,
  onChange,
  disabled,
}: {
  row: SettingRow;
  onChange: (raw: string | string[]) => void;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const { name, kind, raw } = row;
  if (row.computed) {
    return (
      <Field label={name}>
        <Input value={String(raw)} readOnly className="text-muted-foreground" />
      </Field>
    );
  }
  if (Array.isArray(raw)) {
    if (isColour(row)) {
      return (
        <ColourField
          label={name}
          value={hexOf(raw)}
          fallback="#ffffff"
          onChange={(hex) => {
            const rgb = hexToRgb(hex);
            if (rgb) onChange(rgb.map(String));
          }}
          disabled={disabled}
          resettable={false}
        />
      );
    }
    return (
      <fieldset>
        <legend className="mb-1 text-sm font-medium">{name}</legend>
        <div className="flex gap-2">
          {raw.map((part, i) => {
            const n = i + 1;
            return (
              <Input
                // biome-ignore lint/suspicious/noArrayIndexKey: a part is its place in the list
                key={i}
                type="number"
                step="any"
                aria-label={t`${name} part ${n}`}
                value={part}
                onChange={(e) => {
                  const next = [...raw];
                  next[i] = e.target.value;
                  onChange(next);
                }}
                disabled={disabled}
              />
            );
          })}
        </div>
      </fieldset>
    );
  }
  return (
    <Field label={name}>
      {kind === "bool" ? (
        <OptionSelect
          ariaLabel={name}
          value={raw}
          onValueChange={onChange}
          disabled={disabled}
          options={[
            { value: "true", label: t`On` },
            { value: "false", label: t`Off` },
          ]}
        />
      ) : (
        <Input
          type={kind === "number" ? "number" : "text"}
          step="any"
          value={raw}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
        />
      )}
    </Field>
  );
}

/** A searchable list of the engine's keys the map does not set. */
function AddSetting({
  taken,
  onAdd,
  disabled,
}: {
  taken: Set<string>;
  onAdd: (edit: OtherEdit) => void;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" disabled={disabled}>
          <Plus /> <Trans>Add setting</Trans>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <Command>
          <CommandInput placeholder={t`Search settings…`} />
          <CommandList>
            <CommandEmpty>
              <Trans>No setting matches.</Trans>
            </CommandEmpty>
            {OTHER_KEYS.filter((k) => !taken.has(k.key.toLowerCase())).map(
              (k) => (
                <CommandItem
                  key={k.key}
                  value={k.key}
                  onSelect={() => {
                    setOpen(false);
                    const edit = addKey(k.key);
                    if (edit) onAdd(edit);
                  }}
                >
                  {k.key}
                </CommandItem>
              ),
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** A name, a type and a button for a new entry of the `custom` table. */
function AddCustom({
  taken,
  onAdd,
  disabled,
}: {
  taken: Set<string>;
  onAdd: (edit: OtherEdit) => void;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<SettingKind>("text");
  const path = ["custom", name.trim()];
  const ready = name.trim() !== "" && !taken.has(settingId(path));
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        onAdd({ path, kind, raw: emptyRaw(kind) });
        setName("");
      }}
    >
      <Field label={t`New custom name`} className="min-w-24 flex-1">
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={disabled}
        />
      </Field>
      <div className="w-32 shrink-0">
        <OptionSelect
          ariaLabel={t`New custom type`}
          value={kind}
          onValueChange={(v) => setKind(v as SettingKind)}
          disabled={disabled}
          options={[
            { value: "text", label: t`Text` },
            { value: "number", label: t`Number` },
            { value: "bool", label: t`Yes or no` },
            { value: "float3", label: t`3 numbers` },
            { value: "float4", label: t`4 numbers` },
          ]}
        />
      </div>
      <Button type="submit" variant="outline" disabled={disabled || !ready}>
        <Trans>Add</Trans>
      </Button>
    </form>
  );
}

/**
 * Every other setting the map's `mapinfo.lua` has, and a way to add more. The
 * changes are held in `edits` until Write mapinfo.lua.
 */
export function OtherSettings({
  file,
  edits,
  onChange,
  disabled,
}: {
  file: MapinfoSetting[];
  edits: OtherEdit[];
  onChange: (edits: OtherEdit[]) => void;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const rows = settingRows(file, edits);
  // A computed setting stays taken, so it cannot be added over.
  const taken = new Set(rows.map((r) => settingId(r.path)));
  const add = (edit: OtherEdit) => onChange(withEdit(file, edits, edit));
  const list = (of: SettingRow[]) =>
    of.map((row) => {
      const { name } = row;
      return (
        <div key={settingId(row.path)} className="space-y-1">
          <div className="flex items-end gap-1">
            <div className="min-w-0 flex-1">
              <SettingField
                row={row}
                onChange={(raw) => add({ path: row.path, kind: row.kind, raw })}
                disabled={disabled}
              />
            </div>
            {!row.computed && (
              <Button
                variant="ghost"
                size="icon"
                aria-label={t`Remove ${name}`}
                onClick={() => onChange(withRemoved(file, edits, row.path))}
                disabled={disabled}
              >
                <X size={14} />
              </Button>
            )}
          </div>
          {row.warning && (
            <p className="flex gap-1.5 text-xs text-muted-foreground">
              <AlertTriangle size={14} className="shrink-0" />
              {row.warning}
            </p>
          )}
        </div>
      );
    });
  const isCustom = (r: SettingRow) => r.path[0].toLowerCase() === "custom";
  return (
    <div className="space-y-4">
      {list(rows.filter((r) => !isCustom(r)))}
      <AddSetting taken={taken} onAdd={add} disabled={disabled} />
      <h3 className="text-sm font-medium">custom</h3>
      {list(rows.filter(isCustom))}
      <AddCustom taken={taken} onAdd={add} disabled={disabled} />
    </div>
  );
}
