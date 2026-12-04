import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ArrowLeft, Download, ExternalLink, Loader2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, Navigate } from "react-router";
import { useWriteRootPath } from "@/downloads/config";
import { useDownloadQueue } from "@/downloads/DownloadQueueProvider";
import {
  QueueProgress,
  StartingBar,
} from "@/downloads/pages/components/ProgressBar";
import {
  fetchHubGameFactions,
  type HubFaction,
  type HubGameLink,
} from "@/hub/api";
import { assetCdnBase } from "@/hub/assets/tier";
import { useTrustedHubUrl } from "@/hub/config";
import { hubIconUrl, useHubGames } from "@/hub/gameIcons";
import { gamePageUrl } from "@/hub/manualSend/status";
import { errorText } from "@/lib/helpers";
import { versionLabel } from "@/lib/utils";
import type { ScanResult } from "../../bindings";
import { useBrandingImageState } from "../../branding";
import { installRequest, sourceKinds } from "../../libraryGames";
import { type CatalogueRequest, useLibrary } from "../../useLibrary";
import { useUpdateSources } from "../../useUpdates";
import { CardRenders, cardRenderUrls } from "./CardRenders";
import { DetailLoading, NotFound } from "./states";

/** A link from the hub that is safe to hand to the browser: http or https. */
function openableLinks(links: readonly HubGameLink[] | undefined) {
  if (!Array.isArray(links)) return [];
  return links.filter((l) => {
    if (!l || typeof l.label !== "string" || typeof l.url !== "string") {
      return false;
    }
    try {
      const { protocol } = new URL(l.url);
      return protocol === "https:" || protocol === "http:";
    } catch {
      return false;
    }
  });
}

type FactionsState =
  | { status: "idle" | "loading" }
  | { status: "ok"; factions: HubFaction[] }
  | { status: "failed"; reason: string };

/** The game's factions from the hub, read only when `wanted`. */
function useHubFactions(
  hubUrl: string | null,
  shortname: string | undefined,
  wanted: boolean,
): FactionsState {
  const [state, setState] = useState<FactionsState>({ status: "idle" });
  useEffect(() => {
    if (!hubUrl || !shortname || !wanted) {
      setState({ status: "idle" });
      return;
    }
    const controller = new AbortController();
    setState({ status: "loading" });
    fetchHubGameFactions(hubUrl, shortname, controller.signal).then((r) => {
      if (controller.signal.aborted) return;
      setState(
        r.ok
          ? { status: "ok", factions: r.value }
          : { status: "failed", reason: r.reason },
      );
    });
    return () => controller.abort();
  }, [hubUrl, shortname, wanted]);
  return state;
}

/**
 * A game the player does not have yet, from what the hub knows about it: its
 * art, icon, description, counts, latest release, links and factions, with
 * Install and a link to the game's page on the hub. `GameDetailPage` shows it when no installed game
 * matches the URL, so the full page takes over once the install is scanned.
 */
export function HubGamePreview({
  shortname,
  scan,
}: {
  shortname: string;
  scan: Pick<ScanResult, "games" | "maps"> | null;
}) {
  const { t } = useLingui();
  const updateSources = useUpdateSources(scan);
  const catalogues = useMemo(
    (): CatalogueRequest[] => [
      { source: "springfiles", kind: "game" },
      ...updateSources.catalogues,
    ],
    [updateSources.catalogues],
  );
  const library = useLibrary({
    scan,
    catalogues,
    rapidVersions: updateSources.rapidVersions,
  });
  const game = library.games.find((g) => g.hub?.shortname === shortname);
  const hub = game?.hub;

  const hubUrl = useTrustedHubUrl();
  const hubGames = useHubGames();
  const imageUrl = hubUrl
    ? (hubIconUrl(hub?.banner, hubUrl, assetCdnBase()) ??
      hubIconUrl(hub?.card, hubUrl, assetCdnBase()))
    : null;
  const image = useBrandingImageState(imageUrl ? [imageUrl] : undefined);
  const logoUrl = hubUrl ? hubIconUrl(hub?.logo, hubUrl, assetCdnBase()) : null;
  const logo = useBrandingImageState(logoUrl ? [logoUrl] : undefined);
  const factions = useHubFactions(
    hubUrl,
    hub?.shortname,
    (hub?.faction_count ?? 0) > 0,
  );
  const renderUrls =
    !image.src && !image.loading
      ? cardRenderUrls(hub?.card_renders, hubUrl)
      : [];

  const writePath = useWriteRootPath("games");
  const { enqueue, cancel, itemFor } = useDownloadQueue();
  const [resolving, setResolving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const hubLoading = !!hubUrl && hubGames === null;

  if (!game || !hub) {
    if (hubLoading) return <DetailLoading backTo="/library/games" />;
    return <NotFound backTo="/library/games" label={t`game`} />;
  }

  // The hub shortname is rarely the scanned name, so once the game is
  // installed this page hands over to the full one under its scanned name.
  const installed = game.installed[0];
  if (installed) {
    return (
      <Navigate
        replace
        to={`/library/games/${encodeURIComponent(installed.name)}`}
      />
    );
  }

  const install = async () => {
    if (!writePath) return;
    setResolving(true);
    setFailure(null);
    try {
      enqueue(await installRequest(game, writePath));
    } catch (e) {
      setFailure(errorText(e));
    } finally {
      setResolving(false);
    }
  };

  const { state, download } = game;
  const running = state === "downloading" || state === "queued";
  const progress = download ? itemFor(download.identity) : null;
  const shownFailure = failure ?? download?.error;
  const latest = hub.releases?.[0];
  const links = openableLinks(hub.links);
  const factionList = factions.status === "ok" ? factions.factions : [];
  const sources = sourceKinds(game).join(" · ");
  const facts = [
    hub.faction_count > 0 && [t`Factions`, hub.faction_count],
    hub.unit_count > 0 && [t`Units`, hub.unit_count],
    hub.item_count > 0 && [t`Items`, hub.item_count],
    latest && [t`Latest release`, versionLabel(latest)],
    sources && [t`Sources`, sources],
  ].filter((f): f is [string, string | number] => !!f);

  return (
    <div className="flex flex-col gap-4 p-4">
      <Link
        to="/library/games"
        className="inline-flex items-center gap-1 self-start text-xs text-muted-foreground hover:underline"
      >
        <ArrowLeft className="size-3.5" /> <Trans>Back</Trans>
      </Link>

      <div className="relative aspect-[5/2] max-h-96 w-full overflow-hidden rounded-lg bg-muted">
        {image.src ? (
          <img
            src={image.src}
            alt={t`${hub.title} art`}
            className="size-full object-cover"
          />
        ) : renderUrls.length > 0 ? (
          // The renders are placed for a card's 16:9 art, so they sit in a
          // card-shaped frame in the middle of the wider header.
          <div className="absolute inset-y-0 left-1/2 aspect-video -translate-x-1/2">
            <CardRenders urls={renderUrls} />
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {logo.src && (
            <img
              src={logo.src}
              alt=""
              className="size-12 shrink-0 rounded-md object-contain"
            />
          )}
          <h1 className="text-2xl font-semibold">{hub.title}</h1>
        </div>
        <div className="flex items-center gap-2">
          {hubUrl && (
            <Button
              variant="outline"
              onClick={() =>
                openUrl(gamePageUrl(hubUrl, hub.shortname)).catch(() => {})
              }
            >
              <ExternalLink className="size-4" />
              <Trans>View on hub</Trans>
            </Button>
          )}
          {running && (
            <Button
              variant="ghost"
              onClick={() => download && cancel(download.id)}
            >
              <X className="size-4" />
              <Trans>Cancel</Trans>
            </Button>
          )}
          {state === "available" && (
            <Button disabled={!writePath || resolving} onClick={install}>
              {resolving ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Download className="size-4" />
              )}
              <Trans>Install</Trans>
            </Button>
          )}
        </div>
      </div>

      {state === "downloading" &&
        (progress?.progress ? (
          <QueueProgress item={progress} />
        ) : (
          <StartingBar />
        ))}
      {shownFailure && !running && (
        <p className="break-words text-sm text-destructive">{shownFailure}</p>
      )}
      {state === "noSource" && (
        <p className="text-sm text-destructive">
          <Trans>The hub lists no download source for this game.</Trans>
        </p>
      )}
      {state === "available" && !writePath && (
        <p className="text-sm text-muted-foreground">
          <Trans>
            Set a download folder in{" "}
            <Link
              className="underline underline-offset-4"
              to="/settings/content-folders"
            >
              Content folders
            </Link>{" "}
            to install games.
          </Trans>
        </p>
      )}

      {hub.description && (
        <p className="max-w-[65ch] whitespace-pre-line text-sm">
          {hub.description}
        </p>
      )}

      {facts.length > 0 && (
        <dl className="grid max-w-md grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
          {facts.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}

      {links.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {links.map((l) => (
            <li key={`${l.label} ${l.url}`}>
              <Button
                size="sm"
                variant="outline"
                title={l.url}
                onClick={() => openUrl(l.url).catch(() => {})}
              >
                <ExternalLink className="size-4" />
                {l.label}
              </Button>
            </li>
          ))}
        </ul>
      )}

      {factions.status !== "idle" && (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">
            <Trans>Factions</Trans>
          </h2>
          {factions.status === "loading" ? (
            <Loader2 className="size-4 animate-spin text-muted-foreground" />
          ) : factions.status === "failed" ? (
            <p className="text-sm text-muted-foreground">{factions.reason}</p>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {factionList.map((f) => (
                <li key={f.key} className="rounded-lg border p-3">
                  <p className="font-medium">{f.name}</p>
                  {f.tagline && (
                    <p className="text-sm text-muted-foreground">{f.tagline}</p>
                  )}
                  {f.description && (
                    <p className="mt-2 whitespace-pre-line text-sm">
                      {f.description}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
