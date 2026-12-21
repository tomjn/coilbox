import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  type CoilboxWidget,
  contentWidgetInstall,
  contentWidgetRemove,
  contentWidgetStatus,
  type WidgetStatus,
} from "@/content/bindings";
import { ErrorBanner } from "@/content/pages/components/states";
import { describeError } from "@/i18n/uiError";

/** What a widget's row hands to its own extra actions. */
export interface CoilboxWidgetState {
  rootPath: string;
  /** Null until the first read of the content root finishes. */
  status: WidgetStatus | null;
  /** An install, update or removal is running. */
  busy: boolean;
  /** Read the content root again, for an action that changes what is there. */
  reread: () => Promise<void>;
}

/** A widget coilbox ships, as the page lists it. */
interface CoilboxWidgetEntry {
  widget: CoilboxWidget;
  name: string;
  description: string;
  /** Buttons only this widget has, shown beside Install and Remove. */
  actions?: (state: CoilboxWidgetState) => ReactNode;
}

/** Every widget coilbox ships. A new one is one more entry, with `actions` for
 *  anything beyond install, update and remove. */
function useEntries(): CoilboxWidgetEntry[] {
  const { t } = useLingui();
  return [
    {
      widget: "blueprints",
      name: t`Blueprints`,
      description: t`Places a blueprint from your library in game and saves one back.`,
    },
    {
      widget: "skeleton",
      name: t`Skeleton`,
      description: t`Draws the bones of the selected units in game.`,
    },
    {
      widget: "xray",
      name: t`X-Ray Unit Silhouettes`,
      description: t`Shows units behind buildings and other tall features as team coloured silhouettes.`,
    },
    {
      widget: "save",
      name: t`Save key`,
      description: t`Makes Ctrl Shift F8 save the game, the key the engine already has for it.`,
    },
  ];
}

/** One widget under one content root: its status, and the three actions. */
function useCoilboxWidget(
  widget: CoilboxWidget,
  rootPath: string,
  refresh: number,
  onChanged: () => void,
  onStatus: (status: WidgetStatus | null) => void,
) {
  const [status, setStatus] = useState<WidgetStatus | null>(null);
  // The section heading counts the widgets with an update waiting.
  useEffect(() => onStatus(status), [onStatus, status]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const read = useCallback(async () => {
    try {
      setStatus(await contentWidgetStatus({ rootPath, widget }));
      setError(null);
    } catch (e) {
      setError(describeError(e));
    }
  }, [rootPath, widget]);

  // Reads again when the page's Rescan runs, so a change made outside coilbox
  // does not leave a stale state on the row.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `refresh` is the trigger, not a value the effect reads
  useEffect(() => {
    void read();
  }, [read, refresh]);

  const act = async (run: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await run();
      await read();
      onChanged();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  return {
    status,
    busy,
    error,
    read,
    install: () => act(() => contentWidgetInstall({ rootPath, widget })),
    remove: () => act(() => contentWidgetRemove({ rootPath, widget })),
  };
}

function CoilboxWidgetRow({
  entry,
  rootPath,
  refresh,
  onChanged,
  onStatus,
}: {
  entry: CoilboxWidgetEntry;
  rootPath: string;
  refresh: number;
  onChanged: () => void;
  onStatus: (widget: CoilboxWidget, status: WidgetStatus | null) => void;
}) {
  const report = useCallback(
    (status: WidgetStatus | null) => onStatus(entry.widget, status),
    [onStatus, entry.widget],
  );
  const { t } = useLingui();
  const { status, busy, error, read, install, remove } = useCoilboxWidget(
    entry.widget,
    rootPath,
    refresh,
    onChanged,
    report,
  );
  // `stale` also lists the shared licence notice, which is not one of the
  // widget's files.
  const staleCount =
    status?.stale.filter((file) => status.files.includes(file)).length ?? 0;
  const fileCount = status?.files.length ?? 0;
  const actionLabel = !status?.installed
    ? t`Install widget`
    : status.current
      ? t`Reinstall widget`
      : t`Update widget`;

  return (
    <li
      className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2"
      aria-label={entry.name}
    >
      <div className="min-w-48 flex-1">
        <p className="font-medium">{entry.name}</p>
        <p className="text-sm text-muted-foreground">{entry.description}</p>
        <p className="text-xs text-muted-foreground">
          {status === null
            ? t`Checking…`
            : !status.installed
              ? t`Not installed`
              : status.current
                ? t`Installed and up to date`
                : staleCount === 0
                  ? t`Installed, and its licence notice is missing or out of date`
                  : t`Installed, and ${staleCount} of ${plural(fileCount, { one: "# file differs", other: "# files differ" })} from what this coilbox ships`}
        </p>
        {error && <ErrorBanner message={error} />}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={busy || status === null}
          onClick={() => void install()}
        >
          {busy ? t`Working…` : actionLabel}
        </Button>
        {status?.installed && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void remove()}
          >
            {t`Remove widget`}
          </Button>
        )}
        {entry.actions?.({ rootPath, status, busy, reread: read })}
      </div>
    </li>
  );
}

/**
 * The widgets coilbox ships, each with its state in one content root and the
 * buttons that install, update and remove it (issue #5180). Nothing installs on
 * its own: a launcher that writes widgets into a player's folders unasked is
 * one people stop trusting.
 */
export function CoilboxWidgets({
  rootPath,
  refresh,
  onChanged,
}: {
  rootPath: string;
  /** Changes when the page rescans, which reads every row again. */
  refresh: number;
  /** Called after an install, update or removal, so the page can list the
   *  files that changed. */
  onChanged: () => void;
}) {
  const { t } = useLingui();
  const entries = useEntries();
  const [statuses, setStatuses] = useState<
    Partial<Record<CoilboxWidget, WidgetStatus | null>>
  >({});
  const onStatus = useCallback(
    (widget: CoilboxWidget, status: WidgetStatus | null) =>
      setStatuses((all) => ({ ...all, [widget]: status })),
    [],
  );
  const [open, setOpen] = useState(false);
  const updates = Object.values(statuses).filter(
    (s) => s?.installed && !s.current,
  ).length;
  return (
    <Collapsible asChild open={open} onOpenChange={setOpen}>
      <section aria-label={t`Coilbox widgets`} className="flex flex-col gap-2">
        <CollapsibleTrigger className="group flex w-fit cursor-pointer items-center gap-2 text-left">
          <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90 motion-reduce:transition-none" />
          <h2 className="text-sm font-medium">{t`Coilbox widgets`}</h2>
          {updates > 0 && (
            <Badge>
              {plural(updates, { one: "# update", other: "# updates" })}
            </Badge>
          )}
        </CollapsibleTrigger>
        {/* Kept mounted while closed, so the rows still read their status for
            the badge. */}
        <CollapsibleContent forceMount hidden={!open}>
          <ul className="divide-y rounded-md border">
            {entries.map((entry) => (
              <CoilboxWidgetRow
                // Keyed by the root too, so a read for a root the page has moved
                // off cannot land on the new root's row.
                key={`${rootPath}:${entry.widget}`}
                entry={entry}
                rootPath={rootPath}
                refresh={refresh}
                onChanged={onChanged}
                onStatus={onStatus}
              />
            ))}
          </ul>
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}
