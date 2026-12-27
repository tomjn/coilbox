import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Drawer, Input, useDrawer } from "@picoframe/frame";
import { open, save } from "@tauri-apps/plugin-dialog";
import { Download, Loader2, Lock, Plus, RefreshCw, Upload } from "lucide-react";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { PageHeader } from "@/components/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { describeError } from "@/i18n/uiError";
import { notify } from "@/notify/notify";
import {
  carriedMapFiles,
  removeHandmadeMap,
} from "../../conquest/handmade/library";
import { refreshHandmadeMaps } from "../../conquest/handmade/useHandmadeMaps";
import { ReplaceMapQuestion } from "../../conquest/pages/components/ReplaceMapQuestion";
import { useUnitsyncScan, useUnitsyncThumbnails } from "../../content/config";
import { ResolveContentGate } from "../../content/pages/components/ResolveContentDrawer";
import {
  EmptyState,
  ErrorBanner,
  SkeletonList,
} from "../../content/pages/components/states";
import { useReplayUserState } from "../../content/replayUserState";
import {
  exactGameRequirement,
  exactMapRequirement,
} from "../../content/resolveContent";
import { useGamePresetParam } from "../../content/useGamePresetParam";
import { usePreferredTarget } from "../../play/config";
import { campaignExport, campaignImport, campaignSave } from "../bindings";
import { deleteCampaign, settledCampaign } from "../campaignDocuments";
import {
  refreshCampaigns,
  useCampaignProgress,
  useCampaigns,
} from "../campaigns";
import { installCarriedMap } from "../carriedMap";
import { copyTitle, duplicateCampaign } from "../duplicate";
import { inlineCampaignForExport } from "../images";
import { importCampaign as importFile } from "../importCampaign";
import {
  campaignIsPlayable,
  campaignSourceBadge,
  campaignSummary,
} from "../listing";
import type { Campaign } from "../model";
import { readyMissions } from "../release";
import { replaceableCopies } from "../replace";
import { collectCampaignScenarioMedia } from "../scenarioMedia";
import {
  type CampaignExportContents,
  type CarriedMap,
  parseCampaignExport,
  wrapCampaignForExport,
} from "../transfer";
import { removeUnitsGame } from "../units";
import { CampaignRowMenu } from "./components/CampaignRowMenu";
import { CampaignRowThumb } from "./components/CampaignRowThumb";
import { ImportUpdateDrawer } from "./components/ImportUpdateDrawer";

/** Every game+map a campaign's Ready missions need installed, deduped by the
 * shared gate itself (#387) — a campaign with several missions on one game only
 * lists it once. Nothing could install an unnamed one. */
function requirementsForCampaign(campaign: Campaign) {
  return readyMissions(campaign).flatMap(({ snapshot }) => [
    ...(snapshot.gameName ? [exactGameRequirement(snapshot.gameName)] : []),
    ...(snapshot.mapName ? [exactMapRequirement(snapshot.mapName)] : []),
  ]);
}

/**
 * Campaign builder landing: create a new campaign, import a shared one, and list
 * every stored campaign. Every row opens the campaign and carries a menu. A local
 * one offers Edit, Duplicate, Export and Delete. A bundled one carries a badge,
 * lands on the editor's read-only view, and offers Duplicate and Export.
 * Advanced-gated by its route.
 *
 * A row says what an author needs to tell two campaigns apart while scanning the
 * list (issue #2187): the emblem or the first mission's map, the title, the game
 * the missions are on, how many there are, when it was last written, and the
 * description. `listing.ts` works out the sentence, so the row only lays it out.
 *
 * The order is the loader's (issue #2213): the author's own campaigns first,
 * newest edit at the top of each group. The page draws the list as it arrives so
 * the Campaigns page and this one cannot disagree about it.
 */
export default function CampaignBuilderPage() {
  const { t } = useLingui();
  const { campaigns, loading, error, refresh } = useCampaigns();
  const navigate = useNavigate();
  const drawer = useDrawer();
  const [busy, setBusy] = useState(false);
  const [rescanning, setRescanning] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // An import goes on after the player leaves the page, by the mouse's back
  // button for one. What it ends with is then said in a notification, because
  // this page is not there to show it, and it must not move the player.
  const mounted = useRef(true);
  // The question about the map a campaign file carries, while it is asked.
  const [replacingMap, setReplacingMap] = useState<{
    title: string;
    answer: (replace: boolean) => void;
  } | null>(null);
  // The map a file carried that this import installed where none was. It is
  // taken out again if the campaign import is then abandoned.
  const freshMap = useRef<string | null>(null);
  const dropFreshMap = () => {
    const id = freshMap.current;
    freshMap.current = null;
    if (id === null) return;
    void removeHandmadeMap(id)
      .catch(() => {})
      .then(() => refreshHandmadeMaps())
      .catch(() => {});
  };
  // Leaving the page keeps the installed map, so the import can go on.
  const answerMap = useRef<((replace: boolean) => void) | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      answerMap.current?.(false);
    };
  }, []);

  const openNew = (initialTitle?: string) =>
    drawer.open({
      title: t`New campaign`,
      width: "28rem",
      content: (
        <NewCampaignForm
          initialTitle={initialTitle}
          onCreated={(id) => {
            drawer.close();
            navigate(`/campaign-builder/${id}`, { state: { presetGame } });
          }}
        />
      ),
    });

  // Game detail's "New campaign" action (issue #372) lands here with the game
  // preselected in the query string. There's no campaign-level game field (a
  // campaign's game is set per-mission from a preset), so this only seeds the
  // title and is carried forward to prefill the first "Add mission" picker.
  const presetGame = useGamePresetParam();
  // biome-ignore lint/correctness/useExhaustiveDependencies: run once when the preset arrives, not on every drawer identity change
  useEffect(() => {
    if (presetGame) openNew(t`${presetGame} Campaign`);
  }, [presetGame]);

  const rescan = async () => {
    setRescanning(true);
    try {
      await refresh();
    } finally {
      setRescanning(false);
    }
  };

  const [pendingCampaign, setPendingCampaign] =
    useState<CampaignExportContents | null>(null);
  const { target, loading: targetLoading } = usePreferredTarget();
  // Read only for the modinfo shortname an export records beside the game's
  // archive name (issue #1335).
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  // One batch of rendered minimaps for the whole list, session cached and
  // already primed at startup, rather than a render per row (issue #2177).
  const { thumbs, loading: thumbsLoading } = useUnitsyncThumbnails(
    target?.enginePath,
    target?.dataDir,
  );

  const { progress, update } = useCampaignProgress();
  const { moveCampaign } = useReplayUserState();
  // The file, and the copies of it the player could update, once the install
  // gate has finished and there is a question to ask.
  const [asking, setAsking] = useState<{
    parsed: CampaignExportContents;
    copies: Campaign[];
    mapNote: string | null;
  } | null>(null);

  // `importFile` mints a fresh id so importing never collides with an
  // existing campaign, writes the file's images, clips and units under it, then
  // saves. Only runs once every mission's game+map clears the resolve gate
  // (#387), so nothing is written to disk before that. With `replace` it also
  // gives the new copy the old one's progress and removes the old one (#6216).
  // `mapNote` says why the map the file carries was not installed.
  const finishImport = async (
    parsed: CampaignExportContents,
    replace?: { copy: Campaign; launching: () => boolean },
    mapNote?: string | null,
  ) => {
    const { id, keptOld } = await importFile(
      parsed,
      replace && {
        ...replace,
        update,
        dataDir: target?.dataDir,
        moveReplays: moveCampaign,
      },
    );
    freshMap.current = null;
    const warning = [keptOld, mapNote].filter(Boolean).join(" ");
    if (!mounted.current) {
      const title = parsed.campaign.title;
      void notify(
        warning
          ? { title: t`Imported ${title}`, body: warning, level: "warning" }
          : {
              title: t`Imported ${title}`,
              level: "success",
              to: `/campaign-builder/${id}`,
            },
      );
      return;
    }
    if (warning) {
      // The campaign is in the list now. Opening the editor would hide why.
      await refreshCampaigns().catch(() => {});
      setActionError(warning);
      return;
    }
    navigate(`/campaign-builder/${id}`);
  };

  // What a button in the drawer does. A failure belongs in the drawer, which
  // stays open for another try, unless the page has gone and the drawer with it.
  const answerImport = async (
    parsed: CampaignExportContents,
    mapNote: string | null,
    replace?: { copy: Campaign; launching: () => boolean },
  ) => {
    try {
      await finishImport(parsed, replace, mapNote);
    } catch (e) {
      if (mounted.current) throw e;
      const title = parsed.campaign.title;
      void notify({
        title: t`Could not import ${title}`,
        body: describeError(e),
        level: "error",
      });
      return;
    }
    setAsking(null);
  };

  // Asked after the install gate, not before: its downloads can take minutes,
  // and the answer would be about the list as it was when they started. The
  // list is read again here rather than taken from the screen, because the
  // Import button works while the page is still loading it.
  // The map the file carries is installed first, so the campaign opens on it,
  // and its question comes before the one about copies.
  const continueImport = async (parsed: CampaignExportContents) => {
    freshMap.current = null;
    const mapNote = await installCarriedMap(parsed, askReplaceMap, (id) => {
      freshMap.current = id;
    });
    const stored = await refreshCampaigns();
    const copies = replaceableCopies(stored, parsed.campaign, progress);
    if (copies.length === 0) {
      await finishImport(parsed, undefined, mapNote);
      setPendingCampaign(null);
      return;
    }
    setAsking({ parsed, copies, mapNote });
    setPendingCampaign(null);
  };

  const askReplaceMap = (title: string) =>
    new Promise<boolean>((resolve) => {
      if (!mounted.current) {
        resolve(false);
        return;
      }
      const answer = (replace: boolean) => {
        if (answerMap.current !== answer) return;
        answerMap.current = null;
        setReplacingMap(null);
        resolve(replace);
      };
      answerMap.current = answer;
      setReplacingMap({ title, answer });
    });

  // Where focus goes when the drawer closes. The install check opens and closes
  // between the button and the drawer, so the drawer finds nothing to hand it
  // back to.
  const importButton = useRef<HTMLElement | null>(null);

  const importCampaign = async (event: MouseEvent<HTMLElement>) => {
    importButton.current = event.currentTarget;
    setActionError(null);
    try {
      const src = await open({
        title: t`Import campaign`,
        multiple: false,
        filters: [{ name: t`Coilbox campaign`, extensions: ["json"] }],
      });
      if (typeof src !== "string") return;
      setBusy(true);
      const { json } = await campaignImport({ src });
      const parsed = parseCampaignExport(json);
      if (!parsed) {
        setActionError(t`That file isn't a valid coilbox campaign.`);
        return;
      }
      setPendingCampaign(parsed);
    } catch (e) {
      setActionError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  // Failure is reported by the confirmation drawer that asked for the delete,
  // which is what somebody is looking at when it fails, so nothing is caught
  // here.
  const remove = async (id: string) => {
    // First, so a folder that cannot be removed leaves the campaign to retry.
    if (target) await removeUnitsGame(id, target.dataDir);
    await deleteCampaign(id);
    await refreshCampaigns();
  };

  /**
   * Copy a campaign and open the copy (issue #2189).
   *
   * The starter a new campaign has no other way to get. Every field that decides
   * whether a campaign is playable comes from a preset on this machine, so a
   * template coilbox could ship would be a Draft on arrival, and the only
   * campaign already past that is one this install already has.
   *
   * A copy that lost a picture or a clip stays on the list rather than opening,
   * because the banner saying what went is here. Dropping straight into the
   * editor would put it behind the page nobody is looking at any more, and the
   * first an author would know of it is a briefing with a gap in it.
   */
  const duplicate = async (campaign: Campaign) => {
    setActionError(null);
    setBusy(true);
    try {
      const title = copyTitle(
        campaign.title,
        campaigns.map((c) => c.campaign.title),
      );
      const { campaign: copy, droppedMedia } = await duplicateCampaign(
        await settledCampaign(campaign),
        title,
      );
      await campaignSave({ id: copy.id, json: JSON.stringify(copy) });
      await refreshCampaigns();
      if (droppedMedia > 0) {
        const campaignTitle = campaign.title;
        setActionError(
          plural(droppedMedia, {
            one: `Copied ${campaignTitle} as ${title}, but # media file could not be read and was left out. The copy is in the list below.`,
            other: `Copied ${campaignTitle} as ${title}, but # media files could not be read and were left out. The copy is in the list below.`,
          }),
        );
        return;
      }
      navigate(`/campaign-builder/${copy.id}`);
    } catch (e) {
      setActionError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  // Export a local campaign to a single-file .json (issue #499: moved here from
  // the editor's own header, so a campaign can be shared without opening it).
  const exportCampaign = async (campaign: Campaign) => {
    setActionError(null);
    try {
      // Inline every stored image (icon, background, each mission's panorama and
      // side graphic) as a data URI, and read every attached scenario's dialogue
      // clips out of the media store, so the export is one self-contained file
      // that still plays its radio messages elsewhere (#769). The campaign's
      // unit copies travel in it too (#4517).
      // An imported hand-made map travels in the file too (#5981). A bundled
      // map or a game's map reaches the player another way.
      const mapSource = campaign.map?.source;
      const handmade = mapSource?.source === "handmade" ? mapSource : undefined;
      const [{ campaign: inlined, leftOut }, media, carried] =
        await Promise.all([
          inlineCampaignForExport(campaign),
          collectCampaignScenarioMedia(campaign),
          handmade ? carriedMapFiles(handmade.id) : undefined,
        ]);
      const mapFiles: CarriedMap | undefined = carried?.ok
        ? carried.map
        : undefined;
      const file = wrapCampaignForExport(
        inlined,
        media,
        scan.data?.games ?? [],
        mapFiles,
      );
      const dest = await save({
        title: t`Export campaign`,
        defaultPath: `${campaign.title || "campaign"}.json`,
        filters: [{ name: t`Coilbox campaign`, extensions: ["json"] }],
      });
      if (!dest) return;
      await campaignExport({ json: JSON.stringify(file, null, 2), dest });
      const campaignTitle = campaign.title;
      const notes: string[] = [];
      if (leftOut.length > 0) {
        const files = leftOut.join(", ");
        notes.push(
          plural(leftOut.length, {
            one: `Exported ${campaignTitle}, but # media file is not in the export: ${files}. An export cannot carry audio, video or a file that cannot be read.`,
            other: `Exported ${campaignTitle}, but # media files are not in the export: ${files}. An export cannot carry audio, video or a file that cannot be read.`,
          }),
        );
      }
      if (
        handmade &&
        carried &&
        !carried.ok &&
        carried.reason !== "not-imported"
      ) {
        const mapTitle = handmade.title || handmade.id;
        notes.push(
          carried.reason === "too-large"
            ? t`Exported ${campaignTitle} without its map "${mapTitle}", because the map has more files or is larger than Import map takes.`
            : carried.reason === "invalid"
              ? t`Exported ${campaignTitle} without its map "${mapTitle}", because the map reader refuses it. Open the map in the map editor to see why.`
              : t`Exported ${campaignTitle} without its map "${mapTitle}", because a file of the map could not be read.`,
        );
      }
      if (notes.length > 0) setActionError(notes.join(" "));
    } catch (e) {
      setActionError(describeError(e));
    }
  };

  // The file keeps every mission, so an author is told before exporting one
  // that is not Ready (issue #6214).
  const startExport = (campaign: Campaign) => {
    const unreleased =
      campaign.missions.length - readyMissions(campaign).length;
    if (unreleased === 0) {
      void exportCampaign(campaign);
      return;
    }
    drawer.open({
      title: t`Export campaign`,
      width: "24rem",
      content: (
        <UnreleasedExportForm
          count={unreleased}
          onExport={() => {
            drawer.close();
            void exportCampaign(campaign);
          }}
        />
      ),
    });
  };

  return (
    <div className="flex flex-col gap-5 p-4">
      <PageHeader
        title={t`Campaign builder`}
        description={t`Author a sequence of skirmish missions from your saved presets. Local campaigns are editable; bundled campaigns are read-only.`}
        actions={
          <>
            <Button
              variant="outline"
              className="gap-1.5"
              onClick={rescan}
              disabled={rescanning}
            >
              {rescanning ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <RefreshCw className="size-4" />
              )}
              <Trans>Rescan</Trans>
            </Button>
            <Button
              variant="outline"
              className="gap-1.5"
              onClick={importCampaign}
              disabled={busy}
            >
              <Download className="size-4" /> <Trans>Import</Trans>
            </Button>
            <Button className="gap-1.5" onClick={() => openNew()}>
              <Plus className="size-4" /> <Trans>New campaign</Trans>
            </Button>
          </>
        }
      />

      {actionError && <ErrorBanner message={actionError} />}
      {error && <ErrorBanner message={error} />}

      {loading ? (
        <SkeletonList />
      ) : campaigns.length === 0 ? (
        <EmptyState
          label={t`No campaigns yet. Start one with New campaign, or import a shared one.`}
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {campaigns.map((loaded) => {
            const { campaign } = loaded;
            // Bundled and game campaigns are files coilbox never writes back
            // or removes (issue #2161).
            const readOnly = loaded.source !== "local";
            const badge = campaignSourceBadge(loaded);
            // Nobody can play this one end to end: it has no missions, or one
            // of its missions names no game or no map (issue #2190). The row's
            // second line counts the missions and the editor's own mission list
            // says which one is short, so the badge carries the consequence
            // rather than repeating either.
            const draft = !campaignIsPlayable(campaign);
            return (
              <li
                key={campaign.id}
                className="group flex items-center gap-3 rounded-lg border border-border/50 bg-card p-3 transition-colors hover:border-primary/40 hover:bg-accent/50"
              >
                {/* The whole row opens the campaign, which is what nearly every
                    click on one wants. A bundled campaign goes to the same
                    route and lands on the read-only view there, which says why
                    it cannot be edited, so no row is a dead click. */}
                <Link
                  to={`/campaign-builder/${campaign.id}`}
                  className="flex min-w-0 flex-1 items-center gap-3"
                >
                  <CampaignRowThumb
                    campaign={campaign}
                    thumbs={thumbs}
                    loading={thumbsLoading}
                  />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium">
                        {campaign.title}
                      </span>
                      {!!campaign.requires?.length && (
                        <span className="shrink-0" title={t`Starts locked`}>
                          <Lock
                            className="size-3.5 text-muted-foreground"
                            aria-hidden
                          />
                          <span className="sr-only">
                            <Trans>Starts locked</Trans>
                          </span>
                        </span>
                      )}
                      {/* Not a link, and nothing to tab to. The whole row is
                          already a link into the editor, which is where an
                          author fixes this. */}
                      {draft && (
                        <Badge
                          variant="outline"
                          className="shrink-0 text-[10px]"
                        >
                          <Trans>Draft</Trans>
                        </Badge>
                      )}
                      {badge && (
                        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                          {badge}
                        </span>
                      )}
                    </div>
                    <span className="truncate text-xs text-muted-foreground">
                      {campaignSummary(campaign)}
                    </span>
                    {/* Only when the author wrote one. An empty line here would
                        be a row that is taller for having said nothing. */}
                    {campaign.description && (
                      <span className="truncate text-xs text-muted-foreground">
                        {campaign.description}
                      </span>
                    )}
                  </div>
                </Link>
                {/* A bundled campaign is the distribution's own file, which
                    coilbox never writes back and never removes, so it keeps the
                    two actions that only read it (issues #2191 and #2189):
                    Export, which writes a file the author picked, and
                    Duplicate, which writes a new local campaign. Duplicating a
                    bundled one is the one step that used to be an export
                    followed by an import. */}
                <CampaignRowMenu
                  campaign={campaign}
                  editable={!readOnly}
                  deletable={!readOnly}
                  onDuplicate={() => void duplicate(campaign)}
                  onExport={() => startExport(campaign)}
                  onDelete={() => remove(campaign.id)}
                />
              </li>
            );
          })}
        </ul>
      )}

      {pendingCampaign && (
        <ResolveContentGate
          title={t`Set up this campaign`}
          requirements={requirementsForCampaign(pendingCampaign.campaign)}
          target={target ?? undefined}
          targetLoading={targetLoading}
          onContinue={() => continueImport(pendingCampaign)}
          onCancel={() => {
            dropFreshMap();
            setPendingCampaign(null);
          }}
        />
      )}

      {replacingMap && (
        <Drawer
          open
          onOpenChange={(open) => {
            if (!open) replacingMap.answer(false);
          }}
          title={t`Replace the map?`}
          width="24rem"
        >
          <div className="flex flex-col gap-3">
            <ReplaceMapQuestion
              title={replacingMap.title}
              from="campaign"
              onReplace={() => replacingMap.answer(true)}
              onKeep={() => replacingMap.answer(false)}
            />
          </div>
        </Drawer>
      )}

      {asking && (
        <ImportUpdateDrawer
          file={asking.parsed.campaign}
          copies={asking.copies}
          progress={progress}
          onUpdate={(copy, launching) =>
            answerImport(asking.parsed, asking.mapNote, { copy, launching })
          }
          onAdd={() => answerImport(asking.parsed, asking.mapNote)}
          onClose={() => {
            dropFreshMap();
            setAsking(null);
          }}
          onCloseAutoFocus={(event) => {
            if (!importButton.current?.isConnected) return;
            event.preventDefault();
            importButton.current.focus();
          }}
        />
      )}
    </div>
  );
}

/** What an export holding missions that are not Ready says before it goes. */
function UnreleasedExportForm({
  count,
  onExport,
}: {
  count: number;
  onExport: () => void;
}) {
  // The button stays on screen while the drawer slides shut, and the save dialog
  // only opens once the pictures are read, so a second press would export twice.
  const [pressed, setPressed] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">
        {plural(count, {
          one: "# mission is not Ready. It is in the exported file, and older versions of coilbox will show it as an ordinary mission.",
          other:
            "# missions are not Ready. They are in the exported file, and older versions of coilbox will show them as ordinary missions.",
        })}
      </p>
      <Button
        className="gap-1.5"
        disabled={pressed}
        onClick={() => {
          setPressed(true);
          onExport();
        }}
      >
        <Upload className="size-4" aria-hidden="true" /> <Trans>Export</Trans>
      </Button>
    </div>
  );
}

/**
 * The new-campaign form, shown in the drawer behind the New campaign button.
 * It saves the empty campaign itself, the same way the conquest hub's generate
 * form does, so the page only has to open the editor on the id it hands back.
 */
function NewCampaignForm({
  onCreated,
  initialTitle,
}: {
  onCreated: (id: string) => void;
  /** Seed from game detail's "New campaign" action (issue #372). */
  initialTitle?: string;
}) {
  const { t } = useLingui();
  const [title, setTitle] = useState(initialTitle ?? "");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    const trimmed = title.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      const now = new Date().toISOString();
      const campaign: Campaign = {
        schemaVersion: 1,
        id: crypto.randomUUID(),
        type: "ta",
        title: trimmed,
        description: description.trim(),
        missions: [],
        createdAt: now,
        updatedAt: now,
      };
      await campaignSave({ id: campaign.id, json: JSON.stringify(campaign) });
      await refreshCampaigns();
      onCreated(campaign.id);
    } catch (e) {
      setError(describeError(e));
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <Input
        value={title}
        placeholder={t`Title`}
        onChange={(e) => setTitle(e.target.value)}
      />
      <Textarea
        value={description}
        placeholder={t`Description (optional)`}
        className="min-h-16"
        onChange={(e) => setDescription(e.target.value)}
      />
      {error && <ErrorBanner message={error} />}
      <Button
        className="gap-1.5"
        onClick={create}
        disabled={!title.trim() || busy}
      >
        <Plus className="size-4" /> {busy ? t`Creating…` : t`Create`}
      </Button>
    </div>
  );
}
