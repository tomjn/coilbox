import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import { GripVertical, Plus, X } from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { errorText } from "@/lib/helpers";
import { GameOptionsPanel } from "@/play/pages/components/GameOptionsPanel";
import {
  MAP_OPTION_TYPES,
  type MapOption,
  type MapOptionsFile,
  type MapOptionType,
  mcReadMapOptions,
} from "../../bindings";
import {
  cleanKey,
  freeKey,
  moved,
  newOption,
  toConfigOptions,
  withOptionAt,
  withoutOption,
  withType,
} from "../../mapOptions";
import { CommitField } from "./CommitField";

/** "none" in the Section list. `=` cannot be in a key, so no section has it. */
const NO_SECTION = "=none";

function useTypeNames(): Record<MapOptionType, string> {
  const { t } = useLingui();
  return {
    bool: t`Yes or no`,
    number: t`Number`,
    list: t`List`,
    string: t`Text`,
    section: t`Section`,
  };
}

function ItemFields({
  option,
  onChange,
}: {
  option: MapOption;
  onChange: (next: MapOption) => void;
}) {
  const { t } = useLingui();
  const { items } = option;
  return (
    <div className="space-y-2">
      {items.map((item, i) => {
        const n = i + 1;
        const set = (patch: Partial<typeof item>) =>
          onChange({
            ...option,
            def:
              patch.key !== undefined && option.def === item.key
                ? patch.key
                : option.def,
            items: items.map((it, j) => (j === i ? { ...it, ...patch } : it)),
          });
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: an item is its place in the list
          <fieldset key={i} className="space-y-1 border-l border-border pl-2">
            <legend className="sr-only">{t`Item ${n}`}</legend>
            <div className="flex items-end gap-1">
              <div className="min-w-0 flex-1">
                <CommitField
                  label={t`Item ${n} key`}
                  inputMode="text"
                  value={item.key}
                  onCommit={(text) => set({ key: cleanKey(text) })}
                  invalid={
                    item.key === "" ||
                    items.findIndex((it) => it.key === item.key) !== i
                  }
                />
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t`Remove item ${n}`}
                disabled={items.length === 1}
                onClick={() =>
                  onChange({
                    ...option,
                    items: items.filter((_, j) => j !== i),
                  })
                }
              >
                <X size={14} />
              </Button>
            </div>
            <CommitField
              label={t`Item ${n} name`}
              inputMode="text"
              value={item.name}
              onCommit={(name) => set({ name })}
            />
            <CommitField
              label={t`Item ${n} description`}
              inputMode="text"
              value={item.desc}
              onCommit={(desc) => set({ desc })}
            />
          </fieldset>
        );
      })}
      <Button
        variant="outline"
        size="sm"
        onClick={() =>
          onChange({
            ...option,
            items: [
              ...items,
              {
                key: freeKey(
                  "item",
                  items.map((i) => i.key),
                ),
                name: "",
                desc: "",
              },
            ],
          })
        }
      >
        <Plus /> <Trans>Add item</Trans>
      </Button>
    </div>
  );
}

function OptionFields({
  option,
  sections,
  duplicate,
  onChange,
}: {
  option: MapOption;
  sections: MapOption[];
  duplicate: boolean;
  onChange: (next: MapOption) => void;
}) {
  const { t } = useLingui();
  const typeNames = useTypeNames();
  const set = (patch: Partial<MapOption>) => onChange({ ...option, ...patch });
  const text = (
    label: string,
    field: "name" | "desc" | "def" | "min" | "max" | "step" | "maxlen",
    numeric?: boolean,
  ) => (
    <CommitField
      label={label}
      inputMode={numeric ? "decimal" : "text"}
      value={option[field]}
      onCommit={(value) => set({ [field]: value })}
    />
  );
  return (
    <div className="space-y-2">
      <CommitField
        label={t({ message: "Key", context: "map option" })}
        inputMode="text"
        value={option.key}
        onCommit={(value) => set({ key: cleanKey(value) })}
        invalid={duplicate || option.key === ""}
      />
      {duplicate && (
        <p className="text-xs text-destructive">
          <Trans>Another option has this key.</Trans>
        </p>
      )}
      {text(t`Name`, "name")}
      {text(t`Description`, "desc")}
      <Field label={t`Type`}>
        <OptionSelect
          ariaLabel={t`Type`}
          value={option.type}
          onValueChange={(type) =>
            onChange(withType(option, type as MapOptionType))
          }
          options={MAP_OPTION_TYPES.map((value) => ({
            value,
            label: typeNames[value],
          }))}
        />
      </Field>
      {option.type === "bool" && (
        <Field label={t`Default`}>
          <OptionSelect
            ariaLabel={t`Default`}
            value={option.def === "1" ? "1" : "0"}
            onValueChange={(def) => set({ def })}
            options={[
              { value: "1", label: t`Yes` },
              { value: "0", label: t`No` },
            ]}
          />
        </Field>
      )}
      {option.type === "number" && (
        <div className="grid grid-cols-2 gap-2">
          {text(t`Default`, "def", true)}
          {text(t`Minimum`, "min", true)}
          {text(t`Maximum`, "max", true)}
          {text(t`Step`, "step", true)}
        </div>
      )}
      {option.type === "string" && (
        <>
          {text(t`Default`, "def")}
          {text(t`Longest length`, "maxlen", true)}
        </>
      )}
      {option.type === "list" && (
        <>
          <ItemFields option={option} onChange={onChange} />
          <Field label={t`Default`}>
            <OptionSelect
              ariaLabel={t`Default`}
              value={option.def}
              onValueChange={(def) => set({ def })}
              options={option.items
                .filter((i) => i.key !== "")
                .map((i) => ({ value: i.key, label: i.name || i.key }))}
            />
          </Field>
        </>
      )}
      {option.type !== "section" && sections.length > 0 && (
        <Field label={t`Shown under`}>
          <OptionSelect
            ariaLabel={t`Shown under`}
            value={option.section || NO_SECTION}
            onValueChange={(v) => set({ section: v === NO_SECTION ? "" : v })}
            options={[
              { value: NO_SECTION, label: t`No section` },
              ...sections.map((s) => ({
                value: s.key,
                label: s.name || s.key,
              })),
            ]}
          />
        </Field>
      )}
    </div>
  );
}

/** The options in order, with a handle on each to drag it somewhere else. */
function OptionList({
  options,
  onChange,
}: {
  options: MapOption[];
  onChange: (next: MapOption[]) => void;
}) {
  const { t } = useLingui();
  const list = useRef<HTMLOListElement>(null);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  // Each row's vertical middle, measured once when the drag starts.
  const middles = useRef<number[]>([]);
  const sections = options.filter((o) => o.type === "section" && o.key !== "");
  const total = options.length;

  const startDrag =
    (from: number) => (e: ReactPointerEvent<HTMLButtonElement>) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      middles.current = Array.from(list.current?.children ?? []).map((row) => {
        const box = row.getBoundingClientRect();
        return (box.top + box.bottom) / 2;
      });
      list.current?.setPointerCapture?.(e.pointerId);
      setDrag({ from, to: from });
      e.currentTarget.focus();
      e.preventDefault();
    };
  const dragMove = (e: ReactPointerEvent) => {
    if (!drag) return;
    // The rows passed, the held one left out, is its place without it.
    const to = middles.current.filter(
      (middle, i) => i !== drag.from && middle < e.clientY,
    ).length;
    if (to !== drag.to) setDrag({ from: drag.from, to });
  };
  const endDrag = () => {
    if (!drag) return;
    setDrag(null);
    if (drag.to !== drag.from) onChange(moved(options, drag.from, drag.to));
  };

  const handleKey =
    (index: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
      if (e.key === "Escape" && drag) {
        e.stopPropagation();
        setDrag(null);
        return;
      }
      const to = {
        ArrowUp: index - 1,
        ArrowDown: index + 1,
        Home: 0,
        End: total - 1,
      }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      if (to < 0 || to >= total || to === index) return;
      onChange(moved(options, index, to));
      // The rows are by place, so the focus follows the option to its new one.
      list.current?.children[to]
        ?.querySelector<HTMLButtonElement>("[data-handle]")
        ?.focus();
    };

  return (
    <ol
      ref={list}
      className="space-y-3"
      onPointerMove={dragMove}
      onPointerUp={endDrag}
      onPointerCancel={() => setDrag(null)}
    >
      {options.map((option, index) => {
        const label = option.name || option.key;
        const position = index + 1;
        const held = drag?.from === index;
        const lands =
          drag && !held && drag.to !== drag.from && drag.to === index;
        return (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: rows stay put while dragged, and a key that followed the option's own would remount the row when it is renamed
            key={index}
            aria-label={label}
            className={cn(
              "space-y-2 rounded-md border border-border/60 p-2",
              held && "bg-accent ring-1 ring-primary/40",
              lands &&
                (drag.to < drag.from
                  ? "border-t-2 border-t-primary"
                  : "border-b-2 border-b-primary"),
            )}
          >
            <div className="flex items-center gap-1">
              <Button
                data-handle
                variant="ghost"
                size="icon"
                className="size-6 cursor-grab touch-none active:cursor-grabbing"
                onPointerDown={startDrag(index)}
                onKeyDown={handleKey(index)}
                aria-label={t`Reorder ${label}, ${position} of ${total}`}
                title={t`Drag to move ${label}, or use the arrow keys. Home sends it to the top and End to the bottom.`}
              >
                <GripVertical className="size-3.5" />
              </Button>
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {label}
              </span>
              <Button
                variant="ghost"
                size="icon"
                className="size-6"
                aria-label={t`Remove ${label}`}
                onClick={() => onChange(withoutOption(options, index))}
              >
                <X size={14} />
              </Button>
            </div>
            <OptionFields
              option={option}
              sections={sections}
              duplicate={options.some(
                (o, i) => i !== index && o.key === option.key,
              )}
              onChange={(next) => onChange(withOptionAt(options, index, next))}
            />
          </li>
        );
      })}
    </ol>
  );
}

function AddOption({ onAdd }: { onAdd: (type: MapOptionType) => void }) {
  const [open, setOpen] = useState(false);
  const typeNames = useTypeNames();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm">
          <Plus /> <Trans>Add option</Trans>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-48 flex-col gap-1 p-1">
        {MAP_OPTION_TYPES.map((type) => (
          <Button
            key={type}
            variant="ghost"
            size="sm"
            className="justify-start"
            onClick={() => {
              setOpen(false);
              onAdd(type);
            }}
          >
            {typeNames[type]}
          </Button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

/**
 * The map's options, and how a host will see them. `options` is the project's
 * list, absent until something is changed, when the list in the map's own
 * `mapoptions.lua` shows. A file coilbox did not write is read only until it is
 * taken over.
 */
export function MapOptionsSection({
  outDir,
  version,
  options,
  onChange,
  onTakeOver,
  disabled,
  error,
}: {
  outDir: string;
  /** Moves when something writes into the map's folder. */
  version: number;
  options: MapOption[] | undefined;
  onChange: (options: MapOption[]) => void;
  /** Rewrites the author's file with `options`. */
  onTakeOver: (options: MapOption[]) => void;
  disabled?: boolean;
  /** Why the last write did not happen. */
  error?: string | null;
}) {
  const { t } = useLingui();
  const [file, setFile] = useState<MapOptionsFile | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});

  // biome-ignore lint/correctness/useExhaustiveDependencies: a write into the folder moves `version`, and the file is read again
  useEffect(() => {
    setReadError(null);
    if (!outDir) {
      setFile(null);
      return;
    }
    let stale = false;
    mcReadMapOptions({ outDir })
      .then((found) => {
        if (!stale) setFile(found.file);
      })
      .catch((e) => {
        if (stale) return;
        setFile(null);
        setReadError(errorText(e));
      });
    return () => {
      stale = true;
    };
  }, [outDir, version]);

  const theirs = file !== null && !file.own;
  const shown = theirs ? file.options : (options ?? file?.options ?? []);
  const preview = toConfigOptions(shown);
  const skipped = file?.skipped.length ?? 0;

  return (
    <div className="space-y-3">
      {(readError ?? error) && (
        <p className="break-words text-sm text-destructive">
          {readError ?? error}
        </p>
      )}
      {theirs && (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            <Trans>
              This map has its own mapoptions.lua, shown read only. Taking it
              over rewrites it, and the comments and code in it are lost.
            </Trans>
          </p>
          {skipped > 0 && (
            <ul className="space-y-1 text-xs text-destructive">
              {file.skipped.map((line) => (
                <li key={line}>{line}</li>
              ))}
              <li>
                {plural(skipped, {
                  one: "Taking it over drops # entry.",
                  other: "Taking it over drops # entries.",
                })}
              </li>
            </ul>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() => onTakeOver(file.options)}
          >
            <Trans>Take over mapoptions.lua</Trans>
          </Button>
        </div>
      )}
      {/* A disabled fieldset turns off every control inside it. A file that did
          not read is left alone too. */}
      <fieldset
        disabled={disabled || theirs || readError !== null}
        className="min-w-0 space-y-3"
      >
        <legend className="sr-only">{t`Map options`}</legend>
        <OptionList options={shown} onChange={onChange} />
        <AddOption
          onAdd={(type) => onChange([...shown, newOption(type, shown)])}
        />
      </fieldset>
      {shown.length > 0 ? (
        <GameOptionsPanel
          title={t`How the lobby shows it`}
          options={preview}
          optionValues={values}
          onOptionChange={(key, value) =>
            setValues((all) => {
              const { [key]: _, ...rest } = all;
              return value === undefined ? rest : { ...rest, [key]: value };
            })
          }
          onOptionValuesChange={setValues}
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          <Trans>This map has no options.</Trans>
        </p>
      )}
    </div>
  );
}
