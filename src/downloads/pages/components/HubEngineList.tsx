import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { formatBytes } from "@/lib/format";
import { errorText } from "@/lib/helpers";
import { useInstalledEngines } from "../../../content/replayAnalysisOffer";
import { useHubAccount } from "../../../hub/account";
import { canUploadEngines } from "../../../hub/archiveUploads";
import { useHubUrl, useTrustedHubUrl } from "../../../hub/config";
import { dlHubEnginePlatform, dlHubEngineRecords } from "../../bindings";
import { useWriteRoot } from "../../config";
import {
  type EnqueueInput,
  identityOf,
  useDownloadQueue,
} from "../../DownloadQueueProvider";
import { loadOfficialBuilds } from "../../engineLists";
import {
  fetchHubEngines,
  HUB_ENGINE_WARNING,
  type HubBuildRecord,
  type HubEngine,
  hubEngineState,
  offeredHubEngines,
} from "../../hubEngines";
import { EngineUpload } from "./EngineUpload";
import { QueueProgress } from "./ProgressBar";

/**
 * The engine builds the hub offers for this computer, below the Recoil and
 * springfiles installer. A build an official release already covers is
 * hidden. Hidden altogether when the distribution turned the hub off or no
 * engine is built for this computer's platform.
 */
export function HubEngineList() {
  const { t, i18n } = useLingui();
  const hubUrl = useHubUrl();
  const hubOn = useTrustedHubUrl() !== null;
  const account = useHubAccount(hubUrl);
  const { path: writePath } = useWriteRoot();
  const { enqueue, itemFor, active, onComplete } = useDownloadQueue();
  const installed = useInstalledEngines();
  const [platform, setPlatform] = useState<string | null>(null);
  const [engines, setEngines] = useState<HubEngine[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [canUpload, setCanUpload] = useState(false);
  const [records, setRecords] = useState<
    ReadonlyMap<string, HubBuildRecord | null>
  >(new Map());
  const [recordsAsked, setRecordsAsked] = useState(0);

  const load = useCallback(async () => {
    if (!hubOn) return;
    setLoading(true);
    setError(null);
    try {
      const { platform } = await dlHubEnginePlatform(undefined);
      setPlatform(platform);
      if (!platform) {
        setEngines([]);
        return;
      }
      // GitHub limiting requests leaves the official builds unknown. The list
      // still shows then, since hiding is only there to avoid offering a hub
      // build beside an official one of the same version.
      const [listed, official] = await Promise.all([
        fetchHubEngines(hubUrl, platform),
        loadOfficialBuilds()
          .then((r) => r.builds)
          .catch(() => []),
      ]);
      setEngines(offeredHubEngines(listed, official, platform));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, [hubUrl, hubOn]);

  useEffect(() => {
    void load();
  }, [load]);

  // Read again after a hub engine installs, since the rescan that follows may
  // leave the list of engine folders as it was.
  useEffect(
    () =>
      onComplete((item) => {
        if (item.kind === "engineHub") setRecordsAsked((n) => n + 1);
      }),
    [onComplete],
  );

  // Which build each installed copy of a listed version holds, so a build the
  // hub has replaced shows as an update rather than as installed.
  useEffect(() => {
    void recordsAsked;
    const versions = new Set((engines ?? []).map((e) => e.version));
    const paths = installed
      .filter(
        (e) =>
          versions.has(e.version) ||
          versions.has(e.syncVersion?.split(" ")[0] ?? ""),
      )
      .map((e) => e.path);
    if (paths.length === 0) return;
    let live = true;
    dlHubEngineRecords({ paths })
      .then(({ records }) => {
        if (!live) return;
        setRecords(new Map(paths.map((p, i) => [p, records[i] ?? null])));
      })
      // Unread records leave each copy showing as installed, as before
      // records began.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [engines, installed, recordsAsked]);

  // Asked again when the sign in changes, so signing in shows the button.
  useEffect(() => {
    if (!hubOn || !account.signedIn) {
      setCanUpload(false);
      return;
    }
    let live = true;
    canUploadEngines(hubUrl)
      .then((allowed) => live && setCanUpload(allowed))
      .catch(() => live && setCanUpload(false));
    return () => {
      live = false;
    };
  }, [hubUrl, hubOn, account.signedIn]);

  if (!hubOn) return null;
  // Nothing is built for this computer, and there is nothing to upload from it
  // that the hub could not take from anywhere else.
  if (platform === null && engines !== null && !canUpload) return null;

  const engineInput = (engine: HubEngine): EnqueueInput | null => {
    if (!writePath) return null;
    const version = engine.version;
    return {
      kind: "engineHub",
      label: t`Engine ${version} (hub test build)`,
      sizeBytes: engine.size,
      args: {
        version: engine.version,
        sources: engine.sources,
        sha256: engine.sha256,
        listedAt: engine.listedAt,
        writePath,
      },
    };
  };

  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-sm font-semibold">
          <Trans>Hub test builds</Trans>
        </h2>
        <p className="mt-1 flex gap-2 text-xs text-amber-700 dark:text-amber-400">
          <AlertTriangle className="mt-px size-3.5 shrink-0" />
          {HUB_ENGINE_WARNING}
        </p>
      </div>

      {loading && engines === null && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 size={15} className="animate-spin" />{" "}
          <Trans>Loading test builds…</Trans>
        </p>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertCircle size={15} />
          <AlertDescription className="text-destructive">
            {error}
          </AlertDescription>
        </Alert>
      )}
      {engines && engines.length === 0 && platform && (
        <p className="rounded-md border border-border px-4 py-3 text-sm text-muted-foreground">
          <Trans>The hub has no test builds for this computer.</Trans>
        </p>
      )}
      {engines && engines.length > 0 && (
        <ul className="max-h-80 divide-y divide-border overflow-auto rounded-md border border-border">
          {engines.map((engine) => {
            const input = engineInput(engine);
            const queueItem = input ? itemFor(identityOf(input)) : null;
            const version = engine.version;
            // An engine already on disk shows as installed, however it got
            // there, unless it is an older build of this version.
            const state = hubEngineState(installed, records, engine);
            const status =
              queueItem?.status ?? (state === "installed" ? "done" : null);
            const update = state === "update";
            const listed = engine.listedAt
              ? i18n.date(new Date(engine.listedAt), { dateStyle: "medium" })
              : "";
            return (
              <li key={engine.sha256} className="flex flex-col gap-2 px-4 py-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <p className="truncate text-sm font-medium">{version}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatBytes(engine.size)}
                      {listed && ` · ${listed}`}
                    </p>
                    {engine.note && (
                      <p className="whitespace-pre-line text-xs">
                        {engine.note}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {engine.pageUrl && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => openUrl(engine.pageUrl).catch(() => {})}
                        aria-label={t`Open the hub page for ${version}`}
                      >
                        <ExternalLink />
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => input && enqueue(input)}
                      disabled={
                        !input ||
                        status === "queued" ||
                        status === "active" ||
                        status === "done"
                      }
                      aria-label={
                        update
                          ? t`Update engine ${version}`
                          : t`Download engine ${version}`
                      }
                    >
                      {status === "active" ? (
                        <Loader2 className="animate-spin" />
                      ) : status === "done" ? (
                        <CheckCircle2 className="text-emerald-500" />
                      ) : update ? (
                        <RefreshCw />
                      ) : (
                        <Download />
                      )}
                      {status === "active"
                        ? t`Installing…`
                        : status === "queued"
                          ? t`Queued`
                          : status === "done"
                            ? t`Installed`
                            : update
                              ? t`Update`
                              : active
                                ? t`Add to queue`
                                : t`Install`}
                    </Button>
                  </div>
                </div>
                <QueueProgress item={queueItem} />
              </li>
            );
          })}
        </ul>
      )}
      {canUpload && <EngineUpload hubUrl={hubUrl} onListed={load} />}
    </section>
  );
}
