import { t } from "@lingui/core/macro";
import { useEffect, useMemo, useState } from "react";
import { plugins } from "../app.plugins";
import { campaignList } from "../campaign/bindings";
import { parseCampaignJson } from "../campaign/model";
import { contentBundleInspect } from "../content/bindings";
import { useUnitsyncScan } from "../content/config";
import { loadContentState } from "../content/contentState";
import { dlPathWritable } from "../downloads/bindings";
import { useDownloadsConfig } from "../downloads/config";
import {
  packageDirOf,
  pickWriteRoot,
  type WriteRootKind,
} from "../downloads/writeRoot";
import { resolveHomeBackground } from "../home/background";
import { describeHome, resolveHome } from "../home/config";
import { homeMarkupIssues } from "../home/markup";
import { resolveCardArtOverrides } from "../home/profileArt";
import { defaultLanguage } from "../i18n/language";
import { SYSTEM_LANGUAGE } from "../i18n/locales";
import { getLocalePackCodes, getLocalePackFailures } from "../i18n/packs";
import { usePreferredTarget } from "../play/config";
import { missingLaunchContent } from "../play/launchContent";
import { scenarioList } from "../scenario/bindings";
import { parseStoredScenario } from "../scenario/storage";
import { skinList } from "../skins/bindings";
import { describeBundled } from "../skins/describe";
import { installedGameNames } from "./authoring";
import {
  type CampaignFailure,
  deriveHealthChecks,
  type HealthCheck,
  type HealthInputs,
  type HomeHealth,
  type ScenarioFailure,
} from "./health";
import { HIDEABLE_NAV_IDS } from "./hidden";
import { describeJsonError } from "./jsonError";
import { linkIconNames } from "./links";
import { resolveOnlyOwnMaps } from "./onlyOwnMaps";
import {
  getDistributionProfile,
  getProfileError,
  getProfileErrorSnippet,
  getProfileIconError,
  getProfileRoot,
  getProfileSource,
} from "./profile";
import { describeScenarioFailure } from "./scenarioFailure";
import {
  resolveStart,
  type StartCampaign,
  type StartResolution,
  type StartScenario,
} from "./start";

/** The campaign's own `name`, or a placeholder when the JSON can't be read. */
function campaignName(json: string): string {
  try {
    const o = JSON.parse(json) as { name?: unknown };
    if (typeof o?.name === "string" && o.name.trim()) return o.name;
  } catch {
    // Unparseable — the syntax error (below) is the useful part.
  }
  return t`(unnamed)`;
}

/** Why a campaign was rejected: a located JSON syntax error, or a schema mismatch. */
function campaignError(json: string): string {
  try {
    JSON.parse(json);
  } catch (e) {
    return describeJsonError(json, e).message;
  }
  return t`valid JSON but does not match the campaign schema`;
}

/**
 * What the profile's `home` key resolved to, or null when it has no `home` key.
 *
 * The page is resolved a second time here rather than read off the rendered home,
 * because Settings can be open on a build where the home page has never been
 * drawn. It is the same call the page makes, over the same raw value, so it
 * reaches the same answer and collects the same complaints. The markup half is
 * read out of what startup loaded, so a file that is genuinely missing reports
 * missing here without a second attempt to read it.
 */
function homeHealth(home: unknown): HomeHealth | null {
  if (home === undefined || home === null) return null;
  const resolved = resolveHome(home);
  const issues = [...resolved.issues];
  // Run for the complaints, not the backdrop, which belongs to the page. Includes
  // a reference to a file that is not there, which the startup probe has already
  // settled (issue #1085), so this asks nothing the page did not ask.
  resolveHomeBackground(resolved.background, issues);
  // Run for the complaints, not the overrides, which belong to the page. Art is
  // dropped per tool, so a typo costs one card and says which.
  resolveCardArtOverrides(resolved.entries, issues);
  issues.push(...homeMarkupIssues(home));
  return { summary: describeHome(resolved), issues };
}

/**
 * The game and map `start` leads to that the scan did not find, by the same
 * exact-name check the start card makes. Null when there is nothing to check
 * or no scan has answered, since an empty list would say both are installed.
 */
function startMissing(
  start: StartResolution,
  games: { name: string }[] | undefined,
  maps: { name: string }[] | undefined,
): string[] | null {
  const setup =
    start.status === "ok"
      ? start.mission.snapshot
      : start.status === "scenario"
        ? start.scenario.setup
        : null;
  if (!setup?.gameName || !setup.mapName || !games || !maps) return null;
  return missingLaunchContent(
    { game: setup.gameName, map: setup.mapName },
    { games, maps: maps.map((m) => m.name), engineVersions: [] },
  ).map((r) => r.label);
}

/** Assemble health-check inputs and derive the checklist. Fails soft: any input
 * that can't be read falls back to an empty/neutral value, so the affected check
 * renders "unknown" rather than throwing. */
export function useHealthChecks(): { checks: HealthCheck[]; loading: boolean } {
  const [checks, setChecks] = useState<HealthCheck[]>([]);
  const [loading, setLoading] = useState(true);
  // Hook read at top level; feeds the effect (and re-runs it if the write root changes).
  const [cfg] = useDownloadsConfig();
  const writeRootId = cfg.writeRootId;
  const gamesRootId = cfg.gamesRootId;
  const mapsRootId = cfg.mapsRootId;
  // Which games are installed is a unitsync question, not a file-listing one, so
  // the panel asks the same scan every picker asks (issue #959). The result is
  // cached for the session, so this is usually free by the time Settings opens.
  const { target } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const scannedGames = scan.data?.games;
  const scannedMaps = scan.data?.maps;
  const scanError = scan.error;
  const installedGames = useMemo(
    () => (scannedGames ? installedGameNames(scannedGames) : null),
    [scannedGames],
  );

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const portableRoot = getProfileRoot();

      const state = await loadContentState().catch(() => null);
      const roots = (state?.roots ?? []).map((r) => ({
        path: r.path,
        portable: r.portable,
        engineCount: r.engines.length,
      }));
      const writeRootPath = writeRootId
        ? state?.roots.find((r) => r.id === writeRootId)?.path
        : undefined;
      // A kind's own download folder, when it has one that is in use. One that
      // falls back to the default is already covered by the default's probe.
      const ownPath = (kind: WriteRootKind) => {
        const path = pickWriteRoot(
          state?.roots ?? [],
          { writeRootId, gamesRootId, mapsRootId },
          kind,
          packageDirOf(portableRoot),
        )?.path;
        return path === writeRootPath ? undefined : path;
      };

      // Every campaign that did load, which is what `start` may name.
      const campaigns: StartCampaign[] = [];
      const campaignFailures = await campaignList({})
        .then((r) => {
          const out: CampaignFailure[] = [];
          for (const item of r.items) {
            const campaign = parseCampaignJson(item.json);
            if (campaign !== null) {
              campaigns.push({ campaign, source: item.source });
              continue;
            }
            out.push({
              source: item.source,
              name: campaignName(item.json),
              error: campaignError(item.json),
            });
          }
          return out;
        })
        .catch(() => [] as CampaignFailure[]);

      // The same check over bundled scenarios (issue #962). A scenario a package
      // shipped that coilbox skipped is invisible otherwise: it does not appear
      // in the list, and the only trace is a console warning nobody reads.
      // Every scenario that did load is what `start` may name instead.
      const scenarios: StartScenario[] = [];
      const scenarioFailures = await scenarioList({})
        .then((r) => {
          const out: ScenarioFailure[] = [];
          for (const item of r.items) {
            const scenario = parseStoredScenario(item.json);
            if (scenario !== null) {
              scenarios.push({ scenario, source: item.source });
              continue;
            }
            out.push({
              source: item.source,
              ...describeScenarioFailure(item.json),
            });
          }
          return out;
        })
        .catch(() => [] as ScenarioFailure[]);

      // Each bundled skin goes through the checks it gets when it is applied.
      const bundledSkins = portableRoot
        ? await skinList({})
            .then((r) => Promise.all(r.bundled.map(describeBundled)))
            .catch(() => [])
        : [];

      const probe = (path: string | undefined) =>
        path
          ? dlPathWritable({ path })
              .then((r) => ({ writable: r.writable, error: r.error }))
              .catch(() => undefined)
          : Promise.resolve(undefined);

      // Only a portable install can bundle content, so a plain one never asks.
      const bundle = portableRoot
        ? await contentBundleInspect({ writePath: writeRootPath })
            .then((r) => r.bundle)
            .catch(() => null)
        : null;

      const dataDirPath = portableRoot ? `${portableRoot}/data` : undefined;
      const [writeRootProbe, gamesRootProbe, mapsRootProbe, dataDirProbe] =
        await Promise.all([
          probe(writeRootPath),
          probe(ownPath("games")),
          probe(ownPath("maps")),
          probe(dataDirPath),
        ]);

      if (cancelled) return;

      const profile = getDistributionProfile();
      // Every settings-section id in the app — the set `hideSettings` can affect
      // (applyProfileSettingsHiding wraps them all). The authoritative source of truth.
      const settingsIds = plugins.flatMap(
        (p) => p.settings?.map((s) => s.id) ?? [],
      );
      // Non-empty icon names on the profile's links; blanks fall back on purpose.
      const linkIcons = (profile.links ?? [])
        .map((l) => l.icon)
        .filter((i): i is string => typeof i === "string" && i.trim() !== "");

      const start = resolveStart(profile.start, campaigns, scenarios);
      const inputs: HealthInputs = {
        portableRoot,
        profileSource: getProfileSource(),
        profileError: getProfileError(),
        profileErrorSnippet: getProfileErrorSnippet(),
        gameFilter: profile.gameFilter,
        roots,
        installedGames,
        scanError,
        writeRootPath,
        campaignFailures,
        scenarioFailures,
        writable: {
          writeRoot: writeRootProbe,
          gamesRoot: gamesRootProbe,
          mapsRoot: mapsRootProbe,
          dataDir: dataDirProbe,
        },
        hide: profile.hide ?? [],
        hideableNavIds: HIDEABLE_NAV_IDS,
        hideSettings: profile.hideSettings ?? [],
        settingsIds,
        appIcon:
          typeof profile.icon === "string"
            ? { path: profile.icon, error: getProfileIconError() }
            : null,
        linkIcons,
        validIconNames: linkIconNames(),
        home: homeHealth(profile.home),
        start,
        onlyOwnMaps: resolveOnlyOwnMaps(profile.onlyOwnMaps),
        bundle,
        bundledSkins: {
          count: bundledSkins.length,
          failures: bundledSkins
            .filter((s) => s.refusals.length > 0)
            .map((s) => ({ id: s.id, error: s.refusals.join(" ") })),
          named: profile.skin,
          ids: bundledSkins.map((s) => s.id),
        },
        startMissing: startMissing(start, scannedGames, scannedMaps),
        languagePacks: {
          loaded: getLocalePackCodes(),
          failures: getLocalePackFailures(),
          defaultLocale: profile.defaultLocale,
          defaultKnown: defaultLanguage() !== SYSTEM_LANGUAGE,
        },
      };
      setChecks(deriveHealthChecks(inputs));
      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [
    writeRootId,
    gamesRootId,
    mapsRootId,
    installedGames,
    scannedGames,
    scannedMaps,
    scanError,
  ]);

  return { checks, loading };
}
