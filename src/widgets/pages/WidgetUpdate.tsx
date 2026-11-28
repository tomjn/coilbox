import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Download, FolderOpen, Loader2 } from "lucide-react";
import { useId, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import {
  contentOpenPath,
  type WidgetFileRef,
  type WidgetUpdateOutcome,
} from "@/content/bindings";
import { describeError } from "@/i18n/uiError";
import { formatDateTime } from "@/lib/format";
import { checkWidgetUpdates, type WidgetCheck } from "../widgetCheck";
import { fileKey, fullPath } from "../widgetFiles";
import {
  readSources,
  switchAutoUpdate,
  updateSources,
  updateWidgetFiles,
  type WidgetSource,
} from "../widgetSources";
import { CheckProblem, WidgetUpdateMark } from "./WidgetUpdateMark";

/** What the page remembers of an update, so the player can find the old files. */
export interface UpdatedWidget {
  id: number;
  name: string;
  /** The widget backup folders holding the files as they were. */
  backups: string[];
}

let updates = 0;

/**
 * What a player's widget says about its address: the check (#5548), whether the
 * file has been edited, the button that updates it (#5549), the auto-update
 * switch and when that last updated it (#5550).
 */
export function WidgetUpdate({
  name,
  check,
  record,
  edited,
  files,
  onUpdated,
}: {
  name: string;
  check: WidgetCheck | null;
  record: WidgetSource | undefined;
  /** The file differed from its record when the list was read. */
  edited: boolean;
  /** Every scanned file, which the other copies of this widget are among. */
  files: readonly WidgetFileRef[];
  onUpdated: (updated: UpdatedWidget) => void;
}) {
  return (
    <>
      <WidgetUpdateMark check={check} />
      {edited && (
        <Badge variant="outline">
          <Trans>Edited</Trans>
        </Badge>
      )}
      {check?.state === "update" && record && (
        <UpdateButton
          name={name}
          url={record.url}
          files={files}
          onUpdated={onUpdated}
        />
      )}
      {record && <AutoUpdate name={name} record={record} files={files} />}
    </>
  );
}

function AutoUpdate({
  name,
  record,
  files,
}: {
  name: string;
  record: WidgetSource;
  files: readonly WidgetFileRef[];
}) {
  const { t } = useLingui();
  const id = useId();
  const change = (on: boolean) => {
    updateSources((s) => switchAutoUpdate(s, record, on));
    // Turned on, an update already waiting is applied now. The copies sharing
    // the address are checked with it, as they update together.
    if (!on) return;
    void checkWidgetUpdates(
      files.filter((f) =>
        readSources().some(
          (s) => s.url === record.url && s.root === f.root && s.path === f.path,
        ),
      ),
    );
  };
  const when =
    record.autoUpdatedAt === undefined
      ? null
      : formatDateTime(record.autoUpdatedAt, {
          dateStyle: "medium",
          timeStyle: "short",
        });
  return (
    <>
      <div className="flex min-h-6 items-center gap-1.5">
        <Switch
          id={id}
          checked={record.autoUpdate}
          onCheckedChange={change}
          aria-label={t`Auto-update ${name}`}
        />
        <Label htmlFor={id} className="text-xs text-muted-foreground">
          <Trans>Auto-update</Trans>
        </Label>
      </div>
      {when && (
        <span className="w-full text-xs text-muted-foreground">
          {t`Updated automatically on ${when}`}
        </span>
      )}
    </>
  );
}

type Confirm = Extract<WidgetUpdateOutcome, { kind: "confirm" }>;
type Step =
  | { state: "busy" }
  | {
      state: "stopped";
      outcome: Exclude<WidgetUpdateOutcome, { kind: "updated" }>;
    }
  | { state: "error"; message: string };

/**
 * Pressing it updates every copy of the widget. When a copy has been edited, or
 * the new file starts giving orders, nothing is written until the player agrees
 * in the popover.
 */
function UpdateButton({
  name,
  url,
  files,
  onUpdated,
}: {
  name: string;
  url: string;
  files: readonly WidgetFileRef[];
  onUpdated: (updated: UpdatedWidget) => void;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>({ state: "busy" });

  const update = async (accept = { edited: false, orders: false }) => {
    setStep({ state: "busy" });
    try {
      const outcome = await updateWidgetFiles(url, files, accept);
      if (outcome.kind !== "updated") {
        setStep({ state: "stopped", outcome });
        return;
      }
      setOpen(false);
      // The address has gone back to what is recorded, or another press got
      // there first, so the check says what is true now.
      if (outcome.copies.length === 0) {
        await checkWidgetUpdates(files);
        return;
      }
      onUpdated({ id: ++updates, name, backups: outcome.backups });
    } catch (e) {
      setStep({ state: "error", message: describeError(e) });
    }
  };

  const change = (next: boolean) => {
    setOpen(next);
    if (next) void update();
  };

  const cancel = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => setOpen(false)}
    >
      <Trans>Cancel</Trans>
    </Button>
  );

  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-6 px-2 text-xs"
          aria-label={t`Update ${name}`}
        >
          <Download />
          <Trans>Update</Trans>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex max-h-[80vh] w-96 flex-col gap-3 overflow-y-auto break-words text-sm"
      >
        {step.state === "busy" && (
          <p role="status" className="flex items-center gap-2">
            <Loader2 className="size-4 animate-spin" />
            {t`Updating ${name}…`}
          </p>
        )}
        {step.state === "stopped" && step.outcome.kind === "confirm" && (
          <Question
            name={name}
            confirm={step.outcome}
            cancel={cancel}
            onAccept={update}
          />
        )}
        {step.state === "stopped" && step.outcome.kind === "failed" && (
          <p role="alert">
            <CheckProblem problem={step.outcome.problem} />
          </p>
        )}
        {step.state === "error" && (
          <p role="alert" className="text-destructive">
            {step.message}
          </p>
        )}
        {(step.state === "error" ||
          (step.state === "stopped" && step.outcome.kind === "failed")) && (
          <div className="flex justify-end gap-2">
            {cancel}
            <Button type="button" size="sm" onClick={() => void update()}>
              <Trans>Try again</Trans>
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

function Question({
  name,
  confirm: { edited, startsOrders },
  cancel,
  onAccept,
}: {
  name: string;
  confirm: Confirm;
  cancel: React.ReactNode;
  onAccept: (accept: { edited: boolean; orders: boolean }) => void;
}) {
  const { t } = useLingui();
  return (
    <>
      <h3 className="text-sm font-medium">{t`Update ${name}?`}</h3>
      {edited.length > 0 && (
        <>
          <p>
            <Trans>
              These files have been edited. Updating replaces the changes. A
              backup keeps them.
            </Trans>
          </p>
          <ul className="flex flex-col gap-0.5">
            {edited.map((f) => (
              <li
                key={fileKey(f)}
                className="break-all font-mono text-xs text-muted-foreground"
              >
                {fullPath(f)}
              </li>
            ))}
          </ul>
        </>
      )}
      {startsOrders.length > 0 && (
        <p>
          <Trans>
            The new version gives orders to units, which the installed one does
            not.
          </Trans>
        </p>
      )}
      <div className="flex justify-end gap-2">
        {cancel}
        <Button
          type="button"
          variant="destructive"
          size="sm"
          onClick={() =>
            onAccept({
              edited: edited.length > 0,
              orders: startsOrders.length > 0,
            })
          }
        >
          <Trans>Update anyway</Trans>
        </Button>
      </div>
    </>
  );
}

/** What an update did, with where the files as they were can be found. */
export function UpdatedNotice({
  updated: { name, backups },
  onDismiss,
}: {
  updated: UpdatedWidget;
  onDismiss: () => void;
}) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-3 text-sm">
      <p role="status">{t`Updated ${name}.`}</p>
      {backups.map((backup) => (
        <div key={backup} className="flex flex-wrap items-center gap-2">
          <p className="break-all font-mono text-xs text-muted-foreground">
            {backup}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              contentOpenPath({ path: backup }).catch(() => {});
            }}
          >
            <FolderOpen />
            <Trans>Open backup</Trans>
          </Button>
        </div>
      ))}
      <div>
        <Button type="button" variant="outline" size="sm" onClick={onDismiss}>
          <Trans>Dismiss</Trans>
        </Button>
      </div>
    </div>
  );
}
