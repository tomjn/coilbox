import { Trans } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { AlertCircle, CheckCircle2, Loader2, MinusCircle } from "lucide-react";
import { basename } from "@/lib/helpers";
import type { DecompileResult } from "../../drafts";

/** One map of a folder run. */
export interface FolderRow {
  path: string;
  status: "waiting" | "running" | "done" | "failed" | "cancelled";
  error?: string;
  result?: DecompileResult;
}

/** Each map of a folder run with what became of it (issue #6094). */
export function FolderResults({
  rows,
  onShow,
}: {
  rows: FolderRow[];
  onShow: (result: DecompileResult) => void;
}) {
  const done = rows.filter((r) => r.status === "done").length;
  const failed = rows.filter((r) => r.status === "failed").length;
  const total = rows.length;
  return (
    <div className="border-b border-border bg-card/50 p-4 text-sm">
      <p role="status">
        <Trans>
          {done} of {total} maps decompiled, {failed} failed
        </Trans>
      </p>
      <ul className="mt-2 space-y-1">
        {rows.map((row) => (
          <li key={row.path} className="flex items-start gap-2">
            {row.status === "done" ? (
              <CheckCircle2
                size={15}
                className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400"
              />
            ) : row.status === "failed" ? (
              <AlertCircle
                size={15}
                className="mt-0.5 shrink-0 text-destructive"
              />
            ) : row.status === "running" ? (
              <Loader2 size={15} className="mt-0.5 shrink-0 animate-spin" />
            ) : (
              <MinusCircle
                size={15}
                className="mt-0.5 shrink-0 text-muted-foreground"
              />
            )}
            <span className="min-w-0 flex-1 break-all">
              {basename(row.path)}
              <span className="ml-1.5 text-muted-foreground">
                {row.status === "waiting" && <Trans>waiting</Trans>}
                {row.status === "running" && <Trans>decompiling…</Trans>}
                {row.status === "cancelled" && <Trans>not started</Trans>}
              </span>
              {row.error && (
                <span className="block text-destructive">{row.error}</span>
              )}
            </span>
            {row.result && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => row.result && onShow(row.result)}
              >
                <Trans>Show</Trans>
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
