import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { OptionSelect } from "@/components/OptionSelect";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { formatBytes } from "@/lib/format";
import { errorText } from "@/lib/helpers";
import { useInstalledEngines } from "../../../content/replayAnalysisOffer";
import { useWriteRoot } from "../../config";
import {
  type EnqueueInput,
  identityOf,
  useDownloadQueue,
} from "../../DownloadQueueProvider";
import {
  type EngineSource,
  emptyEngineListMessage,
} from "../../emptyEngineList";
import { loadRecoilEngines, loadSpringfilesEngines } from "../../engineLists";
import { isEngineInstalled } from "../../hubEngines";
import { QueueProgress } from "./ProgressBar";

type Source = EngineSource;

/** A normalised engine row, regardless of source. */
interface EngineItem {
  /** version (recoil) or springname (springfiles) — the download identifier. */
  key: string;
  title: string;
  subtitle?: string;
  /** secondary line, e.g. the springfiles filename. */
  detail?: string;
  prerelease?: boolean;
  /** recoil only: the 7z asset to download. */
  assetUrl?: string;
}

/**
 * Engine installer: download an engine matching this platform into the
 * configured content root's `engine/` dir. Recoil builds come from GitHub
 * releases (7z, extracted client-side); springfiles engines go through the
 * sidecar's `--download-engine`. A content rescan runs after a successful
 * install so the engine appears in the list above. Embedded in the content
 * plugin's Engines settings page.
 */
export function EngineInstaller() {
  const { t } = useLingui();
  const { path: writePath, loading: writeRootLoading } = useWriteRoot();
  // Only once the read has landed and said there is none. Before that `writePath`
  // is undefined whatever the user has configured (issue #1104).
  const noWriteRoot = !writeRootLoading && !writePath;
  const { enqueue, itemFor, active } = useDownloadQueue();
  const installed = useInstalledEngines();
  const [source, setSource] = useState<Source>("recoil");
  const [items, setItems] = useState<EngineItem[] | null>(null);
  const [platform, setPlatform] = useState("");
  // Whether springfiles publishes engines for this machine at all. Assumed true
  // until a springfiles load says otherwise, so an empty list never claims a
  // permanent gap it has not been told about.
  const [listsThisPlatform, setListsThisPlatform] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Bumped by every load, so an answer that lands after the source changed is
  // dropped, as in `RapidBrowser`.
  const latest = useRef(0);

  const load = useCallback(async (src: Source, refresh = false) => {
    const request = ++latest.current;
    setLoading(true);
    setError(null);
    // A refresh keeps the list on screen, so one that fails leaves it there.
    if (!refresh) setItems(null);
    try {
      let failure: unknown;
      if (refresh) {
        // Both lists, so the other source is current when it is picked next.
        const results = await Promise.allSettled([
          loadRecoilEngines(true),
          loadSpringfilesEngines(true),
        ]);
        failure = results.find((r) => r.status === "rejected")?.reason;
      }
      if (src === "recoil") {
        const res = await loadRecoilEngines();
        if (request !== latest.current) return;
        setPlatform(res.platform);
        setItems(
          res.releases.map((r) => ({
            key: r.version,
            title: r.version,
            subtitle: formatBytes(r.size),
            prerelease: r.prerelease,
            assetUrl: r.assetUrl,
          })),
        );
      } else {
        const res = await loadSpringfilesEngines();
        if (request !== latest.current) return;
        setPlatform(res.platform);
        setListsThisPlatform(res.listsThisPlatform);
        setItems(
          res.engines.map((e) => ({
            key: e.version,
            title: `${e.name} ${e.version}`.trim(),
            subtitle: formatBytes(e.size),
            detail: e.filename,
          })),
        );
      }
      if (failure !== undefined) setError(errorText(failure));
    } catch (e) {
      if (request === latest.current) setError(errorText(e));
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(source);
  }, [source, load]);

  // The queue request for an engine. Recoil builds carry a 7z asset URL; both
  // land in `<root>/engine/` and trigger a content rescan on completion (run by
  // the queue runner). Returns null when no destination is configured.
  const engineInput = useCallback(
    (item: EngineItem): EnqueueInput | null => {
      if (!writePath) return null;
      const engineTitle = item.title;
      const label = t`Engine ${engineTitle}`;
      if (source === "recoil") {
        return {
          kind: "engineRecoil",
          label,
          args: {
            version: item.key,
            assetUrl: item.assetUrl ?? "",
            writePath,
          },
        };
      }
      return {
        kind: "engineSpring",
        label,
        args: { version: item.key, writePath },
      };
    },
    [writePath, source, t],
  );

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">
            <Trans>Download an engine</Trans>
          </h2>
          {writePath && (
            <p
              className="truncate text-xs text-muted-foreground"
              title={`${writePath}/engine`}
            >
              <Trans>
                Installs into{" "}
                <span className="font-mono">{writePath}/engine</span>
              </Trans>
            </p>
          )}
        </div>
        <div className="flex items-center gap-1">
          <OptionSelect
            value={source}
            onValueChange={(v) => setSource(v as Source)}
            className="w-60"
            options={[
              { value: "recoil", label: t`Recoil (GitHub releases)` },
              { value: "springfiles", label: "springfiles" },
            ]}
          />
          <Button
            variant="ghost"
            size="sm"
            onClick={() => load(source, true)}
            disabled={loading}
            aria-label={t`Refresh`}
          >
            {loading ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <RefreshCw className="size-4" />
            )}
          </Button>
        </div>
      </div>
      {noWriteRoot && (
        <p className="text-xs text-muted-foreground">
          <Trans>
            No download destination set — choose a content folder in{" "}
            <Link
              className="underline underline-offset-4"
              to="/settings/content-folders"
            >
              Content folders settings
            </Link>{" "}
            to enable engine downloads.
          </Trans>
        </p>
      )}

      {loading && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 size={15} className="animate-spin" />{" "}
          <Trans>Loading engines…</Trans>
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
      {items && items.length === 0 && (
        <p className="rounded-md border border-border px-4 py-3 text-sm text-muted-foreground">
          {emptyEngineListMessage({ source, platform, listsThisPlatform })}
        </p>
      )}
      {items && items.length > 0 && (
        <ul className="max-h-80 divide-y divide-border overflow-auto rounded-md border border-border">
          {items.map((item) => {
            const input = engineInput(item);
            const queueItem = input ? itemFor(identityOf(input)) : null;
            // An engine already on disk shows as installed, however it got there.
            const status =
              queueItem?.status ??
              (isEngineInstalled(installed, item.key) ? "done" : null);
            const engineName = item.title;
            return (
              <li key={item.key} className="flex flex-col gap-2 px-4 py-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {item.title}
                      {item.prerelease && (
                        <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">
                          <Trans>pre-release</Trans>
                        </span>
                      )}
                    </p>
                    {item.detail && (
                      <p
                        className="truncate font-mono text-xs text-muted-foreground"
                        title={item.detail}
                      >
                        {item.detail}
                      </p>
                    )}
                    {item.subtitle && (
                      <p className="text-xs text-muted-foreground">
                        {item.subtitle}
                      </p>
                    )}
                  </div>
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
                    aria-label={t`Download engine ${engineName}`}
                  >
                    {status === "active" ? (
                      <Loader2 className="animate-spin" />
                    ) : status === "done" ? (
                      <CheckCircle2 className="text-emerald-500" />
                    ) : (
                      <Download />
                    )}
                    {status === "active"
                      ? t`Installing…`
                      : status === "queued"
                        ? t`Queued`
                        : status === "done"
                          ? t`Installed`
                          : active
                            ? t`Add to queue`
                            : t`Install`}
                  </Button>
                </div>
                <QueueProgress item={queueItem} />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
