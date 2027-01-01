import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { CheckCircle2, Loader2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatBytes, formatDate } from "@/lib/format";
import { isDeletableArchive } from "../../format";
import {
  type GameVersionRow,
  type GameVersionTable,
  shortTag,
} from "../../gameVersionRows";
import { useRapidDates } from "../../useRapidDates";
import { DeleteArchiveButton } from "./DeleteArchiveButton";

const dateOf = (iso: string) =>
  formatDate(new Date(iso), { dateStyle: "medium" });

/** Where a row's download stands in the queue, or null when it has none. */
export type RowStatus = "queued" | "active" | "done" | "error" | null;

function KindCell({
  row,
  installed,
}: {
  row: GameVersionRow;
  installed: boolean;
}) {
  const { t } = useLingui();
  const kind =
    row.kind === "release"
      ? t`release`
      : row.kind === "branch"
        ? t`branch`
        : row.kind === "snapshot"
          ? t`snapshot`
          : null;
  const parts: string[] = installed ? [t`installed`] : [];
  if (kind) parts.push(kind);
  if (row.size !== undefined) parts.push(formatBytes(row.size));
  return <>{parts.join(" · ")}</>;
}

function Action({
  row,
  status,
  canInstall,
  onInstall,
  onRemoved,
}: {
  row: GameVersionRow;
  status: RowStatus;
  canInstall: boolean;
  onInstall: (row: GameVersionRow) => void;
  onRemoved: (row: GameVersionRow) => void;
}) {
  const path = row.installedItem?.primaryArchive.path;
  if (row.installed) {
    return path && isDeletableArchive(path) ? (
      <DeleteArchiveButton
        path={path}
        name={row.installedItem?.primaryArchive.name ?? row.pkg}
        onDeleted={() => onRemoved(row)}
      />
    ) : null;
  }
  if (status === "queued" || status === "active") {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" />
        {status === "active" ? (
          <Trans>Downloading</Trans>
        ) : (
          <Trans>Queued</Trans>
        )}
      </span>
    );
  }
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={!canInstall || !row.request}
      onClick={() => onInstall(row)}
    >
      <Trans>Install</Trans>
    </Button>
  );
}

function GroupHeading({ children }: { children: ReactNode }) {
  return (
    <TableRow>
      <TableHead colSpan={7} scope="rowgroup">
        {children}
      </TableHead>
    </TableRow>
  );
}

function VersionRow({
  row,
  date,
  status,
  canInstall,
  onInstall,
  onRemoved,
}: {
  row: GameVersionRow;
  /** When the version was published, or undefined when that is not known. */
  date: string | undefined;
  status: RowStatus;
  canInstall: boolean;
  onInstall: (row: GameVersionRow) => void;
  onRemoved: (row: GameVersionRow) => void;
}) {
  const { t } = useLingui();
  const needs = row.needs.join(", ");
  return (
    <TableRow data-installed={row.installed || undefined}>
      <TableCell>
        {row.installed && (
          <CheckCircle2
            className="size-4 text-emerald-500"
            aria-label={t`Installed`}
          />
        )}
      </TableCell>
      <TableCell className="max-w-72 whitespace-normal">
        <div className="font-medium">{row.version}</div>
        {needs && (
          <div className="text-xs text-muted-foreground">
            <Trans>Needs {needs}</Trans>
          </div>
        )}
      </TableCell>
      <TableCell className="text-xs">{date && dateOf(date)}</TableCell>
      <TableCell
        className="max-w-48 truncate font-mono text-xs"
        title={row.from}
      >
        {row.from && shortTag(row.from)}
      </TableCell>
      <TableCell className="text-xs">
        <KindCell row={row} installed={row.installed} />
      </TableCell>
      <TableCell
        className="max-w-48 truncate font-mono text-xs"
        title={row.pkg}
      >
        {row.pkg}
      </TableCell>
      <TableCell className="text-right">
        <Action
          row={row}
          status={status}
          canInstall={canInstall}
          onInstall={onInstall}
          onRemoved={onRemoved}
        />
      </TableCell>
    </TableRow>
  );
}

/**
 * The game page's Versions tab (issue #4580): the installed versions first,
 * commit snapshots included, then a row per other named rapid tag and GitHub
 * release archive, with the other snapshots folded behind one row, and the age
 * of the rapid index under the table.
 */
export function GameVersionsTab({
  table,
  indexAge,
  loading,
  errors,
  canInstall,
  statusOf,
  onInstall,
  onRemoved,
}: {
  table: GameVersionTable;
  /** "Rapid index refreshed 3 min ago from repos.springrts.com", or null. */
  indexAge: string | null;
  loading: boolean;
  errors: readonly string[];
  canInstall: boolean;
  statusOf: (row: GameVersionRow) => RowStatus;
  onInstall: (row: GameVersionRow) => void;
  /** A version's archive was deleted from disk. */
  onRemoved: (row: GameVersionRow) => void;
}) {
  const [showSnapshots, setShowSnapshots] = useState(false);
  const installed = [...table.rows, ...table.snapshots].filter(
    (row) => row.installed,
  );
  const named = table.rows.filter((row) => !row.installed);
  const snapshots = table.snapshots.filter((row) => !row.installed);
  const rows = showSnapshots ? [...named, ...snapshots] : named;
  const snapshotCount = snapshots.length;
  // Not the other snapshots, which can number over 12,000.
  const dates = useRapidDates([...installed, ...named]);
  const empty = table.rows.length === 0 && table.snapshots.length === 0;
  const versionRow = (row: GameVersionRow) => (
    <VersionRow
      key={row.key}
      row={row}
      date={row.date ?? dates.get(row.rapidPackage?.md5 ?? "")}
      status={statusOf(row)}
      canInstall={canInstall}
      onInstall={onInstall}
      onRemoved={onRemoved}
    />
  );

  return (
    <div className="flex flex-col gap-2">
      {empty ? (
        // With an error below, nobody knows yet whether a source lists one.
        !loading &&
        errors.length === 0 && (
          <p className="text-sm text-muted-foreground">
            <Trans>No source lists a version.</Trans>
          </p>
        )
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-6">
                <span className="sr-only">
                  <Trans>Installed</Trans>
                </span>
              </TableHead>
              <TableHead>
                <Trans>Version</Trans>
              </TableHead>
              <TableHead>
                <Trans>Released</Trans>
              </TableHead>
              <TableHead>
                <Trans>Where from</Trans>
              </TableHead>
              <TableHead>
                <Trans>Kind</Trans>
              </TableHead>
              <TableHead>
                <Trans>Package</Trans>
              </TableHead>
              <TableHead>
                <span className="sr-only">
                  <Trans>Action</Trans>
                </span>
              </TableHead>
            </TableRow>
          </TableHeader>
          {installed.length > 0 && (
            <TableBody>
              <GroupHeading>
                <Trans>Installed</Trans>
              </GroupHeading>
              {installed.map(versionRow)}
            </TableBody>
          )}
          {(rows.length > 0 || snapshotCount > 0) && (
            <TableBody
              className={installed.length > 0 ? "border-t" : undefined}
            >
              {installed.length > 0 && (
                <GroupHeading>
                  <Trans>Not installed</Trans>
                </GroupHeading>
              )}
              {rows.map(versionRow)}
              {snapshotCount > 0 && (
                <TableRow>
                  <TableCell />
                  <TableCell colSpan={6}>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="text-muted-foreground"
                      aria-expanded={showSnapshots}
                      onClick={() => setShowSnapshots((v) => !v)}
                    >
                      {showSnapshots
                        ? plural(snapshotCount, {
                            one: "Hide # commit snapshot",
                            other: "Hide # commit snapshots",
                          })
                        : plural(snapshotCount, {
                            one: "Show # commit snapshot",
                            other: "Show # commit snapshots",
                          })}
                    </Button>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          )}
        </Table>
      )}
      {loading && named.length === 0 && snapshotCount === 0 && (
        <p role="status" className="text-sm text-muted-foreground">
          <Trans>Loading…</Trans>
        </p>
      )}
      {indexAge && <p className="text-xs text-muted-foreground">{indexAge}</p>}
      {errors.map((e) => (
        <p key={e} className="break-words text-xs text-destructive">
          {e}
        </p>
      ))}
    </div>
  );
}
