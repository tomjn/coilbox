import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ArrowDown,
  ArrowUp,
  Clock,
  FileText,
  Plus,
  Trash2,
} from "lucide-react";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import { OptionSelect } from "@/components/OptionSelect";
import { Textarea } from "@/components/ui/textarea";
import { campaignImport } from "../../bindings";
import { type CaptionImport, planCaptionImport } from "../../captionImport";
import { parseCaptions } from "../../captions";
import type { BriefingLine, CastMember } from "../../model";
import { formatScriptTime, parseScriptTime } from "../../scriptTime";

/** A select value cannot be empty, and a cast id can be any word. */
const NO_SPEAKER = "none";
const speakerValue = (id: string) => `cast:${id}`;

/** A line with a new `start`. An `end` that is no longer after it goes. */
function withStart(
  line: BriefingLine,
  start: number | undefined,
): BriefingLine {
  const { start: _start, end, ...rest } = line;
  return {
    ...rest,
    ...(start !== undefined ? { start } : {}),
    ...(end !== undefined && (start === undefined || end > start)
      ? { end }
      : {}),
  };
}

/**
 * A line's start time, shown and typed as `m:ss.t`.
 *
 * What is typed stays in the box until it loses focus. Then it is stored if it
 * reads as a time, and left alone, marked invalid, if it does not. A start that
 * came from a caption file keeps its own precision until the author types in
 * this box: it only shows as `m:ss.t`.
 */
function StartField({
  value,
  label,
  onChange,
}: {
  value: number | undefined;
  label: string;
  onChange: (start: number | undefined) => void;
}) {
  const shown = value === undefined ? "" : formatScriptTime(value);
  const [typed, setTyped] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);

  // A new value, from Use current time or from an import, replaces whatever
  // was left in the box.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `value` is the trigger, not read in the body.
  useEffect(() => {
    setTyped(null);
    setInvalid(false);
  }, [value]);

  const commit = () => {
    if (typed === null) return;
    if (typed === shown) {
      setTyped(null);
      setInvalid(false);
      return;
    }
    const parsed = parseScriptTime(typed);
    if (!parsed.valid) {
      setInvalid(true);
      return;
    }
    setTyped(null);
    setInvalid(false);
    onChange(parsed.seconds);
  };

  return (
    <Input
      value={typed ?? shown}
      aria-label={label}
      aria-invalid={invalid || undefined}
      inputMode="decimal"
      placeholder="0:00.0"
      className="w-24 font-mono"
      onChange={(e) => setTyped(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
    />
  );
}

/**
 * The lines a voiceover or cutscene says, each with a speaker and a start time
 * (issue #6273), and a button that fills the lot from a caption file.
 *
 * A finished change, such as a line added, moved or timed, goes through
 * `onChange`. Text being typed goes through `onEdit` and is written when the
 * box loses focus, through `onCommit`, which is the split the mission editor's
 * objectives use. A line with no text is kept as it is: only its Remove button
 * takes it away.
 */
export function ScriptEditor({
  lines,
  cast,
  onChange,
  onEdit,
  onCommit,
  clock,
  onImport,
}: {
  lines: BriefingLine[];
  /** The campaign's cast, including members an import has just added. */
  cast: CastMember[];
  onChange: (lines: BriefingLine[]) => void;
  onEdit: (lines: BriefingLine[]) => void;
  onCommit: () => void;
  /** Seconds into the editor's preview of the audio or video. Absent with no media. */
  clock?: () => number;
  /** Replace the script with imported lines, and add the speakers they name. */
  onImport: (lines: BriefingLine[], added: CastMember[]) => void;
}) {
  const { t } = useLingui();
  const [pending, setPending] = useState<CaptionImport | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // Where to send the keyboard focus once an arrow press has re-rendered the
  // list, for a press that disables the very button under the focus (issue
  // #2397, as on the campaign page's mission rows).
  const pendingFocus = useRef<HTMLElement | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `lines` is the trigger, not read in the body.
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    target.focus();
  }, [lines]);

  const update = (index: number, line: BriefingLine) =>
    lines.map((l, i) => (i === index ? line : l));

  const move = (
    event: MouseEvent<HTMLButtonElement>,
    index: number,
    dir: -1 | 1,
  ) => {
    const to = index + dir;
    if (to === 0 || to === lines.length - 1) {
      // The other arrow. Remove is beside them, so not just any sibling.
      pendingFocus.current = (
        dir === 1
          ? event.currentTarget.previousElementSibling
          : event.currentTarget.nextElementSibling
      ) as HTMLElement | null;
    }
    const next = lines.slice();
    next.splice(to, 0, ...next.splice(index, 1));
    onChange(next);
  };

  const pick = async () => {
    setMessage(null);
    setPending(null);
    try {
      const picked = await open({
        title: t`Choose a caption file`,
        multiple: false,
        filters: [{ name: t`Captions`, extensions: ["vtt", "srt"] }],
      });
      if (typeof picked !== "string") return;
      let text: string;
      try {
        text = (await campaignImport({ src: picked })).json;
      } catch {
        setMessage(t`Could not read this caption file.`);
        return;
      }
      const cues = parseCaptions(text);
      if (!cues) {
        setMessage(t`No captions found in this file.`);
        return;
      }
      setPending(planCaptionImport(cues, cast));
    } catch {
      setMessage(t`Could not open the file picker.`);
    }
  };

  const confirm = () => {
    if (!pending) return;
    setPending(null);
    onImport(pending.lines, pending.added);
  };

  const count = pending?.lines.length ?? 0;
  const names = pending?.added.map((m) => m.name).join(", ") ?? "";
  const replaced = lines.length;

  return (
    <div className="flex flex-col gap-2">
      {lines.length > 0 && (
        <ol className="flex flex-col gap-2">
          {lines.map((line, i) => {
            const n = i + 1;
            const known = cast.some((c) => c.id === line.speaker);
            return (
              <li
                key={line.id}
                className="flex flex-col gap-1.5 rounded-md border border-border/50 p-2"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="w-44">
                    <OptionSelect
                      size="sm"
                      ariaLabel={t`Speaker of line ${n}`}
                      value={
                        known && line.speaker
                          ? speakerValue(line.speaker)
                          : NO_SPEAKER
                      }
                      onValueChange={(v) => {
                        const speaker = cast.find(
                          (c) => speakerValue(c.id) === v,
                        )?.id;
                        const { speaker: _speaker, ...rest } = line;
                        onChange(
                          update(i, speaker ? { ...rest, speaker } : rest),
                        );
                      }}
                      options={[
                        { value: NO_SPEAKER, label: t`No speaker` },
                        ...cast.map((c) => ({
                          value: speakerValue(c.id),
                          label: c.name.trim() || t`Unnamed`,
                        })),
                      ]}
                    />
                  </div>
                  <StartField
                    value={line.start}
                    label={t`Start time of line ${n}`}
                    onChange={(start) =>
                      onChange(update(i, withStart(line, start)))
                    }
                  />
                  {clock && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1.5"
                      aria-label={t`Use current time for line ${n}`}
                      onClick={() =>
                        onChange(
                          update(
                            i,
                            withStart(line, Math.round(clock() * 10) / 10),
                          ),
                        )
                      }
                    >
                      <Clock className="size-4" />{" "}
                      <Trans>Use current time</Trans>
                    </Button>
                  )}
                  <div className="ml-auto flex items-center">
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={t`Move line ${n} up`}
                      disabled={i === 0}
                      onClick={(e) => move(e, i, -1)}
                    >
                      <ArrowUp className="size-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={t`Move line ${n} down`}
                      disabled={i === lines.length - 1}
                      onClick={(e) => move(e, i, 1)}
                    >
                      <ArrowDown className="size-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={t`Remove line ${n}`}
                      onClick={() => onChange(lines.filter((_, j) => j !== i))}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </div>
                <Textarea
                  value={line.text}
                  rows={1}
                  className="min-h-9"
                  aria-label={t`Text of line ${n}`}
                  onChange={(e) =>
                    onEdit(update(i, { ...line, text: e.target.value }))
                  }
                  onBlur={onCommit}
                />
              </li>
            );
          })}
        </ol>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5"
          onClick={() =>
            onChange([...lines, { id: crypto.randomUUID(), text: "" }])
          }
        >
          <Plus className="size-4" /> <Trans>Add line</Trans>
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5"
          onClick={() => void pick()}
        >
          <FileText className="size-4" /> <Trans>Import captions</Trans>
        </Button>
      </div>

      {message && (
        <p role="alert" className="text-xs text-destructive">
          {message}
        </p>
      )}

      {pending && (
        <fieldset className="flex flex-col gap-2 rounded-md border border-border/50 bg-muted/20 p-3">
          <legend className="sr-only">
            <Trans>Import captions</Trans>
          </legend>
          <p className="text-sm">
            {plural(count, {
              one: "This adds # line.",
              other: "This adds # lines.",
            })}{" "}
            {pending.added.length > 0 && <Trans>New speakers: {names}.</Trans>}{" "}
            {replaced > 0 &&
              plural(replaced, {
                one: "It replaces the # line in the script now.",
                other: "It replaces the # lines in the script now.",
              })}
          </p>
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setPending(null)}
            >
              <Trans>Cancel</Trans>
            </Button>
            <Button size="sm" onClick={confirm}>
              <Trans>Import</Trans>
            </Button>
          </div>
        </fieldset>
      )}
    </div>
  );
}
