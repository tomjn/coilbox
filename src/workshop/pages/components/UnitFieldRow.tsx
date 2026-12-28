/**
 * One field of a unit, in whichever of its states it is in (issue #1271).
 *
 * Inherited draws the game's own value greyed, because it is a fact about the
 * game rather than a decision the user has made. Overridden draws the user's
 * value in the foreground colour with the inherited one still on screen
 * underneath, since a number means nothing without the number it replaced. Reset
 * is the button that appears alongside, and it removes the override rather than
 * writing the old value back over it.
 *
 * Which control a field gets is decided from the value in front of us first and
 * the engine's declared type second. A game may write a string where the engine
 * reads a number, and the control has to fit what is actually there. Anything
 * that is not a scalar or a list of numbers draws as a raw key and value row,
 * which is also what a key only the game declares gets when its value is a table.
 *
 * A table has no control at all, so it is shown as the Lua the game wrote,
 * small ones in the row and large ones in a drawer. `LuaTableValue` holds that
 * and the reasoning behind it (issue #2695).
 *
 * A field that names a file in the game's archive draws it under the box, which
 * `AssetPreview` holds and which is where the model, the picture and the way
 * into the unit builder live (issue #2694).
 *
 * A custom parameter also carries a note naming the Lua file that reads it
 * (issue #2661), which for most of them is the only thing on the page that says
 * what the value does.
 *
 * On a game the edit-in-place route can write, a field the patcher cannot
 * change in the unit's own file is read only, with the reason and the file's
 * Lua a click away, and an offer to send that one change through the mutator
 * route instead (issue #2633). `InPlaceNote` below draws that.
 *
 * A field the game's own post files change as it loads says so, with what
 * they do to the game's own value (issue #3057). The game runs them over a
 * value typed here too, so the number typed is not always the number the game
 * loads. `PostProcessedNote` below draws that.
 */
import { t as coreT, select } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn, Input } from "@picoframe/frame";
import {
  FileCog,
  FileLock2,
  FolderOpen,
  Link2,
  Link2Off,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { OptionSelect } from "@/components/OptionSelect";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { BuilderFieldMark } from "@/lego/builderFields";
// The "?" tooltip mapconv already built for its own labelled fields. Shared
// rather than copied: it is a generic control that happens to live in that
// plugin's folder.
import { formatList } from "@/lib/format";
import { luaLiteral } from "@/lib/lua";
import { HelpTip } from "@/mapconv/pages/components/Help";
import {
  type AssetBrowsing,
  assetFieldOf,
  assetState,
} from "../../assetFields";
import type { PostNote } from "../../beforePost";
import type { CheckMarker } from "../../checkMarkers";
import type { ConsumerNote } from "../../customParamConsumers";
import type { FieldCheck, LuaExcerpt } from "../../inPlace";
import type { FieldRow } from "../../unitSections";
import { AssetPicker } from "./AssetPicker";
import { AssetPreview } from "./AssetPreview";
import { LuaTableValue } from "./LuaTableValue";

/** What the unit builder does with a field of a unit built in it (issue #4242),
 *  and the project to open in the builder. */
export interface BuilderMark {
  kind: BuilderFieldMark;
  projectId: string;
  projectName: string;
}

/** The short label for a field the builder writes, linked to the unit there. */
function BuilderFieldNote({ mark }: { mark: BuilderMark }) {
  const { t } = useLingui();
  const projectName = mark.projectName;
  const label =
    mark.kind === "set" ? t`Set by the unit builder` : t`Kept by hand`;
  const ariaLabel =
    mark.kind === "set"
      ? t`Set by the unit builder. Open ${projectName} in the unit builder.`
      : t`Kept by hand. Open ${projectName} in the unit builder.`;
  const detail =
    mark.kind === "set"
      ? t`${projectName} writes this field on each export. Writing a change to it into the game stops the builder updating it.`
      : t`The file differs from what the last export wrote, so the builder will not change this field again.`;
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Link
            to={`/lego/${mark.projectId}`}
            aria-label={ariaLabel}
            className="shrink-0 rounded-full bg-muted px-1.5 text-[10px] font-medium text-muted-foreground hover:text-foreground"
          >
            {label}
          </Link>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs text-left leading-snug">
          {detail}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** Which editor a value gets, or none. */
export type ControlKind = "boolean" | "number" | "numberList" | "text" | "raw";

export function controlKind(row: FieldRow): ControlKind {
  const value = row.value;
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "number") return "number";
  if (typeof value === "string") return "text";
  if (Array.isArray(value) && value.every((v) => typeof v === "number"))
    return "numberList";
  // Nothing to look at, so fall back to what the engine says it will read.
  if (value === undefined || value === null) {
    if (row.field.type === "boolean") return "boolean";
    if (row.field.type === "number" || row.field.type === "integer")
      return "number";
    if (row.field.type === "string") return "text";
    if (row.field.type === "float3" || row.field.type === "float4")
      return "numberList";
  }
  return "raw";
}

/** How a value reads in a text box. */
function toDraft(value: unknown, kind: ControlKind): string {
  if (value === undefined || value === null) return "";
  if (kind === "numberList" && Array.isArray(value)) return value.join(", ");
  return String(value);
}

/** Whether a value is a table, which is the case the row has no control for
 *  and shows as Lua instead (issue #2695). */
const isTable = (
  value: unknown,
): value is Record<string, unknown> | unknown[] =>
  typeof value === "object" && value !== null;

/**
 * How a value reads when it is only being shown, never edited, on one line.
 *
 * Lua rather than JSON, for the reason `LuaTableValue` gives, but flattened:
 * this is the one-line summary under an overridden row, where a table's own
 * line breaks would push the rows below it off the screen.
 */
export function display(value: unknown): string {
  if (value === undefined) return coreT`not set`;
  if (typeof value === "string") return value;
  return luaLiteral(value).replace(/\s*\n\s*/g, " ");
}

/**
 * A text box that only reports an edit once it settles, on blur or on Enter.
 *
 * Committing every keystroke would write an override for "5" and then "50" on
 * the way to "500", and half of those are values the user never meant. A number
 * box also has to tolerate a half-typed "-" or "1." that parses to nothing yet.
 * `SetupPanel` holds its noisy controls the same way.
 */
function SettlingInput({
  value,
  kind,
  muted,
  disabled,
  ariaLabel,
  onCommit,
}: {
  value: unknown;
  kind: ControlKind;
  muted: boolean;
  disabled: boolean;
  ariaLabel: string;
  onCommit: (parsed: unknown) => void;
}) {
  const settled = toDraft(value, kind);
  const [draft, setDraft] = useState(settled);
  // Follows the value when it changes from outside, which is what a reset is.
  useEffect(() => setDraft(settled), [settled]);

  const commit = () => {
    if (draft === settled) return;
    if (kind === "text") {
      onCommit(draft);
      return;
    }
    if (kind === "number") {
      const parsed = Number(draft.trim());
      if (draft.trim() === "" || Number.isNaN(parsed)) {
        setDraft(settled);
        return;
      }
      onCommit(parsed);
      return;
    }
    const parts = draft
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (parts.length === 0 || parts.some(Number.isNaN)) {
      setDraft(settled);
      return;
    }
    onCommit(parts);
  };

  return (
    <Input
      value={draft}
      aria-label={ariaLabel}
      disabled={disabled}
      inputMode={kind === "number" ? "decimal" : undefined}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
        if (e.key === "Escape") setDraft(settled);
      }}
      className={cn("h-8 font-mono text-xs", muted && "text-muted-foreground")}
    />
  );
}

/**
 * A field whose value has to name something the game declares, so it is picked
 * (issue #2651).
 *
 * A value already in the box that is not on the list is offered anyway, at the
 * top and said to be unknown. It is either a name this game spells in a file
 * nothing here read, or a name carried in from a game that did have it, and
 * dropping it out of the list would replace the user's value with an empty box
 * the moment they opened the page.
 */
export interface FieldChoices {
  options: { value: string; label: string; description?: string }[];
  placeholder: string;
  /** What to say about a value the list does not contain. */
  unknownLabel: (value: string) => string;
}

/** What the edit-in-place route makes of one field (issue #2633). */
export interface InPlaceField {
  /** The dry run's answer. `refusal` is null when the field can be written. */
  check: FieldCheck;
  /** Whether the user sent this field's change through the mutator route. */
  routed: boolean;
  onRoute: (routed: boolean) => void;
}

/** The unit file's Lua around a refusal, with the lines it is about marked. */
function Excerpt({
  excerpt,
  from,
  to,
}: {
  excerpt: LuaExcerpt;
  from: number;
  to: number;
}) {
  return (
    <pre className="max-h-64 overflow-auto rounded bg-muted py-1.5 font-mono text-[11px] leading-snug">
      {excerpt.lines.map((line, i) => {
        const number = excerpt.firstLine + i;
        const marked = number >= from && number <= to;
        return (
          <div
            key={number}
            data-marked={marked || undefined}
            className={cn(
              "flex gap-2 px-1.5",
              marked && "bg-amber-500/15 text-foreground",
            )}
          >
            <span className="w-7 shrink-0 select-none text-right text-muted-foreground">
              {number}
            </span>
            <span className="whitespace-pre">{line}</span>
          </div>
        );
      })}
    </pre>
  );
}

/**
 * Why a field is read only for the edit-in-place route, and the way round it
 * (issue #2633). The reason and the Lua sit in a popover rather than the row,
 * because a unit whose table two units share has every row refused, and forty
 * excerpts inline would bury the values.
 */
function InPlaceNote({
  label,
  field,
  overridden,
}: {
  label: string;
  field: InPlaceField;
  overridden: boolean;
}) {
  const { t } = useLingui();
  const refusal = field.check.refusal;
  const refusalFile = refusal?.file;
  const refusalLine = refusal?.location?.start.line;
  const where = refusalFile
    ? refusalLine !== undefined
      ? t`${refusalFile}, line ${refusalLine}`
      : refusalFile
    : null;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-muted-foreground">
      <FileLock2 className="size-3 shrink-0" />
      <span>
        {field.routed
          ? t`Goes through the mutator route. Writing in place skips this field.`
          : overridden
            ? t`Read only for edit in place. This change stops an in-place write.`
            : t`Read only for edit in place.`}
      </span>
      {refusal && (
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="underline underline-offset-2 hover:text-foreground focus-visible:text-foreground"
              aria-label={t`Why ${label} cannot be written in place`}
            >
              <Trans>Why?</Trans>
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="flex w-[32rem] flex-col gap-2"
          >
            <h3 className="text-sm font-medium">
              <Trans>
                Coilbox cannot write {label} into the game's own file
              </Trans>
            </h3>
            <p className="text-xs">{refusal.message}</p>
            {where && (
              <p className="font-mono text-[11px] text-muted-foreground">
                {where}
              </p>
            )}
            {field.check.excerpt && refusal.location && (
              <Excerpt
                excerpt={field.check.excerpt}
                from={refusal.location.start.line}
                to={refusal.location.end.line}
              />
            )}
            <p className="text-xs text-muted-foreground">
              <Trans>
                A mutator overrides the value however the file works it out, so
                this one change can go that way while the rest of the project is
                written in place.
              </Trans>
            </p>
          </PopoverContent>
        </Popover>
      )}
      <Button
        variant="outline"
        size="sm"
        className="h-6 px-2 text-[10px]"
        onClick={() => field.onRoute(!field.routed)}
        aria-label={
          field.routed
            ? t`Stop sending ${label} through the mutator route`
            : t`Send ${label} through the mutator route`
        }
      >
        {field.routed
          ? t`Undo`
          : overridden
            ? t`Send this change to the mutator`
            : t`Change it through the mutator`}
      </Button>
    </span>
  );
}

/**
 * What the game's post files do to this field as it loads (issue #3057).
 *
 * "May" because what they do to a typed value depends on the game's Lua and
 * on the route the project reaches the game by: a mutator that ships its own
 * `gamedata/unitdefs_post.lua` covers the game's (`postHook.ts`), and a copy
 * or a tweak slot does not. The mutator route, edit in place and the tweak
 * slots each load the game the way that route reaches it
 * before a write, and write a value that loads as the typed one where that
 * load proves it (`loadsAs.ts`, issues #3059, #3093 and #3092). A field no
 * load can prove is written as typed, so the note still says "may".
 */
function PostProcessedNote({ post }: { post: PostNote }) {
  const { t } = useLingui();
  const fileValue = post.kind === "changed" ? display(post.file) : "";
  const loadedValue = display(post.loaded);
  const what =
    post.kind === "changed"
      ? t`The game changes this field as it loads. Its files say ${fileValue} and it loads as ${loadedValue}.`
      : post.loaded === undefined
        ? t`The game sets this field as it loads. Its own files leave it unset.`
        : t`The game sets this field as it loads, to ${loadedValue}. Its own files leave it unset.`;
  return (
    <span className="flex items-start gap-1 text-[10px] text-muted-foreground">
      <FileCog className="mt-px size-3 shrink-0" />
      <span>
        {what}{" "}
        <Trans>
          It may change a value typed here too. A mutator archive, an
          edit-in-place write and the tweak slots each get a value the game
          turns into the typed one, where loading the game proves it.
        </Trans>
      </span>
    </span>
  );
}

/**
 * One row. `onChange` is handed the new value and is expected to drop the
 * override when it matches what was inherited, which is what `setOverride`
 * does, so this component never has to decide whether an edit is really an edit.
 */
export function UnitFieldRow({
  row,
  note,
  assets,
  choices,
  warning,
  checkMarker,
  builderMark,
  inheritedLabel: inheritedLabelProp,
  inPlace,
  post,
  relative,
  readOnly: locked = false,
  onChange,
  onReset,
  onToggleRelative,
}: {
  row: FieldRow;
  /** What this field is allowed to name, when the game declares a list of it
   *  (issue #2651). Absent for every field that is free text. */
  choices?: FieldChoices;
  /** Something wrong with the value that only its neighbours reveal, such as a
   *  movement class on a unit that does not move (issue #2651). */
  warning?: string;
  /** What a compatibility check found about this field (issue #3116): the
   *  game no longer has the table this value is written into, or the table
   *  itself but nothing left that reads it. */
  checkMarker?: CheckMarker;
  /** Whether the unit builder keeps this field up to date, on a unit built in
   *  it (issue #4242). Absent for a field the builder does not write. */
  builderMark?: BuilderMark;
  /** The game's archive, for a field that names a file in it (issue #2648).
   *  Absent until the listing lands, and on a page with no game picked. */
  assets?: AssetBrowsing;
  /** What the game's own Lua says about this field, for a custom parameter
   *  (issue #2661). Absent for every other field, and for a custom parameter
   *  whose scan has not come back. */
  note?: ConsumerNote;
  /** What the value under an edit is. The game's, unless the unit is one the
   *  project added, in which case the game never had an opinion about it. */
  inheritedLabel?: string;
  /** What the edit-in-place route makes of this field, on a game it can write
   *  and only when there is something to say: the field cannot be written in
   *  place, or its change was sent through the mutator route (issue #2633). */
  inPlace?: InPlaceField;
  /** What the game's post files do to this field, when they change it (issue
   *  #3057). Said only on a row that can be typed into. */
  post?: PostNote;
  /** The rule this change follows the game by, such as "+15% of 280 = 322",
   *  when it has one (issue #3174). Typing a number over it makes the field
   *  fixed again, and reset takes the rule away with the number. */
  relative?: string;
  /** Shown and not offered, for a field nothing on this page can change, such
   *  as one on a weapon definition several units share (issue #2639). The
   *  reason is said once above the rows rather than on each of them. */
  readOnly?: boolean;
  onChange: (value: unknown) => void;
  onReset: () => void;
  /** Make this change follow the game, or take its rule off and keep its
   *  number fixed (issue #3175). Absent where neither is on offer: a row
   *  that is not a number, or one nothing has changed yet. */
  onToggleRelative?: () => void;
}) {
  const { t } = useLingui();
  const inheritedLabel = inheritedLabelProp ?? t`Game value`;
  const rowLabel = row.label;
  const kind = controlKind(row);
  const overridden = row.state === "overridden";
  const muted = !overridden;
  // Read only until the user sends the change through the mutator route. A
  // reset stays on offer, since taking a change out never stops a write.
  const readOnly =
    locked || (Boolean(inPlace?.check.refusal) && !inPlace?.routed);

  const [picking, setPicking] = useState(false);
  // Only once the archive listing has landed. Without it there is nothing to
  // offer and nothing to check a value against, and a Browse button that opens
  // an empty drawer is worse than no button.
  const asset =
    assets && assets.index.files.length > 0 && kind === "text"
      ? assetFieldOf(row, assets.derived)
      : undefined;
  const pointsAt =
    asset && assets ? assetState(assets.index, asset, row.value) : undefined;
  // The typo this picker exists to catch, said where it was made rather than at
  // the point the game refuses to load the unit. A field with nothing written in
  // it has no path to be wrong about, so it says nothing.
  const archiveLabel = assets?.archiveLabel;
  const missing =
    asset && assets && pointsAt && pointsAt.member === undefined
      ? select(asset.kind.id, {
          model: `${archiveLabel} has no model at this path.`,
          script: `${archiveLabel} has no script at this path.`,
          other: `${archiveLabel} has no picture at this path.`,
        })
      : undefined;

  const input = (
    <SettlingInput
      value={row.value}
      kind={kind}
      muted={muted}
      disabled={readOnly}
      ariaLabel={row.label}
      onCommit={onChange}
    />
  );

  // The one file the field names, once the archive has been found to hold it
  // (issue #2694). Absent for a field with nothing written in it and for one
  // whose path reaches nothing, where the warning below says so instead.
  const preview = asset && assets && pointsAt?.member ? pointsAt.member : "";

  /**
   * Whether the value column holds more than a control's worth of height.
   *
   * Two of them now. A model viewport is 12rem (issue #2694) and a table shown
   * where it stands is up to eight lines of Lua (issue #2695), and against
   * either a centred label sits halfway down the row, a long way from the thing
   * it names. Every other row is one control against a two-line label, which is
   * what the centring is for.
   *
   * A table is counted whichever way it draws, rather than only when it draws
   * inline. Knowing which it is means serialising it, and the row would be
   * doing that for every table field on the page purely to choose an alignment.
   * The other way it draws is a button the same height as an input, so on that
   * one the two alignments are a pixel apart.
   */
  const tall = Boolean(preview) || isTable(row.value);

  const engineDefaults =
    row.field.engine && row.field.engine.defaults.length > 0
      ? formatList(row.field.engine.defaults.map(String), "disjunction")
      : t`a value it works out itself`;
  const current = typeof row.value === "string" ? row.value.trim() : "";
  const options =
    choices && current && !choices.options.some((o) => o.value === current)
      ? [
          {
            value: current,
            label: current,
            description: choices.unknownLabel(current),
          },
          ...choices.options,
        ]
      : (choices?.options ?? []);

  return (
    <div
      // Named for the change ledger's own link back to the field (issue
      // #2653): a row a broken change traces to is something a link can
      // scroll to rather than a path somebody then has to search this list
      // for. The path rather than the label, because it is unique and it is
      // what the ledger already carries.
      id={`field-${row.path}`}
      className={cn(
        "grid grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto] gap-3 rounded-md py-1.5 pl-2 pr-1",
        tall ? "items-start" : "items-center",
        overridden && "bg-primary/5",
      )}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-1.5 text-xs font-medium">
          <span className="truncate" title={row.path}>
            {row.label}
          </span>
          {row.field.help && <HelpTip>{row.field.help}</HelpTip>}
          {overridden && (
            <span
              className="shrink-0 rounded-full bg-primary/15 px-1.5 text-[10px] font-medium text-primary"
              title={t`This value has been changed from the game's default.`}
            >
              <Trans>edited</Trans>
            </span>
          )}
          {builderMark && <BuilderFieldNote mark={builderMark} />}
          {checkMarker && (
            <TooltipProvider delayDuration={150}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={(e) => e.preventDefault()}
                    className={cn(
                      "inline-flex shrink-0 cursor-help",
                      checkMarker.severity === "blocker"
                        ? "text-destructive"
                        : "text-amber-700 dark:text-amber-400",
                    )}
                    aria-label={
                      checkMarker.severity === "blocker"
                        ? t`Blocker`
                        : t`Worth a look`
                    }
                  >
                    <TriangleAlert className="size-3.5" />
                  </button>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs text-left leading-snug">
                  {checkMarker.messages.join(" ")}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}
          {!row.field.known && (
            <span
              className="shrink-0 text-[10px] uppercase tracking-wide text-muted-foreground"
              title={t`The engine does not declare this key. Only this game's own Lua reads it.`}
            >
              <Trans>game</Trans>
            </span>
          )}
          {/* A label nobody wrote is the engine's key wearing a label's clothes,
              and the reader cannot tell which they are looking at. Saying so is
              worth more than quietly dropping the key, which is the only thing
              they can search the engine for (issue #2679). */}
          {row.field.known && !row.field.described && (
            <span
              className="shrink-0 text-[10px] uppercase tracking-wide text-muted-foreground"
              title={t`Coilbox has no description for this field yet, so this is the engine's own key rather than a label.`}
            >
              <Trans>engine key</Trans>
            </span>
          )}
        </span>
        <span className="truncate font-mono text-[10px] text-muted-foreground">
          {row.path}
          {row.field.unit ? ` · ${row.field.unit}` : ""}
        </span>
      </div>

      {/* data-field-value: what the command palette and a `?field=` link
          focus (issue #3176). The label column's help button and the row's
          own reset button sit outside it, so a plain "first control in the
          row" search no longer lands on either. */}
      <div className="flex min-w-0 flex-col gap-0.5" data-field-value="">
        {kind === "boolean" ? (
          <Switch
            checked={row.value === true}
            aria-label={row.label}
            disabled={readOnly}
            onCheckedChange={(v) => onChange(v)}
          />
        ) : choices && kind === "text" ? (
          <OptionSelect
            size="sm"
            ariaLabel={row.label}
            placeholder={choices.placeholder}
            disabled={readOnly}
            value={current}
            onValueChange={onChange}
            options={options}
          />
        ) : kind === "raw" && isTable(row.value) ? (
          <LuaTableValue value={row.value} label={row.label} path={row.path} />
        ) : kind === "raw" ? (
          <code className="truncate rounded bg-muted px-1.5 py-1 font-mono text-xs text-muted-foreground">
            {display(row.value)}
          </code>
        ) : asset && assets ? (
          <div className="flex items-center gap-1.5">
            {input}
            <Button
              variant="outline"
              size="sm"
              className="h-8 shrink-0 gap-1.5"
              disabled={readOnly}
              onClick={() => setPicking(true)}
              title={select(asset.kind.id, {
                model: `Choose a model from ${archiveLabel}`,
                script: `Choose a script from ${archiveLabel}`,
                other: `Choose a picture from ${archiveLabel}`,
              })}
              aria-label={t`Browse for ${rowLabel}`}
            >
              <FolderOpen className="size-3.5" />
              <Trans>Browse</Trans>
            </Button>
            {picking && (
              <AssetPicker
                open
                onOpenChange={setPicking}
                field={asset}
                label={row.label}
                current={pointsAt?.member}
                index={assets.index}
                archive={assets.archive}
                archiveLabel={assets.archiveLabel}
                enginePath={assets.enginePath}
                dataDir={assets.dataDir}
                onPick={onChange}
              />
            )}
          </div>
        ) : (
          input
        )}
        {/* The file the field names, drawn (issue #2694). */}
        {preview && asset && assets && (
          <AssetPreview
            field={asset}
            member={preview}
            assets={assets}
            label={row.label}
          />
        )}
        {[missing, warning].filter(Boolean).map((text) => (
          <span
            key={text}
            className="flex items-center gap-1 text-[10px] text-amber-600 dark:text-amber-500"
          >
            <TriangleAlert className="size-3 shrink-0" />
            {text}
          </span>
        ))}
        {inPlace && (
          <InPlaceNote
            label={row.label}
            field={inPlace}
            overridden={overridden}
          />
        )}
        {post && !readOnly && kind !== "raw" && (
          <PostProcessedNote post={post} />
        )}
        {note && (
          <span className="flex flex-wrap items-baseline gap-x-1.5 text-[10px] text-muted-foreground">
            {note.text}
            {note.files.map((file) => (
              <code key={file} className="break-all font-mono">
                {file}
              </code>
            ))}
          </span>
        )}
        {overridden && (
          <span className="truncate text-[10px] text-muted-foreground">
            {row.present ? inheritedLabel : t`Engine default`}:{" "}
            {display(row.inherited)}
          </span>
        )}
        {relative && (
          <span
            className="truncate text-[10px] text-muted-foreground"
            title={t`Worked out again from the game's value whenever the game changes. Typing a number here makes it fixed.`}
          >
            <Trans>Follows the game: {relative}</Trans>
          </span>
        )}
        {!overridden && !row.present && (
          <span className="truncate text-[10px] text-muted-foreground">
            <Trans>Not set by this game.</Trans>{" "}
            {row.field.engine && row.field.default === undefined
              ? t`The engine uses ${engineDefaults}.`
              : t`Showing the engine's default.`}
          </span>
        )}
      </div>

      {overridden || relative ? (
        <div className="flex items-center gap-1">
          {onToggleRelative &&
            (relative ? (
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                onClick={onToggleRelative}
                title={t`Make ${rowLabel} a fixed number`}
                aria-label={t`Make ${rowLabel} a fixed number`}
              >
                <Link2Off className="size-3.5" />
              </Button>
            ) : (
              typeof row.value === "number" &&
              typeof row.inherited === "number" && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  onClick={onToggleRelative}
                  title={t`Make ${rowLabel} follow the game`}
                  aria-label={t`Make ${rowLabel} follow the game`}
                >
                  <Link2 className="size-3.5" />
                </Button>
              )
            ))}
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={onReset}
            title={t`Reset ${rowLabel} to the inherited value`}
            aria-label={t`Reset ${rowLabel} to the inherited value`}
          >
            <RotateCcw className="size-3.5" />
          </Button>
        </div>
      ) : (
        <span className="size-7" />
      )}
    </div>
  );
}
